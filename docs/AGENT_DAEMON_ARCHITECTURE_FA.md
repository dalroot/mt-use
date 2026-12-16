# معماری mt-use Agent Daemon

## نتیجه بررسی

`mt-use` فعلی پروتکل مستقیم MT5 را در Node.js پیاده می‌کند، اما هر اجرای CLI یک فرایند تازه می‌سازد و Discovery، اتصال WSS، Login، دریافت نمادها و Snapshot را تکرار می‌کند. گلوگاه اصلی شبکه تا FundedNext حدود 165 ms RTT است؛ گلوگاه معماری، تکرار Session و درخواست‌های ترتیبی برای داده‌هایی است که می‌توانند از Cache و Event Stream خوانده شوند.

هدف نسخه Daemon این است که mt-use مثل یک کلاینت انسانی همیشه باز و لاگین‌شده بماند، اما رابط آن برای ایجنت‌ها طراحی شود: Snapshot فوری، اشتراک رویداد، درخواست‌های هم‌زمان محلی، اجرای سفارش با یک درخواست شبکه و داده دارای زمان/تازگی/توالی.

## انتخاب زبان

### تصمیم: Go برای Daemon نهایی

Go انتخاب اصلی است، نه Python.

- Goroutine و Channel برای Session، Tick Stream، چند ایجنت و صف اولویت‌دار مناسب‌اند.
- باینری مستقل و سبک دارد و برای systemd و اجرای دائمی ساده است.
- مدیریت Socket، TLS، بافر باینری و Timeout در آن قابل پیش‌بینی است.
- مصرف حافظه و سربار Runtime از Python کمتر و رفتار تأخیر پایدارتر است.
- SDK ایجنت‌ها می‌تواند Node، Python یا Go باشد؛ زبان Daemon ایجنت‌ها را محدود نمی‌کند.

Python برای لایه استراتژی و تحلیل مناسب است، اما برای هسته دائمی شبکه انتخاب خوبی نیست: GIL، سریال‌سازی و مدیریت هم‌روندی در بار Tick و چند کلاینت پیچیده‌تر می‌شود و مزیت سرعتی ندارد.

Node فعلی برای نمونه اولیه Daemon سریع‌ترین مسیر تحویل است، چون پروتکل همین حالا در آن کار می‌کند و سربار محلی آن در برابر RTT حدود 165 ms ناچیز است. بااین‌حال معماری نهایی نباید به Node وابسته بماند؛ پروتکل باید با Golden Test به Go منتقل شود.

## معماری پیشنهادی

```text
Muse / Agent SDKs / CLI
          │
          │ Unix Domain Socket
          │ length-prefixed MessagePack/CBOR
          │ multiplexed requests + subscriptions
          ▼
┌──────────────────────────────────────────────┐
│ mtused (Go)                                  │
│                                              │
│ Agent API ── Auth/Capabilities ── Audit      │
│     │                                        │
│     ├── Snapshot Store (in-memory)           │
│     ├── Event Bus / Subscriptions            │
│     ├── Risk & Safety Engine                 │
│     ├── Command Scheduler (priority queues)  │
│     └── Broker Session Actor                 │
│              │                               │
│              ├── Discovery cache             │
│              ├── TLS/WSS + MT5 protocol      │
│              ├── Heartbeat / reconnect       │
│              └── Tick & trade event parser   │
└──────────────────────────────────────────────┘
          │
          │ یک Session دائمی
          ▼
     Broker MT5 endpoint
```

## اجزای اصلی

### 1. Broker Session Actor

فقط یک Goroutine مالک اتصال بروکر است. هیچ ایجنتی مستقیم Socket بروکر را لمس نمی‌کند.

- Login یک‌بار هنگام شروع Daemon
- Heartbeat و تشخیص قطع اتصال
- Reconnect با Backoff و Jitter
- استفاده از Session Token در صورت پشتیبانی پروتکل
- Login مجدد فقط پس از قطع واقعی Session
- Discovery فقط هنگام شروع یا تغییر Endpoint؛ Host تأییدشده Cache می‌شود
- صف فرمان با اولویت: معامله و بستن پوزیشن، وضعیت حساب، کندل، تاریخچه
- عدم Retry خودکار سفارش؛ نتیجه نامشخص ابتدا با Snapshot تطبیق داده می‌شود

