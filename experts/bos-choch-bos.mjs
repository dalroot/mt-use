// HUNTING expert: London M1 BOS -> CHoCH -> Liquidity Grab -> BOS.
// Installed expert module for the mt-use client / FundedNext monitor.
// Detection only: returns a setup plan; execution stays with the monitor
// risk guards (max 1% equity, min 2R, TP-or-original-SL, no breakeven).

export const expert = {
  id: 'hunting_bos_choch_bos',
  name: 'HUNTING BOS-CHoCH-BOS',
  timeframe: 'M1',
  models: ['london_m1_bos_choch_bos', 'poi_selection', 'quasimodo_qm'],
};

function swings(candles, lookback = 2) {
  const highs = [], lows = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    const c = candles[i];
    let isHigh = true, isLow = true;
    for (let j = 1; j <= lookback; j++) {
      if (candles[i - j].high >= c.high || candles[i + j].high >= c.high) isHigh = false;
      if (candles[i - j].low <= c.low || candles[i + j].low <= c.low) isLow = false;
    }
    if (isHigh) highs.push({ index: i, price: c.high, time: c.time });
    if (isLow) lows.push({ index: i, price: c.low, time: c.time });
  }
  return { highs, lows };
}

// Bearish: higher high sweep -> close below last HL (CHoCH) -> rebound
// lower high (POI) -> close below pullback low (BOS) -> sell first pullback.
// Bullish mirror. Returns null when the sequence is incomplete.
export function detectBosChochBos(candles) {
  if (!Array.isArray(candles) || candles.length < 20) return null;
  const { highs, lows } = swings(candles);
  if (highs.length < 2 || lows.length < 2) return null;
  const last = candles[candles.length - 1];
  const prevHigh = highs[highs.length - 2], lastHigh = highs[highs.length - 1];
  const prevLow = lows[lows.length - 2], lastLow = lows[lows.length - 1];

  if (lastHigh.price > prevHigh.price && last.close < lastLow.price && last.close < last.open) {
    return { side: 'sell', model: expert.id, extreme: lastHigh.price,
      choch_level: lastLow.price, poi_zone: [lastLow.price, lastHigh.price],
      signal_candle: last, invalidation: lastHigh.price };
  }
  if (lastLow.price < prevLow.price && last.close > lastHigh.price && last.close > last.open) {
    return { side: 'buy', model: expert.id, extreme: lastLow.price,
      choch_level: lastHigh.price, poi_zone: [lastLow.price, lastHigh.price],
      signal_candle: last, invalidation: lastLow.price };
  }
  return null;
}
export default detectBosChochBos;
