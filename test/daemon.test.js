import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDaemon } from '../src/daemon.js';
import { createDaemonClient } from '../src/daemon-client.js';

test('daemon serves cached snapshot, quote, candles and subscriptions over unix socket', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-use-daemon-'));
  const socketPath = path.join(dir, 'mt-use.sock');
  const daemon = createDaemon({ mock: true, socketPath, quoteIntervalMs: 50, stateIntervalMs: 100 });
  const client = createDaemonClient({ socketPath });
  try {
    const health = await daemon.start();
    assert.equal(health.ok, true);
    assert.equal(fs.statSync(socketPath).mode & 0o777, 0o600);
    const snapshot = await client.snapshot();
    assert.ok(snapshot.account);
    assert.ok(snapshot.quotes.XAUUSD);
    const quote = await client.quote('XAUUSD');
    assert.ok(quote.bid > 0);
    const first = await client.candles('XAUUSD', 'M15', 5);
    const second = await client.candles('XAUUSD', 'M15', 5);
    assert.equal(first.candles.length, 5);
    assert.equal(second.cached, true);
    const subscribed = await client.subscribe(['tick', 'state']);
    assert.deepEqual(subscribed.subscribed.sort(), ['state', 'tick']);
    await assert.rejects(
      client.request('order.place', { type: 'buy', symbol: 'XAUUSD', volume: 0.01, sl: 1 }),
      /confirm, allow_trading and idempotency_key/,
    );
  } finally {
    client.close();
    await daemon.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
