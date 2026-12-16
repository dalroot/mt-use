// New York binary-candle cycle trailing model (user-taught, 2026-12-11)
// Cycle direction from AMD/PO3; target = opposite session liquidity.
// Entry: limit at first pullback POI (preferred) or with-candle market entry.
// Management: give room while M1 candles continue; trail SL behind last
// profitable candle extreme + buffer (guard: never inside current price);
// close on opposite candle while profitable, trailing stop, or target.
export const expert = {
  id: 'ny_binary_cycle_trail',
  models: ['ny_binary_candle_cycle_trailing'],
  session: 'new_york',
  hunt_minutes_before_tehran_1800: 5,
  test_volume_start: 0.01,
  tested_volume: 0.05,
  trail_buffer_xauusd: 1.2,
  prefer_limit_at_poi: true,
};
