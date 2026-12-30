---
name: sierra-scheduled-automation
description: Configure, audit, and maintain Sierra Estates' scheduled automations across Cloudflare Cron Triggers, GitHub Actions, and Antigravity /schedule jobs in Africa/Cairo timezone.
---

# Sierra Estates Scheduled Automation

## Scheduler Architecture

- **Primary production scheduler:** Cloudflare Worker `/api/cron/*` routes dispatched by `apps/sierra-estates-realty/lib/server/cron-dispatch.ts` (`ROUTER_CRON`).
- **GitHub Actions workflows:** Manual/dispatched doors and periodic maintenance (`.github/workflows/`). Note that GitHub's native `schedule:` cron can drift by hours; critical time-sensitive jobs (like `brain-brief.yml` at `06:05 UTC` / `08:05 Africa/Cairo`) are dispatched by Cloudflare Cron Triggers.
- **Timezone:** All founder-facing schedules, stamps, and audit reports use `Africa/Cairo`.

## Ledger & Observability

- Every scheduled workflow reports its final status to `automation_runs` using `./.github/actions/report-outcome` (`job`, `result`, `error`, `cron_secret`).
- Never report `success` when a step was skipped due to an upstream failure or when a required delivery/push failed.

## Antigravity `/schedule` Audit & Reporting

When running recurring workflow/automation audits via Antigravity `/schedule`:
1. Check recent GitHub Actions runs (`gh run list --limit 30`) for loops, repeated failures, or skipped-but-green runs.
2. Verify `brain.yml` and `brain-brief.yml` health (confirm no `brain: rebuild` loop commits on `main`).
3. Verify `node scripts/brain/build.mjs --check` and `node scripts/brain/build-work.mjs --check` status.
4. Summarize findings with `Africa/Cairo` timestamps, separating verified failures, passing runs, and open items.
