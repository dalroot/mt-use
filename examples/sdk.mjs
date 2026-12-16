import { createClient } from '../src/index.js';

const mt = createClient({ mock: true });
try {
  console.log('account', await mt.accountInfo());
  console.log('quote', await mt.quote('XAUUSD'));
  console.log('candles', (await mt.candles('XAUUSD', 'M15', 3)).length);

  const opened = await mt.buy('XAUUSD', 0.01, {
    sl: 4250,
    tp: 4350,
    confirm: true,
    allowTrading: true,
    idempotencyKey: `sdk-demo-${Date.now()}`,
  });
  console.log('opened', opened);

  const [position] = await mt.positionsGet({ symbol: 'XAUUSD' });
  console.log('modified', await mt.modifyPosition(position.ticket, { sl: 4280, tp: 4360 }, {
    confirm: true,
    allowTrading: true,
  }));
  console.log('closed', await mt.closePosition(position.ticket, {
    confirm: true,
    allowTrading: true,
  }));
} finally {
  await mt.close();
}
