# Sierra Estates — Documentation Index

Single entry point to every authoritative document in the repository and the two external Google Drive business documents.

## 1. Core Repository Documentation (Source of Truth)

| Area | Document(s) | Purpose |
| :--- | :--- | :--- |
| **System Identity & Live State** | [`PROJECT.md`](../PROJECT.md) · [`BRAIN.md`](../BRAIN.md) | Canonical system facts (Worker, Supabase `tyubilswpgmyjiaiyogh`, `King Master`, OpenWA `:2785`) and generated live system state (`scripts/brain/build.mjs` — never edit `BRAIN.md` by hand). |
| **Rules & Agent Coordination** | [`RULES.md`](../RULES.md) · [`AGENTS.md`](../AGENTS.md) · [`OWNERS.md`](../OWNERS.md) | Non-negotiable engineering & operational rules (`R1`–`R49`, wins on any conflict), 4 PR lanes, 7 ownership areas, and active area claims. |
| **Technical Operations** | [`docs/OPERATIONS.md`](OPERATIONS.md) | `King Master` sync (`03:20 UTC`), `admin.sierra-estates.net` 6 hubs, 4 local PM2 daemons + `heartbeat.mjs` + `line-2` protection, and Leila & Hermes (`01133892192`) 4-question workflows. |
| **Retired Docs & Historical Archives** | [`docs/archive/`](archive/) · [`docs/archive/retired-agent-rules/`](archive/retired-agent-rules/README.md) | Archived legacy MCD/Amphion workflows, retired `.clinerules`/`.cursorrules`, old 4-agent model, and dated historical reports (zero deletions per `RULES.md`). |

## 2. Supporting Technical References

- **Owner Fleet & Domain Roster:** [`.github/agents/roster.yml`](../.github/agents/roster.yml) · [`.github/agents/OWNERS.md`](../.github/agents/OWNERS.md) · [`agents/fleet.json`](../agents/fleet.json) · [`agents/lanes.json`](../agents/lanes.json)
- **Supabase Project Ref Audit:** [`docs/SUPABASE_PROJECT_REFS.md`](SUPABASE_PROJECT_REFS.md)
- **Rules Enforcement Status:** [`docs/RULES-ENFORCEMENT.md`](RULES-ENFORCEMENT.md)
- **Owner Action Checklist & Spending Limits:** [`docs/OWNER-TODO.md`](OWNER-TODO.md) · [`docs/GITHUB_ACTIONS_SPENDING_LIMIT_GUIDE.md`](GITHUB_ACTIONS_SPENDING_LIMIT_GUIDE.md)
- **Repository Map & Master Book:** [`docs/REPO-MAP.md`](REPO-MAP.md) · [`docs/MASTER-BOOK.md`](MASTER-BOOK.md) · [`docs/CHANGE_LOG.md`](CHANGE_LOG.md)

## 3. External Business & Roadmap Docs (Google Drive)

Business strategy, commercial targets, and executive roadmap documents live in the owner's Google Drive (referenced here; never duplicated into code):

1. **Sierra Estates — Business Plan & Commercial Playbook** *(Google Drive · Owner Workspace)* — New Cairo & Fifth Settlement brokerage unit economics, commission structure, and owner-book targets (repo mirror summary: [`docs/COMPANY.md`](COMPANY.md)).
2. **Sierra Estates — Executive Product & Growth Roadmap** *(Google Drive · Owner Workspace)* — Quarterly milestones, Property Finder & WhatsApp channel expansion, and staffing roadmap (repo strategy summary: [`docs/sierra-strategy.md`](sierra-strategy.md)).

## 4. Non-Code Records & Data Repairs Ledger

Facts that a person needs months later and that no code file is the right home for. One line each, with date, table/file, count, and evidence.

| Date | What | Table / file | Count | Evidence |
|---|---|---|---|---|

*(Unapplied migrations remain "not yet counted" until applied via `.github/workflows/deploy-supabase.yml` and confirmed in `schema_migrations`.)*
