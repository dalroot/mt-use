import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { createClient, OFFICIAL_METHODS } from '../src/index.js';

const execFileAsync = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mt-use-test-'));
}

async function withClient(fn, options = {}) {
  const client = createClient({ mock: true, home: tempHome(), ...options });
  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

test('official MT5 API surface is complete', () => {
  assert.equal(OFFICIAL_METHODS.length, 32);
  for (const method of ['initialize', 'login', 'order_send', 'copy_rates_range', 'history_deals_get']) {
    assert.ok(OFFICIAL_METHODS.includes(method), method);
  }
});

test('mock status, account, market data, book, and history reads', async () => {
  await withClient(async (mt) => {
    const status = await mt.status();
    assert.equal(status.mock, true);
    assert.equal(status.account.trade_mode, 0);
    assert.equal(status.account.balance, 6000);

    const quote = await mt.quote('XAUUSD');
    assert.ok(quote.ask > quote.bid);

    const symbol = await mt.symbolInfo('XAUUSD');
    assert.equal(symbol.trade_contract_size, 100);

    const candles = await mt.candles('XAUUSD', 'M15', 5);
    assert.equal(candles.length, 5);
    assert.ok(candles[0].time < candles[4].time);

    const ticks = await mt.ticks('XAUUSD', 3);
    assert.equal(ticks.length, 3);

    assert.equal((await mt.marketBookAdd('XAUUSD')).subscribed, true);
    assert.equal((await mt.marketBookGet('XAUUSD')).length, 2);
    assert.equal((await mt.marketBookRelease('XAUUSD')).subscribed, false);

    assert.equal(await mt.positionsTotal(), 0);
    assert.equal(await mt.ordersTotal(), 0);
    assert.ok((await mt.symbolsGet('*USD*')).length >= 3);
  });
});

test('login uses environment identity and raw official call works', async () => {
  await withClient(async (mt) => {
    const login = await mt.login({}, { confirm: true });
    assert.equal(login.account.login, 12345678);
    assert.equal(login.account.server, 'Mock-Demo');
    const tick = await mt.call('symbol_info_tick', { symbol: 'EURUSD' });
    assert.ok(tick.ask > tick.bid);
  }, { env: { MT5_LOGIN: '12345678', MT5_SERVER: 'Mock-Demo' } });
});

test('trading guards fail closed', async () => {
  await withClient(async (mt) => {
    await assert.rejects(
      mt.buy('XAUUSD', 0.01, { sl: 4250, tp: 4350 }),
      /Trading is disabled/,
    );
    await assert.rejects(
      mt.buy('XAUUSD', 0.01, { sl: 4250, tp: 4350, allowTrading: true }),
      /explicit confirmation/,
    );
    await assert.rejects(
      mt.buy('XAUUSD', 0.01, { tp: 4350, allowTrading: true, confirm: true }),
      /Stop loss is required/,
    );
    await assert.rejects(
      mt.buy('XAUUSD', 0.01, { sl: 4400, tp: 4350, allowTrading: true, confirm: true }),
      /stop loss must be below/,
    );
  });
});

test('market buy, modify SL/TP, close, history, and idempotency', async () => {
  await withClient(async (mt) => {
    const options = {
      sl: 4250,
      tp: 4350,
      confirm: true,
      allowTrading: true,
      idempotencyKey: 'test-buy-1',
    };
    const opened = await mt.buy('XAUUSD', 0.01, options);
    assert.equal(opened.retcode, 10009);
    assert.ok(opened.order > 0);

    await assert.rejects(mt.buy('XAUUSD', 0.01, options), /Duplicate idempotency key/);

    const positions = await mt.positionsGet({ symbol: 'XAUUSD' });
    assert.equal(positions.length, 1);
    assert.equal(positions[0].sl, 4250);

    const modified = await mt.modifyPosition(positions[0].ticket, { sl: 4280, tp: 4360 }, {
      confirm: true,
      allowTrading: true,
    });
    assert.equal(modified.retcode, 10009);
    const [afterModify] = await mt.positionsGet({ ticket: positions[0].ticket });
    assert.equal(afterModify.sl, 4280);
    assert.equal(afterModify.tp, 4360);

    const closed = await mt.closePosition(positions[0].ticket, {
      confirm: true,
      allowTrading: true,
    });
    assert.equal(closed.retcode, 10009);
    assert.equal(await mt.positionsTotal(), 0);

    const deals = await mt.historyDealsGet({
      date_from: new Date(Date.now() - 86400000).toISOString(),
      date_to: new Date().toISOString(),
    });
    assert.equal(deals.length, 2);
  });
});

test('pending order modify and cancel', async () => {
  await withClient(async (mt) => {
    const placed = await mt.pending('buy-limit', 'XAUUSD', 0.01, 4280, {
      sl: 4250,
      tp: 4350,
      confirm: true,
      allowTrading: true,
      idempotencyKey: 'test-pending-1',
    });
    assert.equal(placed.retcode, 10008);

    const [order] = await mt.ordersGet({ symbol: 'XAUUSD' });
    assert.equal(order.price_open, 4280);

    await mt.modifyOrder(order.ticket, { price: 4275, sl: 4245, tp: 4340 }, {
      confirm: true,
      allowTrading: true,
    });
    const [modified] = await mt.ordersGet({ ticket: order.ticket });
    assert.equal(modified.price_open, 4275);
    assert.equal(modified.sl, 4245);

    await mt.cancelOrder(order.ticket, { confirm: true, allowTrading: true });
    assert.equal(await mt.ordersTotal(), 0);
  });
});

test('calculations and order check', async () => {
  await withClient(async (mt) => {
    assert.ok(await mt.orderCalcMargin('BUY', 'XAUUSD', 0.01, 4300) > 0);
    assert.equal(await mt.orderCalcProfit('BUY', 'XAUUSD', 0.01, 4300, 4310), 10);
    const check = await mt.buy('XAUUSD', 0.01, {
      sl: 4250,
      tp: 4350,
      checkOnly: true,
    });
    assert.equal(check.retcode, 0);
  });
});

test('CLI JSON, safety block, and persistent mock sequence', async () => {
  const home = tempHome();
  const env = { ...process.env, MT_USE_HOME: home };
  const cli = path.join(root, 'bin', 'mtuse.js');

  const check = await execFileAsync(process.execPath, [cli, '--mock', '--json', 'check'], { env });
  assert.equal(JSON.parse(check.stdout).result.account.trade_mode, 0);

  await assert.rejects(
    execFileAsync(process.execPath, [cli, '--mock', '--json', 'buy', 'XAUUSD', '0.01', '--sl', '4250'], { env }),
    (error) => {
      assert.equal(error.code, 2);
      assert.match(error.stdout, /Trading is disabled/);
      return true;
    },
  );

  const buy = await execFileAsync(process.execPath, [
    cli, '--mock', '--json', 'buy', 'XAUUSD', '0.01',
    '--sl', '4250', '--tp', '4350', '--yes', '--allow-trading',
    '--idempotency-key', 'cli-test-1',
  ], { env });
  assert.equal(JSON.parse(buy.stdout).result.retcode, 10009);

  const positions = await execFileAsync(process.execPath, [cli, '--mock', '--json', 'positions'], { env });
  assert.equal(JSON.parse(positions.stdout).result.length, 1);
});

test('raw order_send cannot bypass stop-loss and volume-step guards', async () => {
  await withClient(async (mt) => {
    await assert.rejects(
      mt.call('order_send', {
        request: {
          action: 1, symbol: 'XAUUSD', volume: 0.01, type: 0,
          price: 4300.2, sl: 0, tp: 4350, type_filling: 1,
        },
      }, { confirm: true, allowTrading: true }),
      /Stop loss is required/,
    );
    await assert.rejects(
      mt.buy('XAUUSD', 0.015, {
        sl: 4250, tp: 4350, confirm: true, allowTrading: true,
      }),
      /volume step/,
    );
  });
});
