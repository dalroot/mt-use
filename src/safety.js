import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { safetyError } from './errors.js';

const MINUTE = 60_000;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return structuredClone(fallback);
  }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export class SafetyState {
  constructor({ home, env = process.env } = {}) {
    this.home = home || env.MT_USE_HOME || path.join(os.homedir(), '.mt-use');
    this.stateFile = path.join(this.home, 'state.json');
    this.ledgerFile = path.join(this.home, 'ledger.json');
    this.lockFile = path.join(this.home, '.state.lock');
    this.readLimit = Number(env.MT_USE_READ_LIMIT_PER_MIN || 300);
    this.writeLimit = Number(env.MT_USE_WRITE_LIMIT_PER_MIN || 60);
    this.breakerThreshold = Number(env.MT_USE_BREAKER_THRESHOLD || 3);
    this.breakerCooldownMs = Number(env.MT_USE_BREAKER_COOLDOWN_MS || 60_000);
  }

  withLock(fn) {
    fs.mkdirSync(this.home, { recursive: true, mode: 0o700 });
    const deadline = Date.now() + 5000;
    let fd;
    while (fd === undefined) {
      try {
        fd = fs.openSync(this.lockFile, 'wx', 0o600);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        try {
          const stat = fs.statSync(this.lockFile);
          if (Date.now() - stat.mtimeMs > 30_000) fs.unlinkSync(this.lockFile);
        } catch {}
        if (Date.now() > deadline) throw safetyError('Timed out waiting for mt-use state lock.');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
    }
    try {
      return fn();
    } finally {
      try { fs.closeSync(fd); } catch {}
      try { fs.unlinkSync(this.lockFile); } catch {}
    }
  }

  load() {
    return readJson(this.stateFile, {
      eventId: 0,
      reads: [],
      writes: [],
      consecutiveErrors: 0,
      breakerOpenUntil: 0,
      lastOperation: null,
    });
  }

  save(state) {
    writeJsonAtomic(this.stateFile, state);
  }

  before(operation, kind = 'read') { return this.withLock(() => this.beforeUnlocked(operation, kind)); }
  beforeUnlocked(operation, kind = 'read') {
    const now = Date.now();
    const state = this.load();
    state.reads = (state.reads || []).filter((t) => now - t < MINUTE);
    state.writes = (state.writes || []).filter((t) => now - t < MINUTE);

    if (state.breakerOpenUntil && now < state.breakerOpenUntil) {
      throw safetyError('Circuit breaker is open; inspect the error, then run reset-breaker.', {
        retryAfterMs: state.breakerOpenUntil - now,
      });
    }
    if (state.breakerOpenUntil && now >= state.breakerOpenUntil) {
      state.breakerOpenUntil = 0;
      state.consecutiveErrors = 0;
    }

    const bucket = kind === 'write' ? state.writes : state.reads;
    const limit = kind === 'write' ? this.writeLimit : this.readLimit;
    if (bucket.length >= limit) {
      throw safetyError(`${kind} rate limit reached (${limit}/minute).`, { operation });
    }

    bucket.push(now);
    state.eventId = Number(state.eventId || 0) + 1;
    state.lastOperation = operation;
    this.save(state);
    return { eventId: state.eventId, timestamp: new Date(now).toISOString(), operation, kind };
  }

  success() { return this.withLock(() => this.successUnlocked()); }
  successUnlocked() {
    const state = this.load();
    state.consecutiveErrors = 0;
    this.save(state);
  }

  failure() { return this.withLock(() => this.failureUnlocked()); }
  failureUnlocked() {
    const state = this.load();
    state.consecutiveErrors = Number(state.consecutiveErrors || 0) + 1;
    if (state.consecutiveErrors >= this.breakerThreshold) {
      state.breakerOpenUntil = Date.now() + this.breakerCooldownMs;
    }
    this.save(state);
    return state;
  }

  limits() {
    const now = Date.now();
    const state = this.load();
    const reads = (state.reads || []).filter((t) => now - t < MINUTE).length;
    const writes = (state.writes || []).filter((t) => now - t < MINUTE).length;
    return {
      eventId: state.eventId || 0,
      reads: { used: reads, limit: this.readLimit, remaining: Math.max(0, this.readLimit - reads) },
      writes: { used: writes, limit: this.writeLimit, remaining: Math.max(0, this.writeLimit - writes) },
      consecutiveErrors: state.consecutiveErrors || 0,
      breakerOpenUntil: state.breakerOpenUntil ? new Date(state.breakerOpenUntil).toISOString() : null,
      lastOperation: state.lastOperation || null,
    };
  }

  resetBreaker() { return this.withLock(() => this.resetBreakerUnlocked()); }
  resetBreakerUnlocked() {
    const state = this.load();
    state.consecutiveErrors = 0;
    state.breakerOpenUntil = 0;
    this.save(state);
    return this.limits();
  }

  resetLimits() { return this.withLock(() => this.resetLimitsUnlocked()); }
  resetLimitsUnlocked() {
    const state = this.load();
    state.reads = [];
    state.writes = [];
    this.save(state);
    return this.limits();
  }

  reserveIdempotencyKey(key, operation) { return this.withLock(() => this.reserveIdempotencyKeyUnlocked(key, operation)); }
  reserveIdempotencyKeyUnlocked(key, operation) {
    if (!key) return null;
    const ledger = readJson(this.ledgerFile, {});
    if (ledger[key]) {
      throw safetyError(`Duplicate idempotency key blocked: ${key}`, { operation, previous: ledger[key] });
    }
    ledger[key] = { operation, status: 'pending', createdAt: new Date().toISOString() };
    writeJsonAtomic(this.ledgerFile, ledger);
    return key;
  }

  finishIdempotencyKey(key, status, result = undefined) { return this.withLock(() => this.finishIdempotencyKeyUnlocked(key, status, result)); }
  finishIdempotencyKeyUnlocked(key, status, result = undefined) {
    if (!key) return;
    const ledger = readJson(this.ledgerFile, {});
    if (!ledger[key]) return;
    ledger[key] = {
      ...ledger[key],
      status,
      finishedAt: new Date().toISOString(),
      retcode: result?.retcode,
      order: result?.order,
      deal: result?.deal,
    };
    writeJsonAtomic(this.ledgerFile, ledger);
  }
}
