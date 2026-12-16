# mt-use agent skill

Use `mt-use` to inspect and operate MetaTrader 5 through structured JSON commands. It is a direct Node.js WSS protocol client: zero Windows, zero Wine, zero browser. It is not a trading strategy and not proof of profitability.

## Non-negotiable rules

1. Start with `mtuse --json check`. Verify `account.login`, `account.server`, and `account.trade_mode` before any write. If account is null, do not trade.
2. Treat `trade_mode: 0` as demo. Do not trade a non-demo account unless the user explicitly authorized live trading for this exact action.
3. Never ask for or print a password in chat. Credentials come only from `MT5_LOGIN`, `MT5_PASSWORD`, `MT5_SERVER`, and optional `MT5_HOST`/`MT5_ENDPOINT` environment variables.
4. Before sizing an order, read `symbol` specifications and a fresh `quote`. Use returned contract size, tick size/value, volume step/min/max and spread. Do not guess unavailable fields such as stops level or filling mode.
5. Every entry needs an explicit stop loss unless the user deliberately approved an exception. Validate SL/TP direction against current bid/ask or pending price.
6. Direct protocol has no server-side `order_check`, market book, margin/profit calculation, historical ticks, or true close-by. An `UNSUPPORTED` result is final for that feature; do not fake it or silently switch methods.
7. A write requires the user's explicit confirmation for that action, plus `--yes --allow-trading`. A general instruction to monitor is not permission to trade.
8. Use a unique `--idempotency-key` for every order intent.
9. Never retry an order automatically. If a timeout or unknown result occurs, inspect `positions`, `orders`, and `history-deals` first.
10. After a write, verify the resulting position/order and report ticket, symbol, volume, entry, SL, TP, retcode, and comment.
11. Do not reset the circuit breaker or limits until the failure is understood and the user approves the reset.
12. Do not claim a live connection from mock output. State clearly when `--mock` was used.
13. The protocol is unofficial and reverse-engineered. If discovery/host verification fails, stop; do not bypass TLS or server-name checks.

## Read workflow

```bash
mtuse --json check
mtuse --json account
mtuse --json symbol XAUUSD
mtuse --json quote XAUUSD
mtuse --json candles XAUUSD M15 100
mtuse --json positions
mtuse --json orders
```

## Write workflow

```bash
# Local validation happens inside the high-level command. Direct mode has
# no server-side order_check; --check-only returns UNSUPPORTED there.
mtuse buy XAUUSD 0.01 --sl 4250 --tp 4350 \
  --yes --allow-trading \
  --idempotency-key unique-intent-id \
  --json

mtuse --json positions --symbol XAUUSD
```

## Exit codes

- `0`: success
- `2`: validation, configuration, or safety block
- `3`: discovery/connection/login/account unavailable
- `4`: protocol error or unsupported feature
- `5`: timeout; outcome may be unknown for writes
