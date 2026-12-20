# Sierra Estates · Antigravity Skills & Plugins Registry

This registry provides the canonical catalog of all active AI agent skills, plugins, and MCP servers configured across the Sierra Estates development environment, mapped directly to the **4-Engine Autonomous Machine**.

---

## 1. Unified 4-Engine Skills Topology (`.agents/skills/`)

These 19 core skills are version-controlled under `.agents/skills/` and grouped by their primary project responsibility. The nine MCD command skills are listed separately below.

### 🧠 Engine 1 · Memory Engine (Learning, Intent & Context)

*Tracks multi-turn buyer/owner episodes, learns shifting customer preferences, and maintains persistent CRM state.*

- **`ecc-memory-engine`**: Episodic Context Cache (ECC) & Entity Graph Memory Engine tracking multi-turn buyer/owner episodes, historical price drops, and entity relations.
- **`context-engineering`**: Session context budgeting, structured handoffs, and prevention of long-session drift.
- **`database-design`**: PostgreSQL schema design, indexing strategies, relationships, and serverless database optimization.
- **`supabase`**: Official Supabase agent skill for Database, Auth, Edge Functions, Realtime, Storage, Vectors, and CLI/MCP.
- **`supabase-postgres-best-practices`**: Official Postgres best practices maintained by Supabase (indexing, RLS security, EXPLAIN analysis, and pgvector).

### 🗺️ Engine 2 · RAG & GIS Map Engine (Inventory & Media Discovery)

*Matches buyer criteria against 20,281 listings across New Cairo compounds, spatial GIS coordinates, and verified media.*

- **`arabic-egyptian-proptech-parser`**: Parses and normalizes Egyptian Arabic/Franco-Arabic listings, compound names, phones, and sale/rent terms.
- **`rag-implementation`**: Retrieval-Augmented Generation architectures with vector stores and semantic search.

### ⚖️ Engine 3 · Evaluation & Reasoning Harness (Valuation, Arabic NLU & Quality Gates)

*Evaluates market prices with Cairo AVM, ensures mathematical accuracy, and validates code/data safety.*

- **`karpathy-guidelines`**: Andrej Karpathy operational guidelines — disciplined analysis, surgical edits, and goal-driven verification.
- **`security-reviewer`**: Security vulnerability detection and remediation specialist for Sierra Estates.
- **`code-reviewer`**: Modern AI-powered code reviewer ensuring idiomatic TypeScript, security boundaries, and regression safety.
- **`clean-code`**: Clean code principles: SOLID, DRY, naming conventions, and refactoring patterns.

### ⚙️ Engine 4 · Workflows, Closer & Experience Engine (Speed, Action & UI/UX)

*Maintains delivery workflows, production performance, and polished client UX.*

- **`sierra-delivery-manager`**: Coordinates scoped delivery work, agent delegation, and the zero-cost RAG improvement loop.
- **`openclaw-architect`**: Autonomous task execution and architectural agent for codebase analysis and background worker tasks.
- **`ci-cd-and-automation`**: CI quality gates, deployment automation, and release reliability aligned with the repository's Cloudflare hosting policy.
- **`github-daily-radar`**: Maintains the free-tier GitHub discovery and improvement workflow.
- **`cloudflare-worker-perf`**: Keeps Next.js/OpenNext routes and bundles within Cloudflare Workers Free runtime limits.
- **`ui-ux-pro-max`**: Multi-domain design intelligence (79 styles, 192 product palettes, 74 font pairings, 119 UX guidelines, and interactive micro-interactions).
- **`impeccable`**: Elite frontend UI/UX refinement, micro-interactions, layout polish, accessible contrast, and visual hierarchy.
- **`tailwind-patterns`**: Tailwind CSS principles, container queries, modern patterns, and design token architecture.

---

## 2. MCD Protocol Lifecycle Commands (retired 2026-11)

MCD was retired in 2026-11. The six command skills (`bug`, `docs`, `evaluate`, `execute`, `help`, `remember`) are archived under `docs/archive/mcd/skills/`, and the phase workflows and slash commands under `docs/archive/mcd/workflows/` and `docs/archive/mcd/commands/`. The `contract` and `closeout` rows previously listed here had no skill folders and were removed with the retirement.

