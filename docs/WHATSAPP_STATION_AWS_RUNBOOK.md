# WhatsApp station: the AWS layer, install runbook

> Written 2026-12-18. Purpose: install the cloud half of the WhatsApp station the
> moment an instance exists, without guessing and without spending anything.
>
> This package is **built, not deployed**. Nothing in it creates an AWS resource,
> calls an AWS API or costs money. It starts two containers on a machine that
> already exists, and it is written for the **free-tier `t3.micro`** in the
> existing account, not for the $24 Lightsail box the design proposed.
>
> Identifiers stay out of this repository. Account numbers, instance ids, IP
> addresses, key pair names, phone numbers and every secret live in the vault,
> never here.
>
> It implements the approved design (todo `todo-01MA4KZXJ1ATCNHEZP54VVBGNP`, the
> 9-page Arabic PDF of 18 Dec). It does not redesign it. The one deliberate
> departure is the instance: **no paid box**.

---

## 0. What this installs, and what it deliberately leaves out

| Piece | Where it runs | What it needs |
| --- | --- | --- |
| `gateway` | this instance, one container | one WhatsApp line, paired by QR |
| `scraper` | this instance, one container | Supabase read key, the Google service account |
| `tunnel` (optional profile) | this instance, one container | a named Cloudflare tunnel token |

What does **not** come across, on purpose:

- **The sender line.** A 1 GB `t3.micro` cannot hold two Chromium sessions. The
  reader lives here, the sender stays on the owner's PC. That is still one line
  in one place, which is the rule that matters.
- **The workflow runner, n8n and the outreach cron.** Cloudflare schedules and
  Supabase queues; this box only holds a line and mirrors units to the sheet.
- **Anything that writes to the owner's PC.** The local layer is his to run.

The three-layer design, the cost table and the reasoning are in the design PDF.
This document is only the cloud layer's installation.

---

## 1. The two things that must exist before an install can start

1. **The instance.** `t3.micro`, `us-east-1`, Amazon Linux 2023, 30 GB gp3, in the
   account that already holds it. Either confirm it is still running or create a
   fresh one with the same shape. Nothing in this package checks that for you:
   with no AWS credentials here, an instance cannot be verified from the repo.
2. **An IAM access key that is not root.** For the console work around the box
   (starting it, reading its status, the security group). The install itself
   needs only a shell on the instance, over SSH or SSM Session Manager.

Blocked, but not blocking the install: **the Google service account key**. Until
it lands the scraper still runs, still reads Supabase, and the sheet stays empty.
The watermark does not move, so the first keyed run backfills every unit it
missed. See §7.

---

## 2. Sizing on a `t3.micro`: one line, and why

The gateway runs one Chromium profile per line. The repo's own budget
(`services/openwa/SECURITY_HARDENING.md`, quoted in `docs/AWS_REPLICATION_RUNBOOK.md`)
is **700 MB per line + 300 MB base + 1.5 GB headroom**.

| Lines on this box | RAM needed | Fits 1 GB? |
| --- | --- | --- |
| 1 | ~2.5 GB with headroom | Only with swap, and it will be slow |
| 2 | ~3.2 GB | No |
| 4 | ~4.6 GB | No |

So: **one reader line, plus 2 GB of swap**. The compose file caps the gateway at
900 MB and the scraper at 256 MB. If a second line ever has to live here, the
instance has to be 4 GB, and that costs money, which is the decision this
package does not make.

Swap is not optional on this box. Without it the kernel kills the gateway during
a pairing, and a killed gateway mid-pairing is how a session gets corrupted.

---

## 3. Prepare the host

Amazon Linux 2023, as `ec2-user`:

```bash
sudo dnf update -y && sudo dnf install -y docker git curl jq
sudo systemctl enable --now docker
sudo usermod -aG docker ec2-user   # log out and back in after this

# 2 GB swap: mandatory on a 1 GB instance
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# Compose v2 plugin (AL2023 does not ship it)
sudo mkdir -p /usr/local/lib/docker/cli-plugins
sudo curl -SL https://github.com/docker/compose/releases/download/v2.24.5/docker-compose-linux-x86_64 \
  -o /usr/local/lib/docker/cli-plugins/docker-compose
sudo chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
```

**How to tell it worked:** `docker compose version` prints v2.x, and `free -h`
shows a 2.0Gi swap line with `swapon --show` listing `/swapfile`.

Security group: inbound **22 from the owner's IP only**, or nothing at all if SSM
is used. No 3000, no 2785, no 80/443. Ingress is the tunnel.

---

## 4. Get the code and configure it

```bash
sudo mkdir -p /opt && sudo chown ec2-user:ec2-user /opt
git clone https://github.com/afawzy886619888866-cloud/Sierra-Estates.git /opt/sierra-estates
cd /opt/sierra-estates/infra/aws/whatsapp-station
cp .env.example .env && chmod 600 .env
```

Fill `.env` on the instance only. Every name is in `.env.example` with no value;
the ones that matter:

| Name | Where it comes from | What breaks if it is wrong |
| --- | --- | --- |
| `OPENWA_ADMIN_API_KEY` | `openssl rand -hex 32` | must equal the Worker's `WHATSAPP_API_TOKEN`, or nothing can drive the line |
| `OPENWA_SESSION_IDS` | one session id, e.g. the reader | two ids on a 1 GB box = OOM |
| `READER_LINE_IDS` | the same id | the station cannot tell a reader from a sender |
| `SUPABASE_URL` | vault | the scraper has nothing to read |
| `SUPABASE_SERVICE_ROLE_KEY` | vault | same |
| `GOOGLE_SERVICE_ACCOUNT_JSON` **or** `GOOGLE_SERVICE_ACCOUNT_KEY` | vault | set exactly one; the sheet stays empty without it |
| `GOOGLE_SHEET_ID` | the owner workbook | writes go nowhere |
| `SHEET_PROMOTE_MODE` | `off` until the owner decides | `auto` appends to the master tab |

The Google key is the same two names `workflows/lib/google-sheets.js` already
understands. The scraper does not invent a third variable; it calls that file.

The service account must have **edit access to the workbook itself** (share the
sheet with the service-account email). A key that is valid but unshared fails on
the first append with a 403, which looks like a broken key and is not.

---

## 5. Install

```bash
cd /opt/sierra-estates/infra/aws/whatsapp-station
./install.sh --check     # verifies, changes nothing
./install.sh             # creates data dirs, builds, starts
```

`--check` verifies: docker and compose present, RAM and swap, `.env` complete,
`docker-compose.yml` parses, `lines.json` passes the ownership check. It exits
non-zero and starts nothing if any check fails.

**How to tell it worked:** `docker compose ps` shows `se-station-gateway` and
`se-station-scraper` as `running (healthy)` within about two minutes. The first
build takes 5-10 minutes on a `t3.micro` (the gateway image installs Chromium);
that is normal, not a hang.

---

## 5a. The switch: one station serves at a time

Two stations holding the same line do not fail loudly. Both stay connected, both
send, and every client message arrives twice. So the cloud half and the PC are
one switch with one owner, not two copies that happen to be configured alike.

The state is one row in Supabase (`sql/station-control.sql`, run once) plus one
heartbeat row per host:

```bash
node scraper/station-switch.cjs status                       # who is active, who is alive
node scraper/station-switch.cjs claim --host aws --by <name> # take over; refused while the PC is alive
node scraper/station-switch.cjs claim --host aws --by <name> --assert-stopped
node scraper/station-switch.cjs release --host aws --by <name>
```

- `switch-guard` in the compose file re-reads the switch every 15 seconds and
  stops the gateway through the Docker socket the moment this host is not the
  one that may serve, or the other host's heartbeat is alive.
- The gateway does not start until `switch-guard` reports healthy, so a fresh
  install serves nothing until it is claimed.
