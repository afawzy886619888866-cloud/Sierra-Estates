# One configuration module

Every Sierra Estates identity — the master workbook, the tab it is read from, the
Supabase project — is written down once, in [`sierra.config.json`](./sierra.config.json).
Code asks a loader for it. No reader, workflow, script or Apps Script carries its
own copy of an id.

| Runtime | Loader | Ask it like this |
|---|---|---|
| ESM (`.mjs`) | `config/sierra-config.mjs` | `import { MASTER } from '../../config/sierra-config.mjs'` |
| CommonJS (`workflows/**`) | `config/sierra-config.cjs` | `const { MASTER } = require('../../config/sierra-config.cjs')` |
| Python | `scripts/data-pipelines/sierra_config.py` | `from sierra_config import master_sheet` |
| PowerShell | `scripts/gateway/sierra-config.ps1` | `. $PSScriptRoot\..\..\config\sierra-config.ps1` |

The `.mjs` face is a re-export of the `.cjs` implementation on purpose: two
implementations would be two places to change, which is the problem this module
removes.

## The defaults

| What | Default | Notes |
|---|---|---|
| Workbook | `1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY` — **King Master** | The only workbook code reads. |
| Master tab | `Master_Inventory`, gid `1734301610` | The source of truth. 34 columns (`A:AH`). The inventory sync reads `A:Y` (25); the public readers take `A:AH` (34). |
| Owner views | `Owners_Rent` (gid `397063109`), `Owners_Resale` (gid `508843675`) | Human-readable views. **No code reads them as a source.** |
| Owner-outreach lane | `Master_Inventory`, every row — unchanged from today | The `Advertiser Type = Direct Owner` filter is written down and **off by default**. `SIERRA_OWNER_LANE_FILTER=1` (or `"enabled": true` in the json) turns it on, and that drops **407 broker numbers** from the lane. Nobody has approved that, so it stays off. |
| Supabase | `https://tyubilswpgmyjiaiyogh.supabase.co` | Canonical project, per `.github/env-contract.json`. |

## Environment overrides

Every value can be overridden, so a deployment never needs a code change. The
first variable that is set wins; the order below is the order the loader checks.

**Workbook id** — `MASTER_SHEET_ID` → `UNITS_SHEET_ID` → `INVENTORY_SHEET_ID` →
`GOOGLE_SHEET_ID` → `TELEGRAM_MASTER_SHEET_ID` → the default above.

**Tab gid** — `MASTER_SHEET_GID` → `UNITS_SHEET_GID` → `OWNERS_SHEET_GID` →
`INVENTORY_SHEET_GID` → `GOOGLE_SHEET_GID` → the default above.

**Tab name** — `MASTER_INVENTORY_TAB` → `Master_Inventory`.

**Supabase URL** — `SUPABASE_URL` → `NEXT_PUBLIC_SUPABASE_URL` →
`SIERRA_SUPABASE_URL` → the default above. Writers that must fail closed when
nobody configured them call `supabase({ allowDefault: false })` and keep their
existing "UNCONFIGURED" exit; readers get the canonical project.

The five id names and five gid names existed before this module, scattered across
different readers in different orders. They are kept as aliases so no deployment
has to change a variable name — but the order is now one order, defined in
`sierra-config.cjs`, and a reader no longer implements its own chain.

## Retired identities are refused, not resolved

`sierra.config.json` lists the identities that must not come back:

- workbook `1sBOc09lZja4pUxhsjlMuIukCt-xMWB0VBqFfJljOa5c` — *Sierra Estates -
  Inventory*, June 2026;
- gids `[retired-sheet-gid]` (that workbook's `Owners-Rent` tab), `[retired-sheet-gid]` (its
  `Team Units` tab) and `[retired-sheet-gid]` (the archive workbook's `Master_Inventory`);
- Supabase project `[retired-supabase-ref]`.

If an environment variable still carries one, the loader stops with a message
naming the variable and the value to use instead. That is deliberate: on the
public gviz CSV path Google ignores an unknown gid and answers with the **first
tab**, so a stale gid does not fail — it reads the wrong rows and looks green.
Refusing is the only failure mode that cannot be mistaken for success.

The guard that will fail the build when a retired identity is written into code
again (`scripts/guards/r47-one-sheet-identity.mjs`) is **not in this change yet**.
Until it lands, the loader's refusal is the only enforcement.

## Changing the sheet

1. Edit `sierra.config.json`.
2. The parity harness (`scripts/data-audit/sheet-config-parity.mjs`, **not in
   this change yet**) will read the same rows through the old and the new
   identity and diff each reader's output. Until it lands, compare the readers
   by hand.
3. Nothing else. That is the point.