- **`ingest-listings`**: Automated listing ingestion pipeline workflow (operational skill, not an MCD command; still active).

---

## 3. Archived Skills (`.agents/skills-archive/`)

The following 74 skills are present in the archive and are not active under `.agents/skills/`:

`ai-debt-detector`, `api-and-interface-design`, `async-python-patterns`, `auth-implementation-patterns`, `browser-testing-with-devtools`, `brutalist-skill`, `code-review-and-quality`, `code-simplification`, `comps-analysis`, `concierge-lead-agent`, `constraint-driven-development`, `dcf-model`, `debugging-and-error-recovery`, `deprecation-and-migration`, `documentation-and-adrs`, `doubt-driven-development`, `e2e-testing-patterns`, `error-handling-patterns`, `excel-archive-processor`, `excel-author`, `floorplan`, `frontend-ui-engineering`, `git-workflow-and-versioning`, `gpt-tasteskill`, `hybrid-search-implementation`, `idea-refine`, `image-to-code-skill`, `incremental-implementation`, `interview-me`, `inventory-csv-merger`, `minimalist-skill`, `nextjs-app-router-patterns`, `nextjs-supabase-auth`, `nodejs-backend-patterns`, `notebookllm-agent`, `observability-and-instrumentation`, `openai-agents`, `output-skill`, `owner-outreach-simulation`, `performance-optimization`, `planning-and-task-breakdown`, `postgresql-table-design`, `pptx-author`, `prompt-engineering-mastery`, `prompt-engineering-patterns`, `python-resilience`, `react-state-management`, `real-estate-excel-processor`, `real-estate-valuation-analyzer`, `redesign-skill`, `SE-Vercel-deploy-main`, `security-and-hardening`, `session-guard`, `shipping-and-launch`, `sierra-closer-agent`, `sierra-listing-pipeline-agent`, `sierra-map-agent`, `silent-failure-hunter`, `soft-skill`, `source-driven-development`, `spec-driven-development`, `sql-optimization-patterns`, `stitch-design-taste`, `stride-analysis-patterns`, `taste-skill`, `test-driven-development`, `threat-mitigation-mapping`, `typescript-advanced-types`, `using-agent-skills`, `vector-index-tuning`, `vercel-react-view-transitions`, `vertex-omni-agent`, `visual-edit-precision`, `whatsapp-inventory-harvester`.

The directly referenced `ci-cd-and-automation` skill was restored to active and aligned with the repository's Cloudflare hosting policy; no other archived skill folders were deleted.

---

## 4. Operational Agent & Bot Skill Distribution (2026-12-20)

Every agent, guardian, and worker in Sierra Estates is mapped to its primary runtime and the exact active skills governing its domain (zero unused bloat):

