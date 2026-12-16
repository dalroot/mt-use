import net from 'node:net';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { encodeFrame, FrameDecoder } from './daemon.js';

export class MtUseDaemonClient extends EventEmitter {
  constructor(options = {}) {
    super();
    this.socketPath = options.socketPath || process.env.MT_USE_SOCKET || path.join(process.env.XDG_RUNTIME_DIR || '/tmp', 'mt-use.sock');
    this.nextId = 1;
    this.pending = new Map();
    this.socket = null;
  }
  async connect() {
    if (this.socket) return this;
    this.socket = net.createConnection(this.socketPath);
    const decoder = new FrameDecoder((message) => {
      if (message.event) { this.emit(message.event, message); this.emit('event', message); return; }
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.ok) pending.resolve(message.result);
      else pending.reject(Object.assign(new Error(message.error?.message || 'Daemon error'), { code: message.error?.code }));
    });
    this.socket.on('data', (chunk) => decoder.push(chunk));
    this.socket.on('error', (error) => {
      for (const pending of this.pending.values()) pending.reject(error);
      this.pending.clear();
    });
    await new Promise((resolve, reject) => {
      this.socket.once('connect', resolve);
      this.socket.once('error', reject);
    });
    return this;
  }
  async request(method, params = {}) {
    await this.connect();
    const id = this.nextId++;
    const result = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.socket.write(encodeFrame({ id, method, params }));
    return result;
  }
  health() { return this.request('health'); }
  snapshot() { return this.request('snapshot'); }
  quote(symbol = 'XAUUSD') { return this.request('quote.get', { symbol }); }
  candles(symbol = 'XAUUSD', timeframe = 'M15', count = 100, options = {}) { return this.request('candles.get', { symbol, timeframe, count, ...options }); }
  subscribe(topics = ['*']) { return this.request('subscribe', { topics }); }
  close() { this.socket?.destroy(); this.socket = null; }
}
export function createDaemonClient(options) { return new MtUseDaemonClient(options); }
