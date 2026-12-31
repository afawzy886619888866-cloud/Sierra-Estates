# Sierra Estates — Documentation Index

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

| Date | What | Table / file | Count | Evidence |
| --- | --- | --- | --- | --- |

*Note: Pending repair migrations stay uncounted until applied on production; once applied, record the `RAISE NOTICE` row count in this table in the same commit.*
