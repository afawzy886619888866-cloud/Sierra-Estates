# Claim log

Who is working on what, right now. One line per piece of work.

## Lanes, first

Four workers, one repo, and no two of them on the same work. These are rules a
pull request is checked against, not advice. `.github/workflows/lane-guard.yml`
runs `agents/check-lane.mjs` on every pull request and fails it when a lane is
missing, does not match the files, or reaches into another worker's paths.

1. **The seven fleet agents write code, one owner per path, never two.** The
   seven are `site-frontend`, `data-core`, `admin-console`, `automation`,
   `whatsapp-channel`, `listings-growth`, `analytics`, defined in
   `agents/fleet.json` and registered in `agents_registry`. A fleet pull request
   states `Lane: fleet` and `Owner: <agent id>`, and every domain path it touches
   must belong to that agent.
2. **Copilot reviews and runs tests. It never writes to a domain path.** A
   pull request from that lane states `Lane: copilot`, and it fails the moment it
   edits a path any agent owns.
3. **Anti-Gravity takes one specific order at a time on its own branch.** It
   states `Lane: anti-gravity` and `Order: <the one order>`. If the order lives
   inside a domain path, it also states `Owner: <agent id>` and may touch that
   owner's paths only. One order per branch, never two owners in one branch.
4. **Every pull request states which lane it came from.** A pull request that
   touches no domain path still names its lane, because "which lane" is the
   question that stops two workers starting the same file.

Where a rule and a job disagree, the rule in this section wins and the job gets
fixed. One known disagreement is written down in `agents/lanes.json`: his rule
says anti-gravity never touches a fleet path, and its current order (the five
false-success jobs) lives inside `automation`'s paths, so the enforced rule is
"never inside a domain path without naming its owner".

**Before your first edit:** add your line.
**When your pull request merges:** remove it.
**While a line is there:** that area is taken. Do not edit those files. Ask in the pull request and wait for the answer there.
**A line older than three days with no open pull request:** delete it, and say so in the pull request that removes it.

Keep this to one screen. A claim log nobody maintains is worse than none.

## Claims

| Area | Claimed by | Since | Doing |
| --- | --- | --- | --- |
| app: apps/sierra-estates-realty/app/api/agents/openclaw/v1/chat/completions/route.ts, apps/sierra-estates-realty/lib/server/openclaw-privacy.ts, apps/sierra-estates-realty/lib/llm/agent-router.ts, apps/sierra-estates-realty/__tests__/openclaw-gateway-v1.test.ts | Anti-Gravity (local PC) | 2026-12-27 | fix Hermes compatibility on sierra-soul gateway (raise message cap, eliminate date/JID/agency-line privacy-lock false positives, support OpenAI tool calls) |
| automation: apps/sierra-estates-realty/lib/server/cron-dispatch.ts, apps/sierra-estates-realty/__tests__/cron-dispatch.test.ts, apps/sierra-estates-realty/wrangler.jsonc | Instinct (cloud) | 2026-12-27 | move the Sunday list onto the Cloudflare router, so 09:00 Africa/Cairo is a real clock instead of a GitHub cron that never delivered |
| whatsapp-channel: apps/sierra-estates-realty/lib/server/whatsapp-queue.ts, apps/sierra-estates-realty/__tests__/whatsapp-queue.test.ts, supabase/migrations/20261224_139_atomic_whatsapp_sender_claim.sql | Instinct (cloud) | 2026-12-24 | replace sender quota read-modify-write with an atomic Postgres claim and add concurrency coverage |
| whatsapp-channel: apps/agents/whatsapp-multi-session | Anti-Gravity (local PC) | 2026-12-22 | honor the selected platform in session-storage paths and fix cross-platform tests |
| CI and deploy: .github/workflows/deploy-cloudflare.yml, scripts/ops/sierra/smoke_production.sh + smoke-allowlist.json | Instinct (cloud) | 2026-12-23 | record the deployment against the sha that was built, and allowlist five known-bad prices so the smoke gate stops drowning real failures |

| app: apps/sierra-estates-realty/app/admin/focus, apps/sierra-estates-realty/app/api/admin/push, apps/sierra-estates-realty/app/api/admin/focus, apps/sierra-estates-realty/app/admin/sw, apps/sierra-estates-realty/app/admin/manifest.webmanifest, apps/sierra-estates-realty/lib/server/web-push.ts, apps/sierra-estates-realty/lib/server/push-store.ts, apps/sierra-estates-realty/lib/server/focus-screen.ts, apps/sierra-estates-realty/lib/tasks/push-reminders.ts, apps/sierra-estates-realty/app/api/cron/tasks-reminders/route.ts, supabase/migrations/20261228_157_push_notifications.sql | Instinct (cloud) | 2026-12-28 | an installable focus screen with real push reminders |

Empty is the normal state. One filled line looks like this:

```text
| app: apps/sierra-estates-realty/app/request | Anti-Gravity | 2026-12-20 | smart filter panel and map wiring |
```

`Claimed by` is `Instinct (cloud)` or `Anti-Gravity (local PC)`.

Areas are the ones in [`AGENTS.md`](AGENTS.md): app, migrations, ops scripts, local stack, docs, runner workflows, CI and deploy. When you are claiming something smaller than a whole area, name the paths, as above.
