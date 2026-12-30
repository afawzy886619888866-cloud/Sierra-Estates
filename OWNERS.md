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
| app: apps/sierra-estates-realty/app/(site)/careers, apps/sierra-estates-realty/app/site-styles/career.css, apps/sierra-estates-realty/components/client/CareerApplicationForm.tsx, apps/sierra-estates-realty/components/site/SiteFooter.tsx, apps/sierra-estates-realty/app/site-styles/quiet-system.css | Instinct (cloud) | 2026-12-30 | careers page: the founder's closing line, one shield on the page, copy pass |
| app: apps/sierra-estates-realty/app/api/agents/openclaw/v1/chat/completions/route.ts, apps/sierra-estates-realty/lib/server/openclaw-privacy.ts, apps/sierra-estates-realty/lib/llm/agent-router.ts, apps/sierra-estates-realty/__tests__/openclaw-gateway-v1.test.ts | Anti-Gravity (local PC) | 2026-12-27 | fix Hermes compatibility on sierra-soul gateway (raise message cap, eliminate date/JID/agency-line privacy-lock false positives, support OpenAI tool calls) |
| Ops scripts + CI and deploy + Runner workflows + Local stack: scripts/inventory/collect-owner-units-to-drive.mjs, scripts/inventory/collect-owner-units-to-drive.test.mjs, workflows/11-number-verifier/verify.js, sierra_master.py, infra/cloudflare/whatsapp-workflow/src/index.ts, start-sierra.bat, scripts/windows-autostart/start-sierra-automation.ps1, scripts/*.gs, scripts/google-apps-script/apps-script-easy-listing.gs, tools/easy-listing/apps-script-easy-listing.gs | Anti-Gravity (local PC) | 2026-12-29 | consolidate all owner Drive folder sync + repoint remaining scripts/triggers to King Master (fix/consolidate-king-master) |


Empty is the normal state. One filled line looks like this:

```text
| app: apps/sierra-estates-realty/app/request | Anti-Gravity | 2026-12-20 | smart filter panel and map wiring |
```

`Claimed by` is `Instinct (cloud)` or `Anti-Gravity (local PC)`.

Areas are the ones in [`AGENTS.md`](AGENTS.md): app, migrations, ops scripts, local stack, docs, runner workflows, CI and deploy. When you are claiming something smaller than a whole area, name the paths, as above.
