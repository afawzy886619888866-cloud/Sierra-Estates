# Sierra Estates — Project Hub & Canonical Map

> Consolidated index of active architecture, packages, docs, and accounts after the `2026-11-21` repository cleanup. Full pre-cleanup snapshot is permanently preserved at git tag `archive/pre-consolidation-2026-11-21`.

---

## 1. Production Stack (`$0` Free-Tier First Architecture)

| Layer | Authoritative Service | Policy / Constraint |
|---|---|---|
| **Web & API Host** | Unified Cloudflare Worker **`sierra-estates`** (`@opennextjs/cloudflare`) | Account `22804b3ba513993444a33357d7bca953`, Zone `sierra-estates.net`. Serves `sierra-estates.net`, `www.sierra-estates.net`, and `admin.sierra-estates.net`. Free tier first — never auto-enable billing; Vercel & Firebase permanently retired. |
| **Database, Vector & Storage** | Supabase Postgres (`https://tyubilswpgmyjiaiyogh.supabase.co`) | Sole source of record (`listings`, `leads`, `profiles`, `client_requests`, `agent_llm_providers`, `broker_memory_entries`, `broker_memory_digests`, `pgvector`). |
| **AI & Free LLM Router** | `agent_llm_providers` (`/api/admin/llm-router`) + Gemini / Free APIs | Store env var **names** only in DB rows (`GEMINI_API_KEY`, etc.), never raw keys. |
| **Broker Soul & OpenClaw Gateway** | `/api/agents/openclaw/v1/chat/completions` (`model: "soul-auto"`) | Bearer `SBR_SECRET_KEY`. Injects consolidated Super Broker Memory (`broker_memory_entries` + `broker_memory_digests`). |
| **WhatsApp Multi-Session & Workflows** | Local PM2 / Windows daemons + `workflows/` (`:2785` gateway, `:2786` runner, `:2790` local bridge) | Session `.vault`/`.bak` protection; strict phone privacy lock (public/group replies never expose owner/broker phones; helpline `<agency-whatsapp>`). |

---

## 2. Active Monorepo Topology

### Applications (`apps/`)
- **`apps/sierra-estates-realty`** — Authoritative Next.js 16 App Router platform (Client Portal, 4K GIS Map, `/easy-listing`, `/career`, Admin Intelligence OS, OpenClaw/Soul & RAG APIs).
- **`apps/automations`** — Automation worker (`@sierra-estates/automations`).
- **`apps/agents` & `apps/whatsapp-bot`** — Multi-session WhatsApp gateway (`:2785`) and router workers.
- **`apps/api`** — Python/FastAPI analytics helper service.

> Retired apps (`apps/easy-listing`, `client/`, `server/`, `shared/`) were consolidated into `apps/sierra-estates-realty` and removed from `main` (preserved under `archive/pre-consolidation-2026-11-21`). `deploy/` remains outside pnpm solely as legacy static HTML contract coverage for root Vitest tests.

### Core Packages (`packages/`)
- **Core Runtime:** `@sierra-estates/db`, `@sierra-estates/agents`, `@sierra-estates/agents-core`, `@sierra-estates/memory-engine`, `@sierra-estates/gravity-memory`, `open-memory/packages/openmemory-py` (Python backend used by `gravity-memory`), `@sierra-estates/obsidian`, `@sierra-estates/ui`, `@sierra-estates/shared`.
- **Integrations & NLP:** `@sierra-estates/arabic-nlp`, `@sierra-estates/property-finder-api`, `@sierra-estates/exchange`, `@sierra-estates/whatsapp-shared`, `@sierra-estates/whatsapp-station`, `@sierra-estates/deepseek-harness`, `@sierra-estates/ai-orchestrator`.

### Operational Layers
- **`supabase/migrations/`** (mirrored in `apps/sierra-estates-realty/supabase/migrations/`): Canonical SQL schema & RLS policies.
- **`workflows/`**: 26 numbered folders of ingestion, DQE sync, outreach and guardian workers, plus `runner.js`.
- **`.agents/skills/`**: Canonical skill registry including [`sierra-delivery-manager`](../.agents/skills/sierra-delivery-manager/SKILL.md).

---

## 3. Portal & Bot Access Model

| Principal | Email | Role / Scope | Capabilities |
|---|---|---|---|
| **Owner & CEO** | `<owner-email>` | `superadmin` | Full Admin OS governance, approvals, LLM Router, Super Broker Memory, Settings, Pricing & Deletions. |
| **Scoped Inventory Agent** | `<gmail-address>` | `agent` (`scopeMode: "inventory_agent"`) | Restricted strictly to Inventory Command, Inventory OS (availability/status transitions only), Easy Listing, Listings (`GET`/`POST`, status/availability `PATCH` only), and Owner CRM (`owner_feedback`). Blocked from deletes, price edits, LLM Router, Settings, and CEO endpoints. |
| **Bots & AI Agents** | `<gmail-address>` | Programmatic `POST /api/auth` (`action: "bot_signin"`, header `x-sbr-secret-key`) | Receives signed `sierra_sess` Bearer token scoped exclusively to `inventory_agent` (`403` on non-inventory emails). |

---

## 4. Authoritative Docs Navigation

- [README.md](../README.md) — Monorepo overview & quickstart
- [AGENTS.md](../AGENTS.md) — Agent guide: ground-truth rules, how to work, and done-checks
- [ARCHITECTURE.md](architecture/ARCHITECTURE.md) — Runtime topology & boundaries
- [DEPLOYMENT.md](DEPLOYMENT.md) — Cloudflare Workers, Supabase & CI/CD gates
- [SECURITY.md](../.github/SECURITY.md) — Privacy lock, secret handling & auth guardrails
- [docs/MANAGER_AGENT_BRIEF.md](./MANAGER_AGENT_BRIEF.md) — Onboarding packet & copy-paste prompt for the Chief Delivery & Zero-Cost RAG Manager Agent
- [docs/IDEAS_AND_ROADMAP.md](./IDEAS_AND_ROADMAP.md) — Consolidated milestones, backlog, growth ideas & design specs
- [.agents/skills/sierra-delivery-manager/SKILL.md](../.agents/skills/sierra-delivery-manager/SKILL.md) — Operational playbook for task delegation & self-improving RAG
