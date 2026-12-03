# 🐍 Sierra Estates Python Scripts

## Overview

Five scripts live in `scripts/python/` (the stale forks of `apps/agents/sierra-estates-bot/*` — `bot-implementation.py`, `api-integration.py`, `system-prompt-deployment.py` — and the dead `send_garden_owners_broadcast.py` were removed on 2026-12-03; the canonical implementations live under `apps/agents/sierra-estates-bot/`):

| Script | Purpose |
| --- | --- |
| `lead-scorer.py` | Score leads on a 1–10 scale from CSV or Supabase |
| `property-sync.py` | Sync Property Finder listings into Supabase |
| `whatsapp-broadcast.py` | Send templated WhatsApp messages to scored leads |
| `analytics-report.py` | Generate a Markdown KPI report from Supabase |
| `test_lead_scorer.py` | Unit tests for the lead scorer |

## Setup

```bash
cd scripts/python
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Create a `.env` file (or export environment variables) before running the Supabase-, Property Finder-, WhatsApp-, or Telegram-enabled scripts.

## CLI Usage

### `lead-scorer.py`

```bash
python lead-scorer.py --source csv --input ./leads.csv --output ./reports/scored-leads.csv --min-score 6
python lead-scorer.py --source supabase --collection leads --output ./reports/scored-leads.csv --min-score 7
```

Scores leads using intent, budget, timeline, and compound-target signals. The output report is always written as CSV.

### `property-sync.py`

```bash
python property-sync.py --dry-run --limit 25
python property-sync.py --compound Mivida --limit 50
```

This script fetches Property Finder listings, normalizes the payload, and upserts into Supabase (`listings`/`properties` per its sync hash).

### `whatsapp-broadcast.py`

```bash
python whatsapp-broadcast.py --source csv --input ./reports/scored-leads.csv --template "Hi {name}, we found a {compound} option near {price}." --min-score 7
python whatsapp-broadcast.py --source supabase --collection leads --template "Hello {name}, new Sierra Estates inventory is live in {compound}." --dry-run
```

Messages support placeholders for `{name}`, `{compound}`, and `{price}`. Non-dry-run execution rate-limits to one message per second.

### `analytics-report.py`

```bash
python analytics-report.py --output-dir ./reports
python analytics-report.py --date-range 2026-06-01:2026-06-30 --send-telegram
```

The report reads from the Supabase tables (`leads`, `listings`, `owners`), then writes `analytics-YYYY-MM-DD.md` into the output directory.

## Environment Variables

| Variable | Used By | Purpose |
| --- | --- |
| `SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL` | all Supabase-backed scripts | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_ANON_KEY` | all Supabase-backed scripts | Supabase API key (service role preferred for server-side scripts; never commit) |
| `PF_API_KEY` | `property-sync.py` | Property Finder API key |
| `PF_API_SECRET` | `property-sync.py` | Property Finder API secret |
| `PF_API_BASE_URL` | `property-sync.py` | Optional Property Finder API base URL override |
| `WHATSAPP_API_URL` | `whatsapp-broadcast.py` | WhatsApp message API endpoint |
| `WHATSAPP_API_TOKEN` | `whatsapp-broadcast.py` | WhatsApp API bearer token |
| `TELEGRAM_BOT_TOKEN` | `analytics-report.py` | Telegram bot token for report summaries |
| `TELEGRAM_CHANNEL_ID` | `analytics-report.py` | Telegram chat/channel id for summaries |

## Troubleshooting

- **`requests`/`telegram` import errors** — activate the virtual environment and reinstall with `pip install -r scripts/python/requirements.txt`.
- **Supabase auth errors** — export `SUPABASE_URL` and a valid key before running; scripts fail fast with a clear message when the key is missing.
- **Property Finder request failures** — verify `PF_API_KEY`, `PF_API_SECRET`, and (if needed) `PF_API_BASE_URL` against the provider environment you are calling.
- **WhatsApp delivery failures** — confirm the API URL/token pair, then rerun with `--dry-run` to validate rendered message content safely.
- **Telegram summary errors** — make sure the bot is already added to the destination channel and can post messages there.
