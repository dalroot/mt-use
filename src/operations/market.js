import { protocolError } from '../errors.js';
import { CMD, candlePayload, parseCandles } from '../protocol.js';

export async function fetchCandles(session, symbol, timeframe, from, to) {
  const frame = await session.request(
    CMD.CANDLES,
    candlePayload(symbol, timeframe, from, to),
    { timeoutMs: 30_000, operation: 'MT5 candles' },
  );
  if (frame.status !== 0) throw protocolError('MT5 candles', frame.status);
  return parseCandles(frame.payload);
}
