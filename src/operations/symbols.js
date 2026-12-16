import { protocolError } from '../errors.js';
import { CMD, parseSymbolInfos, parseSymbols, taPayload } from '../protocol.js';

export async function fetchSymbols(session) {
  const frame = await session.request(CMD.SYMBOLS, Buffer.alloc(0), { timeoutMs: 30_000, operation: 'MT5 symbols' });
  if (frame.status !== 0) throw protocolError('MT5 symbols', frame.status);
  return parseSymbols(frame.payload);
}

export async function fetchSymbolInfos(session, symbols) {
  if (!symbols.length) return {};
  const frame = await session.request(CMD.RESOLVE, taPayload(symbols.map((s) => s.ta)), { timeoutMs: 15_000, operation: 'MT5 symbol specifications' });
  if (frame.status !== 0) throw protocolError('MT5 symbol specifications', frame.status);
  return parseSymbolInfos(frame.payload, symbols);
}

export function subscribeSymbols(session, symbols) {
  if (symbols.length) session.send(CMD.SUBSCRIBE, taPayload(symbols.map((s) => s.ta)));
}
