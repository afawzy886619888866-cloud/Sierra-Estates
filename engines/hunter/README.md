# Hunter Engine — Owner-Direct Hunt | محرك البحث عن الملاك المباشرين

**English** — The hunter finds *owner-direct* units (no brokers) across dubizzle,
bayut, aqarmap, Facebook groups and WhatsApp DMs, filters them through a
two-stage broker filter, re-checks availability of already-synced listings, and
emits dedup-ready reports. **Everything is a dry run by default** — the only
mode that writes anywhere is `--apply` (and it needs the Supabase service key
that exists only in server environments).

**العربية** — محرك Hunter يبحث عن الوحدات المعروضة **من المالك مباشرة** (بدون
وسطاء) في dubizzle وbayut وaqarmap ومجموعات فيسبوك ورسائل واتساب الفردية، ثم
يفلترها على مرحلتين (قواعد + تاريخ + مصنّف ذكاء اصطناعي) ويعيد فحص توفر
الوحدات المسجلة. **كل التشغيل افتراضياً Dry-Run** — الكتابة تحدث فقط مع
`--apply` (وتتطلب مفتاح Service Role الموجود في بيئة السيرفر فقط).

---

## Install | التثبيت

```bash
pip install -r engines/requirements.txt
playwright install chromium   # needed for aqarmap (SPA) + facebook only
```

## Run | التشغيل

```bash
# DRY RUN (default): local fixtures only, zero network, zero writes
python -m engines.hunter.run

# Live fetch (polite pacing, quiet hours, circuit breaker all active)
python -m engines.hunter.run --sources dubizzle,bayut --live --max-items 20

# Apply (server envs only): push owner listings to Supabase
python -m engines.hunter.run --apply

# Availability re-check of synced listings (dry-run report)
python -m engines.hunter.core.availability --from-file rows.json
python -m engines.hunter.core.availability --from-file rows.json --apply

# WhatsApp DM scan (exports dir, individual chats only, groups skipped)
python -m engines.hunter.run --sources whatsapp --wa-dir dm-exports
```

Report: `engines/hunter/state/hunt-report.json` (gitignored — may carry PII).

## Env keys | متغيرات البيئة (`SIERRA_HUNTER_*`)

| Key | Default | Purpose |
|---|---|---|
| `SIERRA_HUNTER_JITTER_MIN_MIN` / `SIERRA_HUNTER_JITTER_MAX_MIN` | 18 / 42 | Random inter-request jitter (minutes) |
| `SIERRA_HUNTER_QUIET_START` / `SIERRA_HUNTER_QUIET_END` | 2 / 7 | Scraping pause (local time) — see "Two different quiet hours" below before changing it |
| `SIERRA_HUNTER_COOLDOWN_MIN_H` / `SIERRA_HUNTER_COOLDOWN_MAX_H` | 4 / 6 | Circuit-breaker cooldown hours (captcha/403/429) |
| `SIERRA_HUNTER_PROXY_POOL_URL` | *(empty)* | Residential proxy endpoint; `{session}` placeholder rotates per launch |
| `SIERRA_HUNTER_FB_GROUP_URLS` | *(empty)* | Comma-separated Facebook group URLs (New Cairo / Fifth Settlement) |
| `SIERRA_HUNTER_WA_SINCE` / `SIERRA_HUNTER_WA_UNTIL` | `2026-06-01` / `2026-12-04` | WhatsApp DM window |
| `SIERRA_HUNTER_WA_EXPORTS_DIR` | `dm-exports` | WhatsApp chat exports directory |
| `SIERRA_HUNTER_OWNER_MIN_CONFIDENCE` | 55 | Stage-2 min confidence to tag `source_type='owner'` |
| `SIERRA_HUNTER_BROKER_MAX_UNITS` | 3 | History gate: max distinct units before broker pattern |
| `SIERRA_HUNTER_BROKER_HISTORY_DAYS` | 60 | History gate window (days) |
| `SIERRA_TIMEZONE` | `Africa/Cairo` | Timezone for quiet hours / scheduling |
| `SIERRA_HUNTER_DUBIZZLE_URL` / `SIERRA_HUNTER_BAYUT_URL` / `SIERRA_HUNTER_AQARMAP_URL` / `SIERRA_HUNTER_FACEBOOK_URL` | built-ins | Override per-source search URLs (comma-separated) |
| `SIERRA_CLASSIFIER_PROVIDER` | `heuristic` | `heuristic` (offline) \| `deepseek` \| `openai-compatible` |
| `SIERRA_CLASSIFIER_MODEL` | `deepseek-chat` | LLM model (when provider != heuristic) |
| `SIERRA_CLASSIFIER_TIMEOUT_S` | 20 | LLM timeout; any failure falls back to the heuristic |
| `SIERRA_CLASSIFIER_MASK_PHONES` | true | Mask phone digits before any LLM call |
| `WHATSAPP_API_URL` + `WHATSAPP_API_KEY` + `OPENWA_SESSION_ID` | *(empty)* | Optional OpenWA live mode (exports stay primary) |

