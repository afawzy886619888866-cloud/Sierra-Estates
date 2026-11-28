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

## 2. MCD Protocol Lifecycle Commands (`.agents/skills/`)

These nine command skills govern deterministic phase transitions in accordance with `AGENTS.md` and `.clinerules`:

- **`evaluate`**: Run MCD EVALUATE command to research, audit architecture, and present milestone findings.
- **`contract`**: Run MCD CONTRACT command to author milestone-bound contract cards with acceptance criteria via the Command Deck API.
- **`execute`**: Run MCD EXECUTE command to implement approved milestone contract cards and verify test and type-check gates.
- **`closeout`**: Run MCD CLOSEOUT command to verify compliance and record outcomes; commit only when explicitly in scope.
- **`help`**: Provide MCD and AmphionAgent workflow help using `.amphion/control-plane/mcd/HELP.md`.
- **`remember`**: Capture compact operational memory checkpoints via the Command Deck API.
- **`docs`**: Derive and synchronize Project Strategy (Charter and High-Level PRD).
- **`bug`**: Create and link prioritized bug cards on the explicitly selected Command Deck milestone.
- **`ingest-listings`**: Automated listing ingestion pipeline workflow.

---

## 3. Archived Skills (`.agents/skills-archive/`)

The following 74 skills are present in the archive and are not active under `.agents/skills/`:

`ai-debt-detector`, `api-and-interface-design`, `async-python-patterns`, `auth-implementation-patterns`, `browser-testing-with-devtools`, `brutalist-skill`, `code-review-and-quality`, `code-simplification`, `comps-analysis`, `concierge-lead-agent`, `constraint-driven-development`, `dcf-model`, `debugging-and-error-recovery`, `deprecation-and-migration`, `documentation-and-adrs`, `doubt-driven-development`, `e2e-testing-patterns`, `error-handling-patterns`, `excel-archive-processor`, `excel-author`, `floorplan`, `frontend-ui-engineering`, `git-workflow-and-versioning`, `gpt-tasteskill`, `hybrid-search-implementation`, `idea-refine`, `image-to-code-skill`, `incremental-implementation`, `interview-me`, `inventory-csv-merger`, `minimalist-skill`, `nextjs-app-router-patterns`, `nextjs-supabase-auth`, `nodejs-backend-patterns`, `notebookllm-agent`, `observability-and-instrumentation`, `openai-agents`, `output-skill`, `owner-outreach-simulation`, `performance-optimization`, `planning-and-task-breakdown`, `postgresql-table-design`, `pptx-author`, `prompt-engineering-mastery`, `prompt-engineering-patterns`, `python-resilience`, `react-state-management`, `real-estate-excel-processor`, `real-estate-valuation-analyzer`, `redesign-skill`, `SE-Vercel-deploy-main`, `security-and-hardening`, `session-guard`, `shipping-and-launch`, `sierra-closer-agent`, `sierra-listing-pipeline-agent`, `sierra-map-agent`, `silent-failure-hunter`, `soft-skill`, `source-driven-development`, `spec-driven-development`, `sql-optimization-patterns`, `stitch-design-taste`, `stride-analysis-patterns`, `taste-skill`, `test-driven-development`, `threat-mitigation-mapping`, `typescript-advanced-types`, `using-agent-skills`, `vector-index-tuning`, `vercel-react-view-transitions`, `vertex-omni-agent`, `visual-edit-precision`, `whatsapp-inventory-harvester`.

The directly referenced `ci-cd-and-automation` skill was restored to active and aligned with the repository's Cloudflare hosting policy; no other archived skill folders were deleted.
