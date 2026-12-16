import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { AesCipher, decodeFrame, encodeFrame } from '../src/crypto.js';
import { Discovery, candidateAddresses, parseTerminalParams } from '../src/discovery.js';
import {
  BinaryReader, FIELD, candlePayload, loginPayload, parseAccount, parseCandles,
  parseHistory, parsePendingOrders, parsePositions, parseSymbolInfos, parseSymbols,
  parseTicks, parseTradeResult, retcodeName, serialize, tradePayload, volToRaw, rawToVol,
} from '../src/protocol.js';
import { createClient } from '../src/index.js';
import { Mt5Session, proxyForHost } from '../src/transport.js';
import { timeframeValue } from '../src/constants.js';
import { fetchHistory } from '../src/operations/account.js';

function wchar(buffer, offset, value, length) {
  Buffer.from(value, 'utf16le').copy(buffer, offset, 0, length);
}

test('AES framing round-trips and rejects garbage', () => {
  const cipher = new AesCipher(Buffer.from(Array.from({ length: 32 }, (_, i) => i)));
  const wire = encodeFrame(cipher, 12, Buffer.from([0, 1, 2]), Buffer.from([9, 8]));
  assert.equal(wire.readUInt32LE(0), wire.length - 8);
  assert.equal(wire.readUInt32LE(4), 1);
  assert.deepEqual(decodeFrame(cipher, wire), {
    cmd: 12,
    status: 0,
    payload: Buffer.from([1, 2]),
  });
  assert.equal(decodeFrame(cipher, Buffer.alloc(15)), null);
});

test('serializer and binary reader use little-endian fixed-width fields', () => {
  const out = serialize([
    [FIELD.UINT32, 1],
    [FIELD.WCHAR, 'ab', 8],
    [FIELD.BUFFER, Buffer.from([1]), 4],
    [FIELD.UINT64, 2n],
  ]);
  assert.equal(out.readUInt32LE(0), 1);
  assert.equal(new BinaryReader(out).wchar(4, 8), 'ab');
  assert.equal(out.readBigUInt64LE(16), 2n);
  assert.equal(volToRaw(0.01), 1_000_000n);
  assert.equal(rawToVol(1_000_000), 0.01);
});

test('login payload layout carries password only in protocol field', () => {
  const device = Buffer.alloc(16, 7);
  const payload = loginPayload({
    login: 414545497,
    password: 'pw',
    deviceId: device,
    host: 'mt5trial6.exwebterm.com',
  });
  assert.equal(payload.length, 920);
  assert.equal(payload.subarray(4, 8).toString('utf16le'), 'pw');
  assert.deepEqual(payload.subarray(196, 212), device);
  assert.equal(payload.readUInt32LE(476), 'mt5trial6.exwebterm.com'.length);
  assert.equal(payload.readBigUInt64LE(736), 414545497n);
  assert.ok(payload.subarray(744, 904).every((b) => b === 0));
});

test('trade and candle payload layouts', () => {
  const payload = tradePayload({
    action: 5, symbol: 'XAUUSD', volume: 0.01, order: 123, type: 6,
    type_filling: 2, type_time: 2, price: 4280, stoplimit: 4275,
    sl: 4250, tp: 4350, deviation: 20, comment: 'mt-use',
    position: 0, position_by: 0, expiration: 1893456000,
  }, 2);
  assert.equal(payload.readUInt32LE(4), 5);
  assert.equal(new BinaryReader(payload).wchar(8, 64), 'XAUUSD');
  assert.equal(payload.readBigUInt64LE(72), 1_000_000n);
  assert.equal(payload.readUInt32LE(80), 2);
  assert.equal(payload.readBigInt64LE(84), 123n);
  assert.equal(payload.readDoubleLE(112), 4280);
  assert.equal(payload.readDoubleLE(120), 4275);
  assert.equal(payload.readUInt32LE(payload.length - 4), 1893456000);

  const candle = candlePayload('EURUSD', 16385, 100, 200);
  assert.equal(candle.length, 74);
  assert.equal(candle.readUInt16LE(64), 16385);
  assert.equal(candle.readUInt32LE(66), 100);
  assert.equal(candle.readUInt32LE(70), 200);
});