| Agent / Bot | Runtime / Entrypoint | Assigned Active Skills | Job & Operational Control |
| :--- | :--- | :--- | :--- |
| **`PropertyParserAgent` & `UnitCoderAgent`** | In-process ([`agents/index.ts`](../agents/index.ts)) | `arabic-egyptian-proptech-parser`, `ingest-listings`, `real-estate-excel-processor`, `schema-mapping` | Parses Arabic/Franco listings, normalizes `+20` phones, assigns deterministic `SE-*` unit codes |
| **`Scribe` (S1–S2 + Guardian)** | Worker ([`lib/agents/scribe.ts`](../apps/sierra-estates-realty/lib/agents/scribe.ts)) & Docker (`15-scribe-guardian`) | `arabic-egyptian-proptech-parser`, `real-estate-valuation-analyzer`, `database-design`, `supabase-postgres-best-practices` | Raw intake, normalization, photo/gem audits, AVM valuation checks |
| **`Curator` (S3–S5 + Guardian)** | Worker ([`lib/agents/curator.ts`](../apps/sierra-estates-realty/lib/agents/curator.ts)) & Docker (`16-curator-guardian`) | `impeccable`, `frontend-design`, `ui-ux-pro-max`, `vertex-omni-agent`, `notebookllm-agent` | Luxury AR/EN branding, multimodal copy, compound benchmarks, sanitization |
| **`Matchmaker` / `InventoryMatcherAgent` (S6–S8)** | Worker ([`lib/agents/matchmaker.ts`](../apps/sierra-estates-realty/lib/agents/matchmaker.ts)) & [`agents/index.ts`](../agents/index.ts) | `rag-implementation`, `sierra-rag-memory-engine`, `ecc-memory-engine`, `sierra-map-agent`, `real-estate-valuation-analyzer` | Buyer profiling, pgvector + GIS compound matching, options proposals |
| **`Closer` / `LeadQualifierAgent` (S9–S10 + Guardian)** | Worker ([`lib/agents/closer.ts`](../apps/sierra-estates-realty/lib/agents/closer.ts)) & Docker (`18-antigravity-closer-guardian`) | `sierra-closer-agent`, `human-executive-proxy`, `ecc-memory-engine`, `owner-outreach-simulation` | Lead qualification, Egyptian Arabic closing, viewing scheduling, feedback loop |
| **`WhatsAppDispatcherAgent` / `OpenWA` / `paced-outreach`** | PM2 (`:2785`) & Docker (`10-whatsapp-dispatch`, `13-paced-outreach`, `09-owner-outreach`) | `owner-outreach-simulation`, `whatsapp-inventory-harvester`, `arabic-egyptian-proptech-parser`, `human-executive-proxy` | Multi-line WhatsApp harvesting, privacy-safe replies, paced owner outreach (12:00–20:00 Cairo) |
| **`Telegram Intake` (`@ariasierrablubot`)** | Docker (`12-telegram-intake`) | `ingest-listings`, `arabic-egyptian-proptech-parser`, `whatsapp-sheets-sync` | Agent group intake, PII sanitization, unit coding, Master Sheet mirroring |
| **`Atlas Sync` & `Ops Watchdog` & `Runner`** | Docker (`:2786`, `17-atlas-sync-guardian`, `19-ops-watchdog`) | `ci-cd-and-automation`, `cloudflare-worker-perf`, `workers-best-practices`, `automation-audit-ops`, `supabase` | Cron orchestration, sheet/DB sync, gateway monitoring, Cloudflare Workers health |
| **`Hunter` & `Inventory RAG` & `Harness Memory`** | Python (`engines/hunter`, `engines/inventory_rag`, `engines/harness_memory`) | `rag-implementation`, `sierra-harness-orchestrator`, `sierra-rag-memory-engine`, `agent-eval` | Portal harvesting (Aqarmap/Bayut/Dubizzle/FB), retrieval evaluation, gap detection |
| **`CareerEvaluatorAgent`** | In-process ([`agents/index.ts`](../agents/index.ts)) | `gsheets`, `api-design`, `database-design` | `/career` applicant scoring & sheet mirroring |
| **`Delivery Manager` / `OpenClaw`** | Coordinator / Local Bridge | `sierra-delivery-manager`, `openclaw-architect`, `windows-pc-manager-operator`, `github-daily-radar`, `context-engineering` | Cross-agent coordination, Windows/WSL2 ops, daily `$0` OSS radar, memory handoffs |
| **`Quality & Security Gate`** | CI / PR Reviews | `karpathy-guidelines`, `clean-code`, `code-reviewer`, `security-reviewer`, `test-driven-development`, `verification-before-completion`, `webapp-testing` | Surgical diffs, RLS/secret audits, E2E/regression gates |

---

## 5. Global IDE Hygiene (2026-12-20)

- Archived **83 unused/retired/duplicate global skills** (Azure cloud suite, Caveman suite, retired Amphion MCD commands, unused niche Cloudflare duplicates already shipped by the Cloudflare plugin, and misc unused skills) reversibly to `C:\Users\Sierr\.agents\skills-archive-2026-12-20` (142 active global skills remaining).
- Pruned **5 retired/duplicate MCP server entries** (`firebase-mcp-server`, `genkit-mcp-server`, `vercel`, `amphion-command-deck`, `StitchMCP`) from `C:\Users\Sierr\.gemini\antigravity\mcp_config.json` (backup saved as `mcp_config.json.bak-2026-12-20`).
- Active MCP servers retained: `supabase` (`tyubilswpgmyjiaiyogh`), `chrome-devtools-mcp`, `stitch`, `sierra-estates`, `ruflo`, `openclaw`.

