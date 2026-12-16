import { CMD, parseTradeAck, parseTradeResult, tradePayload } from '../protocol.js';
import { MtUseError } from '../errors.js';

export async function sendTrade(session, request, digits, timeoutMs = 30_000) {
  session.drop(CMD.TRADE, CMD.TRADE_RESULT);
  const ackFrame = await session.request(CMD.TRADE, tradePayload(request, digits), { timeoutMs: 15_000, allowTimeoutNull: true, operation: 'MT5 trade acknowledgement' });
  if (!ackFrame) {
    throw new MtUseError('Trade request timed out before acknowledgement. Outcome is unknown; inspect positions/orders/history before any retry.', {
      code: 'TRADE_OUTCOME_UNKNOWN', exitCode: 5,
    });
  }
  const ack = parseTradeAck(ackFrame);
  if (ack.retcode !== 0) return ack;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const frame = await session.waitFor(CMD.TRADE_RESULT, Math.max(1, deadline - Date.now()));
    if (!frame) break;
    const result = parseTradeResult(frame.payload);
    if (result) return result;
  }
  throw new MtUseError('Trade was queued but no final result arrived. Outcome is unknown; inspect positions/orders/history before any retry.', {
    code: 'TRADE_OUTCOME_UNKNOWN', exitCode: 5, details: ack,
  });
}