test('discovery parses announcement and fails closed on mismatch', async () => {
  const page = '<script>window.__terminal_params = {"broker":{"name":"Broker"},"build":123,"servers":[{"server":"Broker-Demo"}]};</script>';
  assert.equal(parseTerminalParams(page).servers[0].server, 'Broker-Demo');
  assert.deepEqual(candidateAddresses('Broker-Demo', { servers: {}, patterns: {} }), [
    'demo.brokerwebterm.com',
    'demo.webterminal-broker.com',
  ]);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-use-discovery-'));
  const discovery = new Discovery({
    home,
    env: {},
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => page }),
  });
  const endpoint = await discovery.resolve({ server: 'Broker-Demo', host: 'terminal.example.com' });
  assert.equal(endpoint.host, 'terminal.example.com');
  await assert.rejects(
    discovery.resolve({ server: 'Other-Demo', host: 'terminal.example.com' }),
    /does not announce server/,
  );
});

test('account, symbol, tick, candle, position, pending, history and result parsers', () => {
  const accountPayload = Buffer.alloc(760);
  accountPayload.writeDoubleLE(6000, 9);
  wchar(accountPayload, 25, 'USD', 64);
  accountPayload.writeUInt32LE(2, 89);
  accountPayload.writeUInt32LE(100, 93);
  wchar(accountPayload, 355, 'Broker-Demo', 128);
  const account = parseAccount({ status: 0, payload: accountPayload }, 123);
  assert.equal(account.trade_mode, 0);
  assert.equal(account.server, 'Broker-Demo');

  const symbolRecord = Buffer.alloc(460);
  wchar(symbolRecord, 0, 'XAUUSD', 64);
  wchar(symbolRecord, 64, 'Gold', 128);
  symbolRecord.writeUInt32LE(2, 192);
  symbolRecord.writeUInt32LE(42, 196);
  wchar(symbolRecord, 200, 'Metals', 256);
  const symbolTable = Buffer.concat([
    Buffer.alloc(4),
    zlib.deflateSync(Buffer.concat([Buffer.from([1, 0, 0, 0]), symbolRecord])),
  ]);
  const [symbol] = parseSymbols(symbolTable);
  assert.equal(symbol.ta, 42);

  const resolve = Buffer.alloc(4 + 3068);
  resolve.writeDoubleLE(100, 4 + 1456);
  resolve.writeUInt32LE(4, 4 + 1800);
  resolve.writeBigUInt64LE(1_000_000n, 4 + 1872);
  resolve.writeBigUInt64LE(10_000_000_000n, 4 + 1880);
  resolve.writeBigUInt64LE(1_000_000n, 4 + 1888);
  const info = parseSymbolInfos(resolve, [symbol]).XAUUSD;
  assert.equal(info.trade_contract_size, 100);
  assert.equal(info.volume_step, 0.01);

  const tickRecord = Buffer.alloc(50);
  tickRecord.writeUInt32LE(42, 0);
  tickRecord.writeDoubleLE(430000, 12);
  tickRecord.writeDoubleLE(430020, 20);
  tickRecord.writeBigInt64LE(1893456000n, 36);
  const [tick] = parseTicks(tickRecord, new Map([[42, symbol]]));
  assert.equal(tick.bid, 4300);
  assert.equal(tick.ask, 4300.2);
  assert.equal(tick.spread, 20);
  assert.equal(tick.spread_price, 0.2);
  assert.equal(tick.time_source, 'broker');

  const candleRecord = Buffer.alloc(48);
  candleRecord.writeInt32LE(1893456000, 0);
  candleRecord.writeDoubleLE(4300, 4);
  candleRecord.writeDoubleLE(4310, 12);
  candleRecord.writeDoubleLE(4290, 20);
  candleRecord.writeDoubleLE(4305, 28);
  assert.equal(parseCandles(candleRecord)[0].close, 4305);

  const positionRecord = Buffer.alloc(344);
  positionRecord.writeBigInt64LE(777n, 0);
  wchar(positionRecord, 24, 'XAUUSD', 64);
  positionRecord.writeDoubleLE(4300, 92);
  positionRecord.writeDoubleLE(4310, 100);
  positionRecord.writeDoubleLE(4250, 108);
  positionRecord.writeBigUInt64LE(1_000_000n, 124);
  positionRecord.writeDoubleLE(100, 252);
  const snapshot = Buffer.concat([
    Buffer.from([1, 0, 0, 0]), positionRecord,
    Buffer.from([1, 0, 0, 0]),
    (() => {
      const order = Buffer.alloc(356);
      order.writeBigInt64LE(888n, 0);
      wchar(order, 72, 'XAUUSD', 64);
      order.writeUInt32LE(2, 148);
      order.writeDoubleLE(4280, 164);
      order.writeBigUInt64LE(1_000_000n, 204);
      order.writeUInt32LE(1, 220);
      return order;
    })(),
  ]);
  assert.equal(parsePositions(snapshot, 100)[0].ticket, 777);
  assert.equal(parsePendingOrders(snapshot)[0].ticket, 888);

  const deal = Buffer.alloc(356);
  deal.writeBigInt64LE(999n, 0);
  wchar(deal, 88, 'XAUUSD', 64);
  deal.writeDoubleLE(4310, 160);
  deal.writeBigUInt64LE(1_000_000n, 192);
  const history = Buffer.concat([
    Buffer.from([1, 0, 0, 0]), deal, Buffer.from([0, 0, 0, 0]),
  ]);
  assert.equal(parseHistory(history).deals[0].ticket, 999);

  const resultPayload = Buffer.alloc(380);
  resultPayload.writeUInt32LE(10009, 252);
  resultPayload.writeBigInt64LE(999n, 256);
  resultPayload.writeBigInt64LE(888n, 264);
  resultPayload.writeBigInt64LE(1_000_000n, 272);
  resultPayload.writeDoubleLE(4300.2, 280);
  assert.equal(parseTradeResult(resultPayload).retcode, 10009);
});

