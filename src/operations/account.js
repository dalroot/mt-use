import { protocolError } from '../errors.js';
import { CMD, parseAccount, parseHistory, parsePendingOrders, parsePositions, summarizeAccount } from '../protocol.js';

export async function fetchAccount(session, login) {
  const frame = await session.request(CMD.ACCOUNT, Buffer.alloc(0), { timeoutMs: 10_000, operation: 'MT5 account info' });
  if (frame.status !== 0) throw protocolError('MT5 account info', frame.status);
  return parseAccount(frame, login);
}

export async function fetchTradingSnapshot(session, leverage = 0) {
  const frame = await session.request(CMD.INIT_TRADING, Buffer.alloc(0), { timeoutMs: 10_000, operation: 'MT5 trading snapshot' });
  if (frame.status !== 0) throw protocolError('MT5 trading snapshot', frame.status);
  return {
    positions: parsePositions(frame.payload, leverage),
    orders: parsePendingOrders(frame.payload),
  };
}

export async function fetchHistory(session, from, to) {
  const payload = Buffer.alloc(8);
  payload.writeUInt32LE(from >>> 0, 0);
  payload.writeUInt32LE(to >>> 0, 4);
  let frame;
  try {
    frame = await session.request(CMD.HISTORY, payload, { timeoutMs: 5_000, operation: 'MT5 history' });
  } catch (error) {
    if (error?.code !== 'TIMEOUT') throw error;
    // FundedNext's direct endpoint intermittently drops the first history
    // response in a fresh session. History is read-only, so one bounded
    // retry is safe; a second timeout remains an explicit TIMEOUT error.
    frame = await session.request(CMD.HISTORY, payload, { timeoutMs: 30_000, operation: 'MT5 history retry' });
  }
  // FundedNext returns status 1 with an empty payload when the requested
  // history range has no deals/orders.
  if (frame.status === 1 && frame.payload.length === 0) return { deals: [], orders: [] };
  if (frame.status !== 0) throw protocolError('MT5 history', frame.status);
  return parseHistory(frame.payload);
}

export { summarizeAccount };
