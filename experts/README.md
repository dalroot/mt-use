# Experts

Installed expert modules for the mt-use client.

- `bos-choch-bos.mjs` — HUNTING London M1 BOS -> CHoCH -> Liquidity Grab
  (LH/HL POI) -> BOS expert. Detection returns a setup plan; execution is
  handled by the FundedNext monitor risk guards (max 1% equity risk,
  minimum 2R, first fresh pullback, TP-or-original-SL, no breakeven).