اگر پروتکل MT5 پاسخ‌ها را با Correlation ID قابل تفکیک نکند، درخواست‌های بروکر همچنان سریال می‌شوند؛ اما خواندن‌های Cache و اشتراک رویداد برای ایجنت‌ها هم‌زمان و بدون انتظار شبکه‌اند.

### 2. Snapshot Store

Daemon وضعیت جاری را در حافظه نگه می‌دارد:

- حساب: Balance، Equity، Margin، Free Margin، Profit
- پوزیشن‌ها و سفارش‌های Pending
- مشخصات نمادها
- آخرین Tick هر نماد
- Ring Buffer تیک‌های اخیر
- کندل‌های H4/H1/M15/M5/M1 و تایم‌فریم‌های اشتراک‌شده
- زمان دریافت، سن داده، شماره توالی و وضعیت اتصال

هر داده باید `received_at`، `source_time` در صورت وجود، `age_ms` و `stale` داشته باشد. اختلاف Quote و کندل باید به‌صورت Data Quality Event منتشر شود و معامله را مسدود کند.

کندل جاری از Tick به‌روزرسانی می‌شود و در مرز تایم‌فریم با داده بروکر Reconcile می‌شود. این کار درخواست کندل را از مسیر تصمیم‌گیری حذف می‌کند.

### 3. Agent API

کانال اصلی: Unix Domain Socket با مجوز `0600`.

- Framing: طول 4 بایتی + MessagePack یا CBOR
- هر درخواست `id` دارد و پاسخ‌ها Multiplex می‌شوند.
- Subscription روی همان اتصال انجام می‌شود؛ Polling لازم نیست.
- JSON فقط برای Debug و CLI انسانی است، نه مسیر سریع ایجنت.
- HTTP/WebSocket محلی می‌تواند رابط دوم برای ابزارها باشد، اما مسیر اصلی نیست.
- gRPC روی Unix Socket گزینه تایپ‌دار جایگزین است؛ سربار آن در برابر RTT بروکر مهم نیست، ولی پروتکل باینری سبک کنترل بیشتری روی Streaming و Backpressure می‌دهد.

عملیات اصلی:

```text
health
snapshot
account.get
quote.get
candles.get
subscribe.ticks
subscribe.candles
subscribe.account
subscribe.positions
subscribe.events
order.place
order.modify
order.cancel
position.modify
position.close
risk.check
kill_switch.set
```

هر رویداد شامل `seq`، `type`، `symbol`، `time` و Payload است تا ایجنت بتواند گم‌شدن رویداد را تشخیص دهد و Snapshot تازه بگیرد.

### 4. Risk و Safety Engine

ایمنی داخل Daemon است، نه فقط در Prompt ایجنت:

- Capability جدا برای Read، Trade و Admin
- Idempotency Key اجباری برای هر سفارش
- سقف ریسک هر معامله، ریسک هم‌زمان، زیان روزانه/هفتگی و تعداد معامله
- SL اجباری و بررسی جهت SL/TP
- محاسبه حجم از مشخصات واقعی نماد
- مسدودکردن معامله هنگام Stale بودن داده، Spread غیرعادی یا ناسازگاری Quote/Candle
- Kill Switch محلی
- Audit Log بدون رمز و توکن
- تأیید صریح کاربر یا Policy Token محدود برای اجرای معامله

### 5. Credential

رمز نباید در فایل پروژه، آرگومان CLI یا لاگ باشد.

مسیرهای قابل قبول:

- systemd `LoadCredential`
- Secret Service سیستم‌عامل
- تزریق کوتاه‌عمر از Secure Vault در زمان شروع
- حافظه فقط، با پاک‌سازی پس از Login در صورت امکان

تا وقتی مسیر امن تزریق Credential وجود ندارد، Daemon دائمی نباید رمز خام را روی دیسک ذخیره کند.

## بودجه تأخیر

