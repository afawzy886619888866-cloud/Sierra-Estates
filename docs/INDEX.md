# Sierra Estates — Documentation Index

<<<<<<< HEAD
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
=======
Live map of authoritative documentation across the repository and Google Drive. If two documents ever disagree, [`RULES.md`](../RULES.md) wins, followed by [`PROJECT.md`](../PROJECT.md).

## 1. Core Repository Documentation (4 Pillars)

| Pillar | Files | Purpose |
| --- | --- | --- |
| **System Identity & Live State** | [`PROJECT.md`](../PROJECT.md) · [`BRAIN.md`](../BRAIN.md) | Canonical system identities ("The system, in facts" — sole home for Worker, Supabase ref, Sheet ID, and retired hosts) + auto-generated live state map (`BRAIN.md`, rebuilt by `scripts/brain/build.mjs`, never edited by hand). |
| **Governance & Agent Rules** | [`AGENTS.md`](../AGENTS.md) · [`RULES.md`](../RULES.md) · [`OWNERS.md`](../OWNERS.md) | Non-negotiable failure-backed rules (`RULES.md`), PR lane & area workflow (`AGENTS.md`), active claim log (`OWNERS.md`), and owner roster reconciliation ([`.github/agents/OWNERS.md`](../.github/agents/OWNERS.md) / [`.github/agents/roster.yml`](../.github/agents/roster.yml)). |
| **Technical Operations** | [`docs/OPERATIONS.md`](OPERATIONS.md) · [`docs/MASTER-BOOK.md`](MASTER-BOOK.md) · [`docs/OWNER-TODO.md`](OWNER-TODO.md) | `King Master` sync (`03:20 UTC`), `admin.sierra-estates.net` (Zero Trust, 6 hubs, `/admin/brain`, `/admin/system-map`), local PM2 stack (`:2785`/`:2786`/`:2790`/`:8000` + heartbeat + `line-2`), and Leila/Hermes 4-question workflows. |
| **Archives & Retired Material** | [`docs/archive/`](archive/) · [`docs/archive/retired-agent-rules/`](archive/retired-agent-rules/README.md) | Historical records kept per the zero-deletion rule: retired MCD/Amphion workflows, legacy IDE rules (`.clinerules`, `.cursorrules`, `agent-separation.md`), and prior audit snapshots. |

### Supporting Reference Records
- Supabase project ref classification: [`docs/SUPABASE_PROJECT_REFS.md`](SUPABASE_PROJECT_REFS.md)
- GitHub Actions spending limit guide: [`docs/GITHUB_ACTIONS_SPENDING_LIMIT_GUIDE.md`](GITHUB_ACTIONS_SPENDING_LIMIT_GUIDE.md)
- Chronological change log: [`docs/CHANGE_LOG.md`](CHANGE_LOG.md)
- Error register, entry by entry with the rule and the check each one produced: [`docs/MISTAKES.md`](MISTAKES.md)
- Which rules are actually enforced, and which checks have been watched failing: [`docs/RULES-ENFORCEMENT.md`](RULES-ENFORCEMENT.md)
- Master sheet sync details: [`docs/master-sheet-sync.md`](master-sheet-sync.md)

---

## 2. Google Drive Business & Roadmap Documents (External)

Business strategy and executive roadmap documents live in the owner's Google Drive (with dated repo snapshots kept for reference):

1. **Sierra Estates Business Plan & Market Strategy** (Google Drive — owner's Drive root; repo snapshots in [`docs/COMPANY.md`](COMPANY.md) and [`docs/sierra-strategy.md`](sierra-strategy.md)).
2. **Sierra Estates Product & Operations Roadmap** (Google Drive — owner's Drive root; active technical action items tracked in [`docs/OWNER-TODO.md`](OWNER-TODO.md) and [`docs/MASTER-BOOK.md`](MASTER-BOOK.md)).

---

## 3. Data Repairs Ledger (Non-Code Records)

Facts a person needs months later that do not belong in code. One line per applied production data repair with date, table/file, verified count, and evidence.
>>>>>>> 6b0b76619699634f0da8862d4adba16b28779307

| Date | What | Table / file | Count | Evidence |
| --- | --- | --- | --- | --- |

<<<<<<< HEAD
*(Unapplied migrations remain "not yet counted" until applied via `.github/workflows/deploy-supabase.yml` and confirmed in `schema_migrations`.)*
=======
*Note: Pending repair migrations stay uncounted until applied on production; once applied, record the `RAISE NOTICE` row count in this table in the same commit.*
>>>>>>> 6b0b76619699634f0da8862d4adba16b28779307
