# Sierra Estates — 8-Line WhatsApp Multi-Session Gateway

Dedicated multi-session worker and HTTP gateway built directly on `@open-wa/wa-automate` ([open-wa/wa-automate-nodejs](https://github.com/open-wa/wa-automate-nodejs.git)) for Sierra Estates New Cairo real estate outreach and lead routing.

---

## 1. Overview

- **Capacity**: Manages **8 WhatsApp SIM lines** simultaneously (`line-1` to `line-8`).
- **Engine**: Headless WhatsApp Web instances via Firefox by default.
- **Port**: `2785` (matches Sierra Estates `WHATSAPP_API_URL=http://127.0.0.1:2785`).
- **Dashboard**: Web dashboard on `http://localhost:2785` displaying live status, auto-refreshing QR codes, and test message forms for each line.
- **Persistent Auth**: Sessions are stored under `./whatsapp-auth/line-1` through `./whatsapp-auth/line-8`. Once paired, sessions automatically resume across restarts without needing to scan QR codes again.
- **Anti-Ban Protection**: Staggered browser startup (3.5s per instance) + automated 3–5s jitter queue per line.

---

## 2. Quick Start (Windows)

1. Double click [`start-openwa-8lines.bat`](file:///h:/Sierra%20Estates/start-openwa-8lines.bat) in the repository root.
   - It will automatically install dependencies on first run.
   - It will launch the 8-line worker on port 2785.
   - It will open your web browser to `http://localhost:2785`.
2. On your phones, open WhatsApp -> **Linked Devices** -> **Link a Device**.
3. Scan the corresponding QR code shown for **SIM #1** through **SIM #8**.
4. Once connected, each card turns **GREEN (READY)** and displays the phone number.

Alternatively, from the terminal:

```bash
# Install dependencies
pnpm openwa:8lines:install

# Start the gateway
pnpm openwa:8lines
```

---

### The session: where it lives, why it dies, and how it comes back without a QR

A line's session is two things in the session folder: `<line>.data.json` (the
credential snapshot the engine loads at start) and `profile-<line>/` (the
persistent Chromium profile). Both used to sit inside the repository
(`apps/agents/whatsapp-multi-session/whatsapp-auth`), which is a folder that a
`git clean`, a fresh clone or a rename takes with it.

**Where it lives now.** `WHATSAPP_SESSION_DIR`, or by default:

| Platform | Default |
| --- | --- |
| Windows | `%LOCALAPPDATA%\SierraEstates\whatsapp-sessions` |
| macOS | `~/Library/Application Support/SierraEstates/whatsapp-sessions` |
| Linux | `~/.sierra/whatsapp-sessions` |

A path inside a temp directory, or one whose folder is named `tmp` / `temp` /
`.tmp`, is refused at startup: everything in temp is deleted by something, and a
deleted session reads as a logout. The old in-repo folder is migrated into the
new one on the first start, so a working line does not re-scan.

**Why a session used to die.** Four ways, and the journal now names the one that
fired:

1. the engine deletes the data file and `rm -rf`s the browser profile on logout
   when `deleteSessionDataOnLogout` / `killClientOnLogout` are set. Both are now
   pinned `false` here: the station decides what to delete, the library does not;
2. the station used to restore `.vault` / `.bak` copies whenever the data file was
   missing or short. If WhatsApp had invalidated the session, that put dead
   credentials back, the next start was rejected, the engine logged out, the vault
   restored again. That loop is what "the session never lives" looked like. A
   session is now only restored when the journal does not say the last thing that
   happened was a logout;
3. two instances kill each other: every start force-kills whatever browser holds
   `profile-<line>`. Run one station, not a PM2 one and a `.bat` one;
4. a truncated data file. The engine says "session data json file is corrupted"
   and asks for a QR. The journal records the size at every start, so a file that
   shrank is visible instead of mysterious.

**The journal.** `<line>.journal.jsonl` next to the session folder: every start
(with data size, profile presence and the browser), every restore, every connect
(with the last four digits of the number) and every logout. `GET /api/health`
returns the last event per line, so the answer is readable from the admin.

**Backups.** After a connection is confirmed, the line's session is packed
(`session-archive.js`, a small ustar writer over zlib, no new dependency) and
uploaded as one private object: `<bucket>/<line>/<line>-session.tar.gz`. At
startup, a line with no local session and no logout in its journal restores that
object before the browser opens, so it comes up without a QR. Storage is Supabase
Storage, configured from `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`; with no key
the station says backups are off in the log and in `/api/health` instead of
pretending. The bucket is private on purpose: an archive is a credential.

The keys come from the same env files the worker already reads, and `infra/.env`
is now one of them (it is where this machine keeps the stack's keys, and the
docker compose requires `SUPABASE_SERVICE_ROLE_KEY` from it). So a machine whose
`infra/.env` is filled in gets backups with no extra export, including when PM2
starts the station rather than a `.bat`.

| Variable | Default | What it does |
| --- | --- | --- |
| `WHATSAPP_SESSION_DIR` | per-user app data | Where the lines' sessions live |
| `WHATSAPP_SESSION_BUCKET` | `whatsapp-sessions` | Storage bucket for the session archives |

**The QR, without the console.** `GET /api/sessions/<line>/qr` returns the line's
state and the current QR as a data URL (`hasQr`, `qrDataUrl`, `refreshAfterMs:
20000`), and withholds the image once the line is connected. The admin console
reads it through `/api/admin/whatsapp/qr?line=...`.

---

### The browser: Chrome or Edge, checked at startup, never the bundled Chromium

`@open-wa/wa-automate` drives WhatsApp Web through Puppeteer, and Puppeteer's own
Chromium download is frozen at whatever version shipped with the package. That copy
never updates, so after a while WhatsApp Web refuses it and the station sits there
with a page that never loads. The station therefore drives a **real, self-updating
browser**: Google Chrome first, then Microsoft Edge (which ships with Windows 10/11
and updates itself).

Before the server listens and before any line opens, `browser-preflight.js`:

1. resolves the browser: `WHATSAPP_BROWSER_PATH`, then `CHROME_BIN`,
   `PUPPETEER_EXECUTABLE_PATH`, `CHROME_PATH`, then the standard install paths for
   Windows, macOS and Linux;
2. reads its version (on Windows from the file's own version resource, so no window
   flashes) and refuses anything below `WHATSAPP_MIN_BROWSER_MAJOR` (default `120`);
3. opens `https://web.whatsapp.com/` headless, in a throwaway profile, with the exact
   user agent the station will present, and checks that WhatsApp answered with the app
   rather than an "update your browser" page.

If any step fails the station prints one plain paragraph saying what is wrong and
exits with code 1. It does not sit silent with an engine that cannot work. The last
answer is also written to `.tmp/browser-preflight.json`, and the live answer is in
`GET /api/health`:

```json
"browser": {
  "ok": true,
  "name": "Google Chrome",
  "version": "159.0.8154.58",
  "major": 159,
  "minMajor": 120,
  "path": "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "whatsapp": { "ok": true, "detail": "opened https://web.whatsapp.com/" },
  "checkedAt": "2026-12-20T17:18:36.973Z"
}
```

**Firefox is not usable here.** Puppeteer drives Chromium over CDP; wa-automate does
not use Puppeteer's separate Firefox / WebDriver-BiDi path, so a Firefox binary fails
inside the library instead of at startup. The preflight says so in plain words when
`WHATSAPP_BROWSER_PATH` points at one.

| Variable | Default | What it does |
| --- | --- | --- |
| `WHATSAPP_BROWSER_PATH` | - | Pin the browser binary (`chrome.exe`, `msedge.exe`, `chromium`) |
| `WHATSAPP_MIN_BROWSER_MAJOR` | `120` | Oldest major version the station will start on |
| `WHATSAPP_PREFLIGHT_SKIP_NETWORK` | - | `1` skips the web.whatsapp.com check, keeps the version gate |
| `WHATSAPP_BROWSER_ALLOW_BUNDLED` | - | `1` allows a browser inside `node_modules` (not recommended) |
| `WHATSAPP_USER_AGENT` | built from the real version | Override the user agent the lines present |

Run it by hand on the station machine:

```bash
node browser-preflight.js            # plain answer, exit 1 when unusable
node browser-preflight.js --json     # the same answer as JSON
node --test __tests__/browser-preflight.node.mjs   # the rules, no browser needed
```

---

## 3. Integration with Sierra Outreach Workflows

In your `workflows/.env`:

```ini
WHATSAPP_API_URL=http://127.0.0.1:2785
OPENWA_SESSION_IDS=line-1,line-2,line-3,line-4,line-5,line-6,line-7,line-8
WF_PARALLEL_LINES=8
WF_OWNER_CONTACT_DAILY_CAP=40
```

When [`workflows/09-owner-outreach/outreach.js`](file:///h:/Sierra%20Estates/workflows/09-owner-outreach/outreach.js) or [`workflows/10-whatsapp-dispatch/dispatch.js`](file:///h:/Sierra%20Estates/workflows/10-whatsapp-dispatch/dispatch.js) runs:

- It queries `GET http://127.0.0.1:2785/api/sessions`
- It resolves all 8 lines (`line-1` .. `line-8`)
- It distributes owner outreach in parallel across the ready lines while adhering to safe per-line pacing and daily caps.

---

## 4. App Bridge — inbound webhook forwarding + heartbeat (`app-bridge.js`)

The worker forwards **every inbound message** (DMs and broker groups) to the
Sierra Estates production webhook and pulses the app heartbeat — no EC2
gateway box in the path:

```text
WhatsApp line ──► worker (this app, :2785)
                    ├─► POST https://admin.sierra-estates.net/api/webhooks/whatsapp
                    │      header: x-sbr-secret-key = ADMIN SBR_SECRET_KEY
                    │      body:   { event:'message.received', sessionId, data:{…} }
                    └─► POST https://sierra-estates.net/api/whatsapp/heartbeat (60 s, while ≥1 line READY)
```

- The app flattens the envelope, records a heartbeat, routes DMs to the
  Scribe/Laila conversation layer, and silently skips auto-replies inside
  broker groups (its own policy — the worker forwards everything and lets
  the app decide).
- Heartbeat honesty: pulses flow **only while at least one line is READY**.
  Zero paired lines ⇒ no pulses ⇒ `/api/whatsapp/health` honestly reports
  `stale` — never a fake green.
- Retries: 3 attempts (0.5 s / 2 s / 8 s backoff), fire-and-forget — an
  unreachable app can never stall WhatsApp message processing. The app
  deduplicates by message id, so retries are safe.

### Required `.env` (see `.env.example`)

```ini
SBR_SECRET_KEY=<ADMIN project value — sierra-sec…>
# SE_APP_WEBHOOK_URL=https://admin.sierra-estates.net/api/webhooks/whatsapp   # default
# SE_HEARTBEAT_URL=https://sierra-estates.net/api/whatsapp/heartbeat          # default
```

> **SBR_SECRET_KEY** is a server-side secret on the unified Cloudflare Worker.
> The webhook URL should remain on the admin domain.

### The outbound reply loop (one more step)

DM auto-replies leave through the app's provider chain, which reaches this
worker at `WHATSAPP_API_URL`. The app runs on Cloudflare Workers, so
`127.0.0.1` does not work there: when the worker runs on your machine, expose it with the
repo's cloudflared setup and set `OPENWA_HOST`/`OPENWA_PORT` (or
`WHATSAPP_API_URL`) as a Worker runtime secret to the tunnel's public URL.
Until then, inbound flows and is stored, but auto-replies fall back to the
graceful simulation provider.

---

## 5. Mobile Pairing Portal (`/pair`) — replaces the retired EC2 `:2786/pair`

The worker now hosts its own mobile-friendly pairing page, so the WhatsApp
role of the old EC2 runner is fully migrated to this local app:

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /pair` | public | Mobile portal — live QR cards for line-1 … line-8, EN/AR toggle |
| `GET /api/pair/status` | public | Minimal `{lines:[{id,status,hasQr}]}` — no phone numbers |
| `GET /api/pair/qr/:id.png` | public | Ephemeral pairing QR PNG (only while awaiting scan) |
| `GET /api/pair/info` | public | `{pairUrl}` — the portal's public URL (env or captured tunnel host) |
| `GET /api/pair/link-qr.png` | public | QR PNG encoding the portal URL (admin sidebar asset) |

The portal page is self-contained (inline CSS/JS, no build step) and polls
`/api/pair/status` every 4 s, swapping in fresh QR images only for lines that
are awaiting a scan. It exposes **no** phone numbers and **no** send
capability — pairing QR codes are ephemeral and only useful with physical
access to the WhatsApp account.

The **admin console** (`/admin/whatsapp`, ITQANE-style WhatsApp Command
Center) renders the same portal URL as a QR code in its sidebar via the
auth-guarded proxy route `GET /api/admin/whatsapp/qr?target=pair-link` —
scan it with a phone to jump straight to the pairing portal.

---

## 6. Activation Runbook (local gateway → production)

1. **Start the worker locally** (Windows):
   `start-openwa-8lines.bat` (or `pnpm openwa:8lines`) → dashboard at
   `http://localhost:2785`, pairing portal at `http://localhost:2785/pair`.
2. **Pair the lines**: on each phone, WhatsApp → Linked Devices → Link a
   Device → scan the QR at `/pair` (or from the admin console at
   `/admin/whatsapp`). Sessions persist under `./whatsapp-auth/`.
3. **Expose the worker** with the repo's cloudflared tunnel (see
   `infra/google-cloud/` notes): note the `https://….trycloudflare.com` URL.
4. **Point production at the tunnel** — configure the unified Cloudflare Worker
   runtime secret:
   ```ini
   WHATSAPP_API_URL=https://<tunnel-host>          # replaces 127.0.0.1:2785
   # optional pins:
   CLOUDFLARE_TUNNEL_URL=https://<tunnel-host>
   WHATSAPP_PUBLIC_URL=https://<tunnel-host>       # used by /api/pair/info
   ```
   Keep the header key in sync: the gateway expects
   `X-API-Key: $OPENWA_ADMIN_API_KEY` (default `sierra-admin-secret`).
5. **Verify**:
   - `GET https://admin.sierra-estates.net/api/admin/whatsapp/outbox` →
     `gateway.reachable: true`, `activeSessions: n/8`.
   - `/admin/whatsapp` status wall turns green per paired line; the sidebar
     QR opens `https://<tunnel-host>/pair` on the phone.
   - `/api/whatsapp/health` on the client portal flips from `stale` to
     `live` once ≥1 line is READY (honest heartbeat).

> The legacy AWS EC2 host (`54.89.162.250`) is **retired** — runners, the
> pairing portal, and the gateway now live in this local worker and the
> Cloudflare-hosted app. Historical references to the old IP remain only in reports.

