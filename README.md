# PumpSathi — Fuel Station Operations Platform

A multi-tenant, full-stack platform to run one or many petrol pumps end to end.
Express REST API + SQLite database + a polished single-page UI, with
mobile-number logins, per-firm data isolation, flexible dashboards, and
automatic **WhatsApp alerts**.

```
Browser SPA ──HTTPS/JWT──▶ Express API ──▶ SQLite (WAL) ── per-firm data
                                  └──▶ WhatsApp Cloud API (scheduled alerts)
```

## What's included

- **Multi-firm (multi-tenant)** — the platform owner can create a new firm
  (petrol pump) from **Setup → Firms**; each firm is fully isolated (its own
  data, staff, customers, alerts) and gets its own admin login.
- **Mobile-number login** — users sign in with their **mobile number** +
  password. After login they see **only their own firm**. Roles: `owner`
  (creates firms, sees everything in their firm), `admin` (full firm access +
  users + alerts), `staff` (data entry).
- **Flexible dashboards** — the Comparative Sales chart takes a **From/To date
  range** and **Daily/Monthly** granularity, plus quick 3M/6M/12M presets.
- **Full Daily Sales entry** — every workbook column (B.Pe 1/2, Phone Pe,
  B.Phone Pe 1/2, PAYTM 1/2, ONGO 1/2, credits, expenses …) with live
  Difference / Rate / Amount / Testing / Total Digital / Cash Given.
- **Consolidated Report** — one auto row per day with the full CR column set
  and manual cash/deposit fields.
- **WhatsApp Alerts** — auto-send to any number of WhatsApp recipients:
  daily sales summary, compliance/licence expiries, outstanding credit, and a
  weekly attendance report. Per-alert toggles, schedules, thresholds, a master
  on/off, and a **Preview / send test** for each. Runs in preview mode until
  you add WhatsApp keys.
- Everything else: Fuel Prices, Stock & Recon, Purchases, Cash & Bank, Credit,
  Engine Oils, Expenses, Tanker, Attendance & Payroll, Compliance, Setup.
- Auth (JWT + bcrypt), audit trail, JSON backup/restore, Docker.

## Run locally (Node ≥ 22.5)

```bash
cd afs-enterprise
cp .env.example .env       # set JWT_SECRET, OWNER_MOBILE, OWNER_PASSWORD
npm install
npm start
# http://localhost:8788   → sign in with OWNER_MOBILE / OWNER_PASSWORD
```

## Open it on your phone right now (Cloudflare tunnel)

With the server running, in a second terminal:

```bash
cd afs-enterprise
./cloudflared tunnel --url http://localhost:8788      # Windows: cloudflared.exe
```

It prints a public `https://<random>.trycloudflare.com` URL — open that on your
phone. It works in real time while your PC keeps the server + tunnel running.
The URL changes each time you restart the tunnel (that's the free quick-tunnel).

For a **permanent** URL: create a free Cloudflare named tunnel + your own domain,
or deploy (below).

## Deploy for a permanent URL

- **Docker (any VPS / Render / Railway / Fly):**
  ```bash
  JWT_SECRET=$(openssl rand -hex 32) OWNER_PASSWORD=your-strong-pw docker compose up -d
  ```
  Data persists in the `afs-data` volume. Put nginx/Caddy in front for TLS, or
  let the platform terminate TLS. Point it at port `8788`.
- The app is a plain Node server, so Render/Railway "Docker" or "Node" services
  work out of the box — set the env vars from `.env.example` in their dashboard.

## Enable real WhatsApp sending (Meta Cloud API)

1. Create a Meta app → add **WhatsApp** → get a **Phone Number ID** and a
   (permanent) **access token**; add your recipients as test numbers or verify a
   business number.
2. Set on the server:
   ```
   WA_PROVIDER=meta
   WA_TOKEN=<your token>
   WA_PHONE_ID=<your phone number id>
   ```
3. Restart. The Alerts page will show **LIVE**, and enabled alerts are delivered
   on schedule. (Twilio is also supported — set `WA_PROVIDER=twilio` + `TWILIO_*`.)

Until keys are set, alerts run in **preview/dry-run** mode: messages are composed
and logged (visible under Alerts → Recent activity) but not delivered.

## Configuration (.env)

| Variable | Purpose |
|----------|---------|
| `APP_NAME` | Brand shown in UI (default PumpSathi) |
| `PORT` | HTTP port (default 8788) |
| `DB_FILE` | SQLite path |
| `JWT_SECRET` | **Set a long random string in production** |
| `OWNER_MOBILE` / `OWNER_PASSWORD` | Bootstrap owner login (first run) |
| `OWNER_FIRM_NAME` | Name of the first firm |
| `WA_PROVIDER` / `WA_TOKEN` / `WA_PHONE_ID` | Meta WhatsApp Cloud API |
| `TWILIO_SID` / `TWILIO_TOKEN` / `TWILIO_FROM` | Twilio (if `WA_PROVIDER=twilio`) |

## API surface (`/api`, JWT required except health/config/login)

`POST /auth/login` · `GET /state` · `GET /config` · CRUD `/c/:collection[/:id]` ·
`PUT /kv/:key` · `POST /admin/clear|import` · `GET/POST/DELETE /users` ·
`GET/POST /firms` (owner) · `POST /alerts/test` · `GET /alerts/recent` · `GET /health`.

Every collection is firm-scoped by the caller's JWT, so tenants can never see
each other's data.