- A switch that cannot be read is reported every tick and the current state is
  kept: a transient Supabase error must not take the only working station down.
- `--assert-stopped` is for the case the switch cannot see. A host that has
  never run this code has no heartbeat, and silence from a host that was never
  instrumented proves nothing. The assertion is written into the record with who
  made it and when, so a later reader can tell a claim made by hand from one
  inferred from silence.

Order of operations when moving from the PC to the cloud:

1. Stop the PC station (its own process, on that machine).
2. `node scraper/station-switch.cjs claim --host aws --by <name> --assert-stopped`
3. `./install.sh` (or `docker compose up -d`): the gateway starts because the
   switch now names this host.
4. Pair the line here (§6), with the PC station still off.

Moving back is the same three steps with the hosts swapped, run on the PC.

## 6. Pair the reader line, once

Before pairing, prove the line is not also on the PC:

```bash
node scraper/line-guard.cjs ownership
```

It reads `lines.json` (copy `lines.example.json`) and refuses a phone number
claimed by two lines. Pair only after it prints `"ok": true`.

Then, over an SSH port-forward (`ssh -L 2785:127.0.0.1:2785 ec2-user@<host>`),
open the gateway's pairing route and scan the QR from the phone that holds that
number. Or use the pairing-code route if QR is awkward.

**How to tell it worked:** `curl -s localhost:2785/api/health` returns
`{"status":"ok"}`, the session appears in the gateway's session list with that
number, and `docker compose logs scraper` shows a tick with `read` above zero
once units arrive.

**If the same number is still paired on the PC, stop the PC station first.**
Pairing in two places drops messages and duplicates others. That is the whole
reason `lines.json` exists.

---

## 7. The sheet: what lands where

Two tabs in the owner workbook:

- **`WhatsApp_Inbox`**: everything, raw. Created automatically on first write.
  24 columns: capture time, message time, group, line, advertiser, compound,
  zone, city, property type, deal type, bedrooms, bathrooms, area, price,
  currency, owner name, owner phone, code, listing id, sync hash, the five
  checks, status, review reason, raw text.
