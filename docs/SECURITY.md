# Security model

## Direct protocol boundary

`mt-use` speaks an unofficial, reverse-engineered MT5 WSS protocol directly from Node.js. It does not run Windows, Wine, a browser, a desktop terminal, or a Python bridge.

- Discovery uses a plain HTTPS request to read the terminal announcement. Remote JavaScript is never executed.
- The announced server name must exactly match `MT5_SERVER` (case-insensitive) before login.
- WSS uses TLS with certificate and hostname verification always enabled. There is no insecure mode.
- If discovery, TLS, host verification, or hello handshake fails, the client fails closed before sending the password.

## Credentials and session

- The Go daemon reads the password at login/reconnect time from `MT5_PASSWORD`, from a private file named by `MT5_PASSWORD_FILE`, or from the systemd credential `mt5_password` under `$CREDENTIALS_DIRECTORY` (`LoadCredential=`/`LoadCredentialEncrypted=`). A credential file must be a regular file with no group/other permissions or it is refused. Never send the password in chat to restart the daemon.
- The CLI rejects `--password`; SDK params containing `password` are rejected.
- Passwords are not written to state, ledger, discovery cache, logs, or JSON output.
- Like a human terminal, the client logs in with the password once and then resumes the same session across restarts: the rotating session token, `wt_dtoken` cookie, `um`, and stable device ID are persisted per server+login in `run/.session-<server>-<login>.json` (mode 0600, atomic write; `MT5_SESSION_FILE` overrides) and shared by the Go daemon and the Node client. The token is a credential: it is never logged or printed, and file permissions are tightened to 0600 on load. The password is used again only when no token exists or the server explicitly rejects it; a transport error/timeout during resume never falls back to a password login. Closing/shutting down the client keeps the session resumable; only an explicit `logout` sends the broker logout and deletes the persisted session.
- Discovery cache stores only verified non-secret server-to-host mappings under `~/.mt-use/discovery.json` with restrictive permissions where supported.
- Prefer a dedicated demo account first and restrict filesystem access to `~/.mt-use`.

## Trading guards

Trading is fail-closed:

1. `MT_USE_ALLOW_TRADING=1` or `--allow-trading` must be present.
2. `--yes` / `confirm: true` must be present.
3. Non-demo accounts are blocked unless live trading is explicitly enabled.
4. Entries require SL unless `--no-sl` is deliberately supplied.
5. Volume is capped by `MT_USE_MAX_VOLUME` (default `1`).
6. Symbol volume min/max/step, trade mode, quote spread/age options, and SL/TP direction are validated locally.
7. Idempotency keys prevent duplicate submission of the same intent.
8. Read/write rate limits and a circuit breaker persist across CLI invocations.
9. Writes are never retried automatically.

Direct mode has no server-side `order_check`; local validation is not a guarantee of broker acceptance or fill price.

## Unknown outcomes

A timeout after a trade request does not prove the order failed. The broker may have accepted it. Inspect positions, pending orders, and history before deciding anything. Reusing the same idempotency key will be blocked locally; that is intentional.

## Mock mode

`--mock` never connects to a broker. It uses a local JSON state file under `MT_USE_HOME`. Mock fills, prices, margin, profit, market book, calculations, historical ticks, and close-by are simplified simulations and must not be treated as direct-protocol capabilities.