test('direct unsupported features fail explicitly without network', async () => {
  const client = createClient({
    home: fs.mkdtempSync(path.join(os.tmpdir(), 'mt-use-direct-')),
    env: {},
  });
  try {
    await assert.rejects(client.marketBookGet('XAUUSD'), (error) => error.code === 'UNSUPPORTED');
    await assert.rejects(client.orderCheck({ symbol: 'XAUUSD' }), (error) => error.code === 'UNSUPPORTED');
    await assert.rejects(client.ticks('XAUUSD', 1), (error) => error.code === 'UNSUPPORTED');
  } finally {
    await client.close();
  }
});


test('FundedNext Server 3 discovery and proxy selection', () => {
  assert.equal(candidateAddresses('FundedNext-Server 3')[0], 'competition2.fundednext.com');
  assert.equal(candidateAddresses('Exness-MT5Real34')[0], 'mt5real34.exwebterm.com');
  assert.ok(candidateAddresses('Exness-MT5Trial6').includes('mt5trial6.exwebterm.com'));
  assert.deepEqual(candidateAddresses('Broker-Server 3', { servers: {}, patterns: {} }), [
    'server3.brokerwebterm.com',
    'server3.webterminal-broker.com',
  ]);
  const proxy = proxyForHost({
    HTTPS_PROXY: 'http://user:pass@proxy.example:3128',
    NO_PROXY: 'localhost,.internal.example',
  }, 'competition2.fundednext.com');
  assert.equal(proxy.host, 'proxy.example');
  assert.equal(proxy.port, 3128);
  assert.equal(proxyForHost({ HTTPS_PROXY: 'http://proxy.example:3128', NO_PROXY: '.fundednext.com' }, 'competition2.fundednext.com'), null);
});


test('benchmark regressions: explicit timeout, expected errors, timeframe code', async () => {
  const session = new Mt5Session({ host: 'example.invalid', port: 443, path: '/terminal' }, { timeoutMs: 5 });
  await assert.rejects(
    session.waitFor(999, 5, { throwOnTimeout: true, operation: 'MT5 history' }),
    (error) => error.code === 'TIMEOUT' && error.details.timeout_ms === 5,
  );
  await assert.rejects(
    fetchHistory({ request: async () => { const e = new Error('timed out'); e.code = 'TIMEOUT'; throw e; } }, 1, 2),
    (error) => error.code === 'TIMEOUT',
  );
  assert.throws(() => timeframeValue('X99'), (error) => error.code === 'VALIDATION_ERROR');

  const client = createClient({
    home: fs.mkdtempSync(path.join(os.tmpdir(), 'mt-use-breaker-')),
    env: {},
  });
  try {
    await assert.rejects(client.marketBookGet('XAUUSD'), (error) => error.code === 'UNSUPPORTED');
    await assert.rejects(client.orderCheck({ symbol: 'XAUUSD' }), (error) => error.code === 'UNSUPPORTED');
    await assert.rejects(client.orderCalcMargin(0, 'XAUUSD', 0.01, 4300), (error) => error.code === 'UNSUPPORTED');
    await assert.rejects(client.ticks('XAUUSD', 1), (error) => error.code === 'UNSUPPORTED');
    assert.equal(client.limits().consecutiveErrors, 0);
    assert.equal(client.limits().breakerOpenUntil, null);
  } finally {
    await client.close();
  }
});

test('retcode names match MT5 (10023 order changed, 10028 locked)', () => {
  assert.equal(retcodeName(10023), 'ORDER_CHANGED');
  assert.equal(retcodeName(10028), 'ORDER_LOCKED');
  assert.equal(retcodeName(10009), 'DONE');
});
