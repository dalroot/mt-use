# اجرای مستقیم روی سرور لینوکسی Muse

`mt-use` روی همان سرور لینوکسی Muse با Node.js اجرا می‌شود:

```text
Muse -> mtuse CLI / SDK -> direct WSS protocol -> broker endpoint
```

Windows، Wine، مرورگر و سرور ویندوزی لازم نیست.

## اطلاعات لازم برای تست خواندنی دمو

اطلاعات غیرمحرمانه:

- `MT5_LOGIN`: شماره حساب دمو
- `MT5_SERVER`: نام دقیق سرور MT5
- `MT5_HOST` یا `MT5_ENDPOINT`: اگر discovery خودکار host را پیدا نکرد

رمز فقط باید در Environment فرایند قرار گیرد:

```bash
export MT5_LOGIN='12345678'
export MT5_SERVER='Broker-Demo'
export MT5_HOST='terminal.example.com'
# MT5_PASSWORD را فقط در shell امن تنظیم کنید؛ در چت یا فایل ننویسید.

node ~/workspace/mt-use/bin/mtuse.js --json discover
node ~/workspace/mt-use/bin/mtuse.js login --yes --json
node ~/workspace/mt-use/bin/mtuse.js --json check
node ~/workspace/mt-use/bin/mtuse.js --json account
node ~/workspace/mt-use/bin/mtuse.js --json quote XAUUSD
node ~/workspace/mt-use/bin/mtuse.js --json positions
```

`discover` لاگین نمی‌کند؛ فقط host را با HTTPS بررسی و Handshake پروتکل را انجام می‌دهد. `check` اگر login/password در env باشد برای خواندن حساب لاگین می‌کند، اما معامله انجام نمی‌دهد.

State ایمنی، ledger و discovery cache در `~/.mt-use` هستند. توکن نشست روی دیسک ذخیره نمی‌شود؛ هر اجرای CLI با env موجود session تازه می‌سازد.
