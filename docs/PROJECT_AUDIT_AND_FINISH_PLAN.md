# Sierra Estates: audit of deployment, automation and workflows, and the plan to finish

Date: 2026-12-03. Draft. Read-only audit of `main` plus live GitHub Actions data and public site checks. Nothing was changed except this document. Percentages are an estimate (method in section 6), not a measurement.

## 1. Why the GitHub Deployments page looks empty

- The page does show deployments, but only the environment `Cloudflare Production`, and the last one is **2026-11-25**. Every one of them came from a manual run (`workflow_dispatch`) of `Deploy Cloudflare (Unified)`.
- That is by design. The workflow says "merging a PR never deploys. A separate authorized manual dispatch is required."
- Vercel is not used any more. The README and docs say Vercel and Firebase were retired on 2026-11-19 and the site is one Cloudflare Worker (`sierra-estates`). The `Deploy Vercel` workflow file is gone, only its old run history remains.
- Effect: the live site (https://sierra-estates.net answers 200, `/api/health` healthy, 31,131 properties) is running code from 2026-11-25 or earlier, unless Cloudflare also builds from git on its own (unverified, I have no Cloudflare dashboard access here). Merges since then, including the broker batch send (#160) and the memory work (#169 to #171), are in the repo but are probably NOT live.
- Decision for the owner: keep the manual gate, or auto-deploy after CI is green on `main` (recommended, one small workflow change, can be limited to the app paths).

## 2. Architecture in one picture

- **Site and admin**: Next.js on one Cloudflare Worker. Public site, admin console, API routes, cron routes.
- **Database**: Supabase (listings, leads, `whatsapp_queue`, `unified_memory`, `broker_memory_*`).
- **Operator PC** (not in the cloud): `workflows/runner.js` (24+ scheduled jobs), the WhatsApp gateway (8 lines, OpenWA), the intelligence API.
- **GitHub Actions**: CI, deploy, `Automations` (calls the Worker's cron dispatcher), `WhatsApp Owner Outreach`, `Production agent fleet` (health gate), CodeQL, smoke test.
- **Memory and learning**: memory engine, broker Soul, RAG harness, nightly improve loop (see `docs/architecture/UNIFIED_MAIN_MEMORY.md`).
- **Harness / "hairaickey" (agent hierarchy)**: the agent fleet and the DeepSeek/RAG harness. The fleet run is a daily health gate; it currently fails (section 3).

The weak point: the real automation (WhatsApp, scraping, outreach) lives on one operator PC, and GitHub Actions is used as a second, thinner copy. Whenever the PC is off, out of disk, or the gateway is down, the workflows stop silently.

## 3. Live evidence (GitHub Actions, last days)

| Check | Evidence | Meaning |
|---|---|---|
| `Production agent fleet` | Fails every day since 2026-11-28. Latest 12-03 08:20 UTC: **WhatsApp queue backlog 5,134 messages (limit 250)**, workflow error rate 24.3% (limit 25%) | Messages are queued but not being sent. Error rate is one point from breaching too. |
| `Automations` (Worker cron dispatch) | Failed every run 11-26 to 11-29 (8 to 9 per day). Since 11-30 mixed. 12-03 12:34 failure: `sync-leads` returned 500, `PF Auth failed (production 403)` | The 3-hourly and daily jobs are unreliable. Property Finder auth is rejected. |
| `WhatsApp Owner Outreach` (Actions) | Expected every 30 min (about 22 runs/day). Actual: 1 to 3 runs per day. 11-25 to 11-29 all failed. 12-03 failed at install: `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH` (lockfile overrides do not match package.json) | The owners workflow barely runs, and when it does, it can fail before sending. CI on `main` is green now, so the lockfile may already be fixed. Not re-verified for this workflow. |
| `Sierra Evolution Engine` | Last run 2026-10-23, failed | Dead. |
| Disabled workflows | 8 are disabled manually (EC2 automations, quarantine, telegram watch, ops-retriage, etc.) | Old one-off ops tools. `EC2 WhatsApp and Owner Automations` is disabled too, so the EC2 path is off. |

## 4. The two workflows you asked about

### 4a. Scraping WhatsApp groups for new units, daily and at night

What exists:
- `workflows/01-whatsapp-scraper`: reads group chatter from the gateway harvester. In the registry it is **paused** on purpose (second-session ban risk).
- `workflows/20-broker-sync`: every 30 min, turns harvested group offers into Sheets and Supabase `listings` as `REVIEW_REQUIRED` (source `whatsapp_broker` / `whatsapp_owner`). Rules: buyer requests split off, owner vs broker, dedupe by phone, phones normalized, no-phone rows quarantined.
- `archived-groups-harvest`: weekly (Sunday 04:00 Cairo), last 30 days of the 70 broker groups.
- `usb-phone-harvester`: twice a week (Sun and Wed 10:00), needs a phone plugged in by USB.

Why it is "not fully recognized":
1. There is **no job that says "every day and every night, scrape the groups for new units"**. What runs is a 30-minute sync (needs the gateway and the PC up), a weekly deep harvest and a twice-weekly USB pull.
2. New units land in Sheets and in Supabase as `REVIEW_REQUIRED`, **not in the repo**. The repo holds code and docs, not listing data. If "add to the repo" means a visible daily file or report, that does not exist yet.
3. Nobody sees the result: there is no daily "new units found today / tonight" report with counts, and no alert when the count is zero.
4. All of it depends on the PC runner and the gateway. The 5,134 queued messages and the earlier full disk show the PC side is not stable.

### 4b. Why the owners workflow dies

Most likely causes, in order of evidence:
1. **Install failure in Actions** (`ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`) on the Actions copy. Seven of the last 13 runs failed (all of 11-25 to 11-29, and 12-03).
2. **GitHub throttles the schedule**: 1 to 3 runs a day instead of 22. A 30-minute schedule on GitHub Actions is not reliable. The PC runner is meant to be the real engine.
3. **The send side is clogged**: `whatsapp_queue` backlog 5,134 vs limit 250. The dispatcher (`whatsapp-dispatch`) is limited by Cairo hours 10 to 20, a 40-message batch, opt-out filters and the gateway being up. Outreach can queue faster than it drains.
4. **PC dependencies**: gateway down, disk full, `CRON_SECRET` missing or a session logged out all stop it silently, with no alert reaching you.
5. Property Finder auth 403 breaks `sync-leads`, which feeds the owners flow with fresh leads.

Not verified (no access to the PC or the gateway): whether the runner is running right now, gateway line status, disk space.

## 5. Job inventory (runner on the PC unless noted)

Active registry rows: gateway-sentinel (5 min), daily-digest (03:00), units-sync (2 h), owner-outreach (every 30 min, 09 to 21), whatsapp-dispatch (15 min), broker-sync (30 min), sheets-supabase-sync (10 min). Also scheduled: scribe, curator, atlas-sync and closer guardians, ops-watchdog, outreach digests, number-verifier (02:00), owner-feedback-registry, archived-groups-harvest (Sun 04:00), owners-reply sweep (20:00), github radar (06:00), idle-self-improve (03:30), rag-zero-hit-harvest (05:00), rag-accuracy-gate (05:30), cron-night (02:10 UTC), cron-morning (06:10 UTC), lead timers, sync-leads, price-index.
In GitHub: Automations (hourly whatsapp-dispatch, 3-hourly lead timers + SLA + LLM catalog + memory consolidation, night, morning, sync-leads, monthly price-index), outreach, fleet, CI, deploy (manual), smoke (daily 07:00 UTC).
Gap: none of these has a single status page. Failures are only visible by opening Actions.

## 6. Percent done (estimate)

Method: 12 areas, each scored by "built" and "proven running in the last 7 days", equal weight.

| Area | Done |
|---|---|
| Public site on Cloudflare | 85% |
| Database and data model | 85% |
| Admin console | 75% |
| CI and code health | 80% |
| Deploy pipeline (manual gate, stale live version) | 55% |
| WhatsApp gateway (8 lines, stability) | 60% |
| Owner outreach workflow | 45% |
| Group scraping and new-unit ingestion | 35% |
| Property Finder sync | 60% |
| Memory and learning loop | 45% |
| RAG and harness quality loop | 60% |
| Monitoring and alerts | 40% |

Average: about **60% done, about 40% remaining**. The remaining 40% is mostly making the existing automation run every day without a person watching, not new features.

## 7. Plan to finish

Phase 1, stop the bleeding (1 to 2 days)
1. Confirm the PC runner, gateway lines and free disk. One status check or one-line script, results reported to the owner.
2. Confirm outreach installs again (lockfile). If it still fails, regenerate the lockfile in a PR.
3. Drain the 5,134-message queue safely: find out which messages are stale, expire old ones, then let dispatch send within limits. Real sends still need the owner's explicit approval.
4. Fix the Property Finder 403 for `sync-leads` (token or IP issue; needs the owner's PF credentials check).

Phase 2, make deploy and runs predictable (2 to 3 days)
5. Deploy: auto-deploy to Cloudflare when CI is green on `main` (owner decides), so merges reach the site.
6. Move the schedule that matters off GitHub's unreliable cron: keep the PC runner as the engine and use Actions only as a watchdog that alerts when a job has not run.
7. Re-enable the memory settings from the memory doc (`MEMORY_PERSISTENCE=database`).

Phase 3, the group scraping workflow you asked for (3 to 4 days)
8. Add two clear jobs: **Daily 09:00 Cairo** and **Night 23:00 Cairo** group sweep, reading the gateway harvester (no second session), writing new units to Supabase as `REVIEW_REQUIRED` and to the Sheet.
9. After each sweep write one report row and a committed or admin-visible file: groups scanned, messages read, new units, duplicates, rejected (no phone), top compounds. Send a Telegram summary; alert if the count is zero twice in a row.
10. Keep the weekly 30-day harvest as the safety net.

Phase 4, owners workflow health (2 to 3 days)
11. Single owner-outreach engine (PC runner), no duplicate from Actions. Add the heartbeat and the alert.
12. Backlog and error-rate alerts at 150 queued messages and 15% errors, before the fleet gate breaches.

Phase 5, learning loop (1 to 2 days)
13. Verify `unified_memory` is filling, the 3-hourly consolidation runs, the nightly loop scores are reported.

## 8. Decisions needed from the owner

1. Auto-deploy to Cloudflare after green CI on `main`? (Recommended: yes.)
2. Which PC runs the runner and gateway, and may I get a one-line status script run on it?
3. Group scraping times: daily 09:00 and night 23:00 Cairo OK?
4. Should the daily new-unit report be a file committed to the repo, an admin page, or only Telegram?
5. Property Finder auth: who regenerates the production API key if it expired?
6. Old queued WhatsApp messages: expire anything older than how many days?

## 9. Not verified

PC runner and gateway state, disk space, Cloudflare dashboard (git builds, cron triggers, secrets), Supabase live row counts, whether the lockfile problem is already fixed for the outreach workflow.
