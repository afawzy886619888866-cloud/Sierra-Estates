# Repository map

Folder-by-folder guide to the Sierra Estates monorepo, plus cleanup proposals. This file only documents. No folder was moved or renamed in the change that added it.

## Top-level folders

| Path | Purpose | Status | Move risk |
|---|---|---|---|
| `apps/sierra-estates-realty` | Website and admin (Next.js on Cloudflare Worker) | Live | High: build, CI and deploy paths reference it |
| `apps/api` | FastAPI services | Operational | Medium |
| `apps/agents` | Bots (WhatsApp multi-session, scraper, Vertex agent, Telegram bot) | Operational | High: `ecosystem.config.cjs` and npm scripts point here |
| `apps/automations`, `apps/whatsapp-bot` | Small TypeScript services | Partial | Low to medium |
| `packages/*` | Shared libraries | In use | High: workspace globs and imports |
| `packages/open-memory` | Third-party project, excluded from the workspace | Vendored | Low |
| `workflows/` | Automations in 26 numbered folders, runner, admin bridge | Operational | High: PM2, Docker and cron paths |
| `supabase/` | Migrations and RLS tests | Live | High |
| `scripts/` | Operator and maintenance scripts (350 files) | Mixed | High: many `package.json` scripts reference them |
| `infra/` | Docker, Cloudflare, AWS, Kubernetes, n8n | Mixed | Medium |
| `deploy/` | Legacy static SPA | Legacy | Low |
| `services/openwa` | WhatsApp gateway service files | Operational | Medium |
| `docs/` | Architecture notes, runbooks, dated reports | Mixed | Low |
| `.github/workflows/` | CI, deploy, scheduled jobs | Mixed | High |
| `agents/`, `automations/`, `core/`, `lib/`, `ops/`, `transport/`, `tools/`, `config/`, `prompts/`, `tests/`, `patches/`, `assets/`, `public/`, `announcement/` | Small or single-purpose folders | Mixed | See below |
| Root `*.bat`, `*.ps1`, `*.vbs` | Windows launchers for the operator PC | Operational | High: start-up tasks reference them by name |
| Root `sierra_master.py`, `sierra_webhook.py` | Python entry points | Operational | High: PM2 uses `sierra_webhook.py` |
| Root `schema.sql` | An older schema export nothing reads; `supabase/schema.sql` is authoritative | Stray | Low: no reader; deletion is Ahmed's call |
| `config/template.json`, `config/skills-lock.json` | Scaffold template and skill provenance lock, moved out of the root on 2026-12-21 | Reference | Low: nothing reads them by path |

## Runtime entry points

| Service | Entry | Port |
|---|---|---|
| Website | `apps/sierra-estates-realty` (`pnpm dev`) | 3000 |
| FastAPI engine | `sierra_webhook.py` | 8000 |
| WhatsApp gateway | `apps/agents/whatsapp-multi-session/worker.js` | 2785 |
| Workflow runner | `workflows/runner.js` | 2786 |
| Admin bridge | `workflows/sierra-admin-bridge.mjs` | 2790 |

Source: `ecosystem.config.cjs`.

## Cleanup proposals (not done, need a decision)

Each item needs a build and path check before it happens.

1. **Windows launchers to `ops/windows/`.** About 15 `.bat`, `.ps1` and `.vbs` files sit at the root. Start-up tasks on the operator PC may call them by name, so move only with a compatibility check.
2. **Root Python files to `apps/api/`.** `sierra_webhook.py` and `sierra_master.py` would sit next to the FastAPI code. PM2 and docs would need new paths.
3. **Dated reports to `docs/archive/`.** Many `docs/*_REPORT*.md` files are point-in-time. Keep guides and runbooks at the top of `docs/`.
4. **Duplicate WhatsApp bots.** `apps/whatsapp-bot`, `apps/agents/whatsapp-bot` and `apps/agents/whatsapp-multi-session` overlap. Pick one gateway and retire the others.
5. **Near-empty folders.** `agents/`, `automations/`, `tests/` and `ops/` hold one file each. Fold into their real homes.
6. **`deploy/` legacy SPA.** The Worker serves the admin now. Archive or delete once nothing links to it.
7. **GitHub scheduled workflows vs the runner.** Both can run the same outreach. Keep one owner of scheduling.
8. **Env example.** `.env.example` is long. Split it per service so each part lists only what it needs.

## Related

- `README.md` for setup, run and deploy
- `ARCHITECTURE.md` for diagrams