- **`Master_Inventory`** (the live workbook's own tab): only units that pass all
  five checks, and only when `SHEET_PROMOTE_MODE=auto`. Written **by header
  name**, never by position, so the owner's column order and extra columns
  survive. Unknown columns are left empty.

  Its header row, read from the workbook on 2026-12-19: `Unit Code`, `Advertiser
  Type`, `Deal Type`, `Compound`, `Price (EGP)`, `Area (m²)`, `Bedrooms`,
  `Bathrooms`, `Floor`, `Finishing`, `Furnishing`, `Contact Name`, `Phone`,
  `Phone (Last 7)`, `Availability`, `Description`, `Photo URLs`, `Duplicates
  Merged`, `Last_Contact_Date`, `Next_Available_Date`, `Feedback_Status`.

  Filled: unit code (when the listing has one), advertiser type, deal type,
  compound, price, area, bedrooms, finishing, contact name, phone, availability.
  Deliberately left empty: `Phone (Last 7)` because it is derived from the phone
  and a wrong value would poison a lookup key, `Description` because group
  chatter is not a curated description, and every date and status column that
  only a human should set.

  `WhatsApp_Inbox` does not exist in the workbook yet (checked 2026-12-19). The
  first successful tick creates it.

The five checks, in order: compound resolves in the gazetteer, price > 0,
area > 0, owner phone is a valid Egyptian mobile, and no unit with the same hash
in the last 90 days. The hash is `workflows/lib/unit-sync-hash.js`, the same
identity the units sync uses, so a unit seen by two paths is one unit.

Values are written with `valueInputOption=RAW`. A WhatsApp message is untrusted
text; `USER_ENTERED` would let a message starting with `=` run as a formula in
the owner's workbook.

**How to tell it worked, before the key exists:**

```bash
node scraper/tick.cjs --explain     # the exact query, the sheet target, the mode
node scraper/tick.cjs --once --dry-run
```

The dry run prints `read`, `eligible` (passes all five), `wouldPromote` and a
status breakdown, and writes nothing anywhere.

**When the sheet stays empty:**

1. `node scraper/tick.cjs --explain`: does `sheetReady` say true?
2. `docker compose logs scraper | grep sheet_blocked`: the reason is in the log.
3. Is `sync_source` in the source query right for how units actually land? The
   default is `like.whatsapp*`; `LISTINGS_SYNC_SOURCE_FILTER` overrides it. A
   wrong filter reads zero rows and looks like a quiet day.
4. Is the workbook shared with the service-account email, with edit rights?
5. `docker compose exec scraper node scraper/tick.cjs --once`: a manual tick
   prints the whole story in one line.

---

## 8. Routine operations

```bash
docker compose ps                       # state + health
docker compose logs -f scraper          # one JSON line per tick
docker compose logs -f gateway          # pairing, sends, disconnects
docker compose restart gateway          # the usual fix for a stuck session
docker compose down && docker compose up -d   # everything, keeps ./data
```

### Restarting the station: the profile is not optional (2026-12-31)

The compose file declares `profiles: ["rag-station"]` on both services, and a
profile that is not activated starts nothing. So this:

```bash
docker compose -f infra/docker-compose.rag-station.yml up -d      # starts NOTHING
docker compose -f infra/docker-compose.rag-station.yml down        # stops NOTHING
```

exits 0 and prints a success line while the station is untouched — worse than a
failure, because the operator believes it and the next person debugs a container
that was never rebuilt. Always name the profile:

```bash
docker compose -f infra/docker-compose.rag-station.yml --profile rag-station up -d --build
docker compose -f infra/docker-compose.rag-station.yml --profile rag-station down
```

`--build` is what makes a restart also pick up new code; without it `up -d`
reuses the old image and the restart is a no-op on the code even though the
process really did restart. After either one, check `curl -s http://127.0.0.1:2785/api/health`:
`status: ok` and `totalSessions: 3` (the live count — the compose file names
eight ids, so a number that jumped is a second gateway, not a recovered one).

Before any of this, confirm what is actually serving port 2785. The live gateway
may be this container, or a bare `node worker.js` started by
`start-openwa-4lines.bat`; running `down` on the container when the bare process
holds the port takes nothing down, and `up -d` then fights it for 2785.

**The only route onto that machine is the PC job runner** (`station start`,
`station stop` in `lib/server/pc-jobs.ts`), and those two entries carry the same
missing-profile trap. If `pc_runner_state.last_seen_at` is stale, nothing will
pick a queued job up at all — on 24 Dec 2026 the runner stopped and a week of
"run it on his PC" answers were quietly unanswerable.

`./data/whatsapp-auth` holds the pairing and `./data/scraper` holds the
watermark. Deleting either loses a pairing or forces a re-read; both survive
`down`, a reboot and a rebuild. Docker is enabled at boot, and every service is
`restart: unless-stopped`, so the station comes back after a reboot on its own.

**Weekly, for the first six weeks:** raise `MAX_DAILY_MESSAGES_PER_LINE` on the
ramp in `docs/WHATSAPP_STATION_LINE_RULES.md` (40 → 80 → 120 → 150), then
`docker compose up -d gateway`. `node scraper/line-guard.cjs cap --day N` prints
the number that day should use.

---

## 9. When a line gets logged out

Distinguish two failures before touching anything.

**A logout** (the phone removed the linked device, or WhatsApp asked for a
re-scan): the gateway is healthy, the session shows as needing a QR, sends fail
with an auth error.

1. `node scraper/line-guard.cjs ownership`: is this number claimed somewhere
   else? If the PC still holds it, stop the PC station first.
2. Stop only that line: `docker compose stop gateway`.
3. Remove only that line's session directory under `./data/whatsapp-auth/`.
   Removing the whole directory logs out every line on the box.
4. `docker compose up -d gateway`, pair that line again (§6).
5. Confirm: `/api/health` shows the session, and one test message to the owner's
   own number arrives.

**A ban or a restriction** (sends blocked, "account under review", the number
cannot log in at all): the line is gone. Do not re-pair it, do not try a new
session on the same number, and do not put it back into a rotation. Retire the
number in `lines.json`, record the date, and treat it as one of the two strikes
in rule 11. Two in a week stops all outreach until the owner decides.

A line that was logged out is not a line that was banned. Treating the second as
the first is how a station burns its numbers.

---

## 10. What could not be tested here, and why

Nothing in this list is a guess about the code; each is a check that needs
something this environment does not have.

| Not tested | Why | What was tested instead |
| --- | --- | --- |
| `docker compose config` | no Docker in the build environment | the YAML was parsed and the structure asserted: services, restart policy, log rotation, healthchecks, and that the scraper holds no WhatsApp credentials |
| the gateway image build | Chromium build needs Docker | the compose wiring, the healthcheck command and the env contract |
| a real sheet write | no Google service-account key | the full write path against a fake Sheets client: tab creation, RAW input, 24-column rows, header-driven master mapping |
| a real WhatsApp pairing | needs a phone and a line | the guard rules that must hold before pairing (`lines.json`, reader-never-sends) |
| the instance itself | no AWS credentials, nothing deployed | the runbook's host steps follow `docs/AWS_REPLICATION_RUNBOOK.md` §3.2 |
| the source query against live Supabase | no live key here | the query shape, filter and watermark are printed by `--explain` for a one-line check on the box |

What was tested and passes: 27 tests, `node --test 'scraper/__tests__/*.test.cjs'`, covering
the five checks on a fixture of six units (one promotable, each rejection for its
own reason), Arabic/English compound identity, the 90-day dedupe, the inbox and
master row shapes, the RAW write option, the ramp, the send window, the jitter,
one-number-one-place, reader-never-sends, the compose contract, and the
`.env.example` having no values.

---

## 11. Cost

| Item | Cost |
| --- | --- |
| The `t3.micro`, if it is still running inside the free tier | 0 |
| The `t3.micro`, if it has to be recreated | the one cost line, and it must be checked in Billing **before** it is created |
| Swap, tunnel, Sheets API, Supabase | 0 (already in place) |
| Lightsail | not used. The design's $24/month is not part of this package |

The free-tier allowance depends on when the account was opened; `docs/AWS_REPLICATION_RUNBOOK.md`
§4 records that and says to verify it in Billing rather than assume it. This
package does not create the instance, so it does not commit to that cost.

---

## 12. What is in this directory

| File | What it is |
| --- | --- |
| `docker-compose.yml` | gateway, scraper, optional tunnel; restart, log rotation, healthchecks |
| `.env.example` | every variable, no value |
| `install.sh` | `--check` verifies and changes nothing; the default installs |
| `scraper/tick.cjs` | the loop: Supabase → inbox tab → master tab |
| `scraper/line-guard.cjs` | caps, send window, jitter, one-number-one-place |
| `scraper/station-switch.cjs` | the switch: status, claim, release, guard, watch |
| `scraper/lines-from-gateway.cjs` | builds lines.json from `GET /api/sessions`; sends nothing |
| `sql/station-control.sql` | the two tables the switch reads: one control row, one heartbeat per host |
| `scraper/healthcheck.cjs` | container healthcheck |
| `scraper/lib/` | sheet sync, Supabase read, run state, line guard |
| `scraper/__tests__/` | 27 tests, no network, no Google, no WhatsApp |
| `fixtures/listings.sample.json` | six units: one good, five with one fault each |
| `lines.example.json` | the line → host manifest, to copy and fill in |
| `docs/WHATSAPP_STATION_LINE_RULES.md` | the 13 rules and where each one is enforced |