| مسیر | هدف |
|---|---:|
| خواندن Snapshot/Quote از Cache | کمتر از 0.1 تا 0.5 ms محلی |
| دریافت Tick از Subscription | بدون Polling؛ فقط سربار محلی |
| بررسی ریسک محلی | کمتر از 1 ms |
| ارسال سفارش تا بروکر | حداقل RTT شبکه، فعلاً حدود 165 ms |
| Discovery/Login | خارج از مسیر معامله؛ فقط شروع یا Reconnect |

Daemon نمی‌تواند RTT جغرافیایی/شبکه را حذف کند. سود اصلی آن حذف چند ثانیه شروع سرد و حذف درخواست‌های تکراری است.

## مسیر مهاجرت

1. تثبیت مشخصات پروتکل و Golden Frameهای Node فعلی.
2. ساخت Daemon نمونه با همان هسته Node و Unix Socket برای اعتبارسنجی API و Cache.
3. انتقال Crypto، Transport و Protocol به Go با تست‌های طلایی یکسان.
4. اجرای Shadow Read-Only در Go و مقایسه Tick، کندل، حساب و پوزیشن با Node.
5. فعال‌کردن معامله در Go فقط پس از تطابق کامل و تست Demo.
6. نگه‌داشتن CLI/SDK فعلی به‌عنوان Client سبک Daemon، نه سازنده Session تازه.

## تصمیم نهایی

- زبان Daemon نهایی: **Go**
- زبان استراتژی/ایجنت: آزاد؛ Python یا Node از طریق SDK
- کانال ایجنت: **Unix Domain Socket + باینری Multiplexed + Subscription**
- مدل داده: **Snapshot در حافظه + Event Stream**
- مدل اتصال بروکر: **یک Session دائمی، یک مالک، صف اولویت‌دار**
- Python برای هسته Daemon توصیه نمی‌شود.

## وضعیت فاز اول

فاز اول با هسته Node پیاده شد: `src/daemon.js`، `src/daemon-client.js` و `bin/mtused.js`. کانال فعلی Unix Domain Socket با مجوز 0600 و Framing طول‌دار JSON است؛ Snapshot و Cache کندل/Quote، Subscription رویدادهای Tick/State و گارد معامله با Confirm/Allow Trading/Idempotency دارد. تست‌ها 19 از 19 موفق‌اند. بنچ‌مارک محلی Mock: Snapshot میانه 0.117 ms، Quote میانه 0.062 ms و Health میانه 0.051 ms.

## وضعیت فاز Go

فاز Go شروع شد و اسکلت اجرایی آن در `go/` قرار دارد: `cmd/mtused`، `internal/daemon`، `internal/broker` و `internal/protocol`. پروتکل Go شامل AES-256-CBC، Framing، Login/Candle Payload و Parserهای Account/Symbols/Tick/Candle است. Daemon Go فعلاً با Mock Session روی Unix Socket کار می‌کند و با SDK Node فاز اول سازگار است؛ `go test ./...` و `go vet ./...` موفق‌اند و باینری Mock حدود 3.5 MB است. اتصال مستقیم بروکر در Go هنوز فعال نیست و گام بعدی انتقال Discovery، WSS Transport، Session Actor و عملیات حساب/بازار/معامله با Shadow Test است.
- اتصال مستقیم Go نیز پیاده و به‌صورت خواندنی روی FundedNext-Server 3 اعتبارسنجی شد: Discovery، HTTP CONNECT Proxy، TLS، WSS، Hello، Login، Symbols، Account، Snapshot پوزیشن/سفارش، Quote XAUUSD و کندل M15 موفق بودند؛ حساب دمو 6000 USD و بدون پوزیشن/سفارش بود و معامله‌ای انجام نشد. اجرای سفارش در Go هنوز فعال نیست.
- Go اکنون Trade Payload/Result، PlaceOrder بازار و Pending، ClosePosition، CancelOrder، Symbol Info، اعتبارسنجی حجم/SL/دمو، Heartbeat، Reconnect با Token و fallback رمز محیطی، Broadcast رویداد Tick/State و Idempotency در Daemon دارد. تست زنده خواندنی با Heartbeat یک‌ثانیه‌ای موفق بود و 52 رویداد Tick دریافت شد؛ سفارش واقعی در Go هنوز تست نشده است.