## Session-state login (Facebook)

The Facebook adapter uses a **persistent Playwright profile** at
`engines/hunter/state/facebook_profile/`. The first run detects the login
form, prints instructions and exits cleanly. Log in **once, manually, with the
owner's account** in that browser window; cookies persist and later runs work
headless. **This code never enters, stores or logs credentials.** Scan
bookkeeping lives in `engines/hunter/state/fb_state.json`.

WhatsApp uses **chat exports** (phone → export chat → text file into
`SIERRA_HUNTER_WA_EXPORTS_DIR`) or the optional OpenWA gateway — never
credentials in code.

## Dry-run vs `--live` / `--apply` doctrine

* **Default (no flags):** no network, no writes. Adapters parse local
  fixtures under `engines/tests/fixtures/` when present, else print what they
  *would* do and exit 0.
* `--live`: network fetches allowed — under the pacing doctrine below.
* `--apply`: the ONLY mode that writes (Supabase `upsert_listing` /
  `update_listing_status` via a client constructed with
  `allow_service_writes=True`; requires `SUPABASE_SERVICE_ROLE_KEY`).

## Pacing & ToS note | ملاحظة السلوك والشروط

Scrapers run under the owner's own accounts at conservative pacing we chose:
**18–42 min randomized jitter**, a **scraping pause 02:00–07:00 Cairo**, and a
**circuit breaker** (random 4–6 h cooldown on any captcha/403/429, extended by
repeat failures). Compliance with each site's Terms of Service is the
operator's responsibility.

The pause is **our precaution, not an instruction from him.** It was recorded
here for three weeks as "the owner mandated (2026-12-04)"; on 2026-12-22 he was
asked for that sentence and there is none - no message, no decision entry. The
reason stands on its own without the attribution: an account crawling a property
site at 3am looks like what it is, a ban costs him the source, and that is worth
more than five hours of scraping. Keep the pause; do not attribute it to him.

### Two different quiet hours — do not merge them

This engine's `SIERRA_HUNTER_QUIET_*` window is **not** the outreach rule, and
the outreach rule is **not** this window. They protect different people and
they were decided separately:

| | hours (Cairo) | what it stops | why |
|---|---|---|---|
| **Outreach quiet hours** | **21:00–09:00** | messages and calls **to owners** | courtesy to the owner. Reading, research, scraping and internal work are unaffected. |
| **This engine's scraping pause** | 02:00–07:00 | this scraper's traffic **to third-party sites**, under the owner's own accounts | our own precaution, not his instruction: an account that browses a property site at 3am looks like what it is, and a ban costs him the source. |

They overlap by accident, not by design. On 2026-12-22 the two were confused:
the outreach window was read as a blanket "no work at night" ban and blocked a
benchmark read at 3am, which it was never meant to do. If you are about to stop
some work because of "quiet hours", the question is **who receives it**:
if the answer is a person being contacted, it is the 21:00–09:00 rule; if the
answer is a third-party site being scraped under his account, it is this
02:00–07:00 pacing; if the answer is nobody, there is no quiet hour and the
work runs.

المحرك يعمل بحسابات المالك نفسه وبإيقاع متحفظ: تأخير عشوائي ١٨–٤٢ دقيقة،
ساعات هدوء ٢:٠٠–٧:٠٠ صباحاً بتوقيت القاهرة، وقاطع دائرة يتوقف ٤–٦ ساعات عند
أي كابتشا أو حجب. الالتزام بشروط استخدام كل موقع مسؤولية المشغّل.

## Package layout

```
engines/hunter/
├── core/
│   ├── stealth_browser.py    # StealthBrowser, PacingScheduler, CircuitBreaker
│   ├── broker_filter.py      # Rule & history gate + heuristic/LLM classifier
│   └── availability.py       # Daily availability re-checker + CLI
├── adapters/
│   ├── base.py               # BaseAdapter contract + shared extractors
│   ├── dubizzle.py           # q-direct-from-owner searches
│   ├── bayut.py              # bayut.eg (JSON-LD + INITIAL_STATE + DOM)
│   ├── aqarmap.py            # SPA via StealthBrowser + JSON payload mode
│   ├── facebook_groups.py    # Persistent-session group scanner
│   └── whatsapp_dm_owners.py # parse-engine.mjs port + owners-dm report
├── run.py                    # CLI orchestrator
└── state/                    # gitignored: profiles, breaker, reports
```
