Lane: anti-gravity
Order: sync of local work with main
Owner: automation

<!--
  LANE DECLARATION - the lane guard reads the three lines above (agents/lanes.json).
  They are filled with the sync/machine default on purpose: a pull request opened
  without a body inherits this template verbatim, and a generated sync that touches
  no domain path should not be red for a line nobody typed.

  Change them when this change is not a sync:
    - fleet        code inside one agent's paths -> Owner: <agent id from agents/fleet.json>
    - copilot      reviews and tests only, no domain path
    - anti-gravity one order on its own branch -> Order: <the order>, and Owner: <agent>
                   if it edits a domain path
    - dependencies package bumps from the dependency bot

  The defaults do not weaken the guard: it still checks the files against the
  declared lane, so a domain path claimed under the wrong Owner fails, and a fleet
  or anti-gravity pull request that edits a domain path must name that path's agent.
-->

# Pull Request

<!--
  Sierra Estates PR — see docs/DEPLOYMENT.md for the deployment & architecture policy.
-->

## What & why

## Deployment & architecture policy ([DEPLOYMENT.md](../docs/DEPLOYMENT.md))

- [ ] No heavy/long-running work added to a Next.js request or Cloudflare Worker request (scrapers/agents/bulk sends run on the runner host / n8n / Actions).
- [ ] Admin changes (if any) stay in `apps/sierra-estates-realty/app/admin/` — no second admin UI.
- [ ] No secrets/service-account JSON committed; new env vars documented in `*.env.example` only.
- [ ] New app/service (if any) classified per §7 and **registered in the docs/DEPLOYMENT.md matrix + CLAUDE.md**.
- [ ] Any new HTTP surface uses a `*.sierra-estates.net` subdomain.

## Checks

- [ ] `pnpm run lint` (hard CI gate)
- [ ] `pnpm type-check` run locally
- [ ] `pnpm build` run locally (until build is a hard gate)

## Deploy impact

<!-- e.g. "auto-deploys to Cloudflare (unified worker) on merge", "needs Supabase migration applied", "runner-host only", "docs only — no deploy" -->
