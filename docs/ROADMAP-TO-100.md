# Roadmap to 100%

> **Kept as a record, dated.** The status lines below were written before the December 2026 work: the percentages are an estimate, not a measurement, and the blockers they name are out of date (GitHub billing no longer blocks CI, and the schedule now lives on the Worker's cron triggers, not on two schedulers). The stage list still names real open decisions, such as one scheduler and a canonical unit-code scheme; read those against `docs/OWNER-TODO.md`, which is the current list for the owner. Nothing here was deleted.

Where we are: about 42% of full power (simple average of 9 engines, an estimate, not a measurement). This file says what moves each engine to 100%, in order, and what blocks it. Items marked **Owner** need Ahmed. Everything else can be prepared without him.

Rule for every stage: nothing is sent, published, deleted or deployed without approval. Write steps run as a dry run first.

## Targets by engine

| # | Engine | Now | Needed for 100% | Blocked by |
|---|---|---|---|---|
| 1 | Inventory | 55% | One unit-code scheme, one sync writer, missing prices and photos filled, dry-run reports | **Owner**: pick the code scheme |
| 2 | Client website | 70% | Ship homepage PR #114, map and Price & Yield Lab live, listing pages checked on mobile | **Owner**: build route (CI minutes or a 4 GB+ machine) |
| 3 | Lead and matching | 45% | Compound field on every lead, broker confirmation step, matching rerun weekly | Broker confirmation workflow |
| 4 | Outreach | 35% | Approved message templates, opt-out handling, small paced batches, reply classifier on | **Owner**: approve wording and eligibility |
| 5 | AI agents | 40% | Parser, coder, matcher, qualifier wired to the same data, evaluation harness gating changes | Clean data (engine 1) |
| 6 | Syndication and ads | 15% | Property Finder publish flag fixed so a unit is "published" only after PF confirms; ad scorer; social posts | **Owner**: Property Finder credentials and ad approval |
| 7 | Team and company pack | 60% | Final v4 pack, role and commission scheme signed off | **Owner** |
| 8 | DevOps and quality | 40% | CI running again, one scheduler (runner or GitHub cron, not both), env split per service, tests green | **Owner**: GitHub billing |
| 9 | Data hygiene and ops | 20% | Backups, mail and file tidy-up, secrets rotation record | **Owner** for account access |

## Stages

### Stage 0: unblock (days 0 to 2)
1. Owner: restore GitHub Actions billing, or choose to build on a machine with 4 GB+ free RAM.
2. Owner: review and approve PRs #114 (homepage), #115 or #116 (README; keep one), and this one.
3. Ship #114 after a real build, with a recorded rollback version.
4. Pause duplicate GitHub cron workflows once the token has the needed scope (or Ahmed does it in Settings).

### Stage A: clean data (week 1 to 2)
1. Owner: choose the canonical unit-code scheme. Keep other codes as aliases.
2. Keep one sync writer for Supabase and the master sheet. Disable the others.
3. Fix missing prices (about 3,971 units) and photos (about 173 of 15,780 available units) with a dry run and a review sheet before any write.
4. Add a compound field to leads so matching works for the one third of clients that have none.
Exit check: duplicate rate and missing-field counts reported before and after.

### Stage B: matching and outreach (week 2 to 4)
1. Broker confirmation column drives "available" claims. No claim without it.
2. Owner: approve message wording, audience and channel. Check marketing permission for each list; Property Finder inquiry contacts are not blanket consent.
3. Send in small batches, watch replies, honor opt-outs.
4. Rerun matching on a schedule.

### Stage C: syndication and ads (week 4 to 6)
1. Fix the published flag against Property Finder confirmations.
2. Turn on the ad scorer and photo gate.
3. Owner: approve social posts and the first ad budget.

### Stage D: hardening (week 6 to 8)
1. Dashboards for lead, match, response and publish rates.
2. Backups and restore test. Secrets rotation list.
3. Evaluation harness gates changes to agents.
4. Archive stale docs and legacy folders (see `docs/REPO-MAP.md`).

## Expected movement

Estimates, same method as the 42% figure.

| After | Overall |
|---|---|
| Stage 0 | about 48% |
| Stage A | about 62% |
| Stage B | about 76% |
| Stage C | about 88% |
| Stage D | about 100% on this scorecard |

These move only when the work is done and checked, not when documents are written.
