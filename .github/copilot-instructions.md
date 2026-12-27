# Sierra Estates — instructions for an AI agent

Read these two files before your first edit, in this order:

1. `PROJECT.md` — "The system, in facts" holds every identity this repository has.
2. `RULES.md` — the rules, each with the failure that earned it and the check that
   holds it. Where anything disagrees with RULES.md, RULES.md wins.

Then `AGENTS.md` for the lanes and the working agreement, and `BRAIN.md` for what is
live and what is broken right now. `BRAIN.md` is generated — never edit it.

## The system, in facts (a copy, so this file stands alone)

- Site `https://sierra-estates.net`; console `https://admin.sierra-estates.net`.
- One Cloudflare Worker, `sierra-estates`. No second host. Vercel, Firebase and AWS
  EC2 are retired and must not come back.
- One live Supabase project: `tyubilswpgmyjiaiyogh`. One dead one:
  `gaxfqcietzoonlmatiot` — never read from it or write to it.
- One master sheet: `1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY` ("King Master"),
  tab `Master_Inventory`, gid `1734301610`, 27 columns `A:AA`.
- One sheet writer: `scripts/inventory/sync-master-sheet.mjs`, dispatched by
  `.github/workflows/inventory-sync.yml`.
- Schema: `supabase/migrations/`, applied only by `.github/workflows/deploy-supabase.yml`.
- WhatsApp: the OpenWA station on the owner's PC, port 2785, through a Cloudflare tunnel.

`PROJECT.md` is the home of those facts. This copy exists because a tool that reads
only this file must still know them; if the two ever disagree, `PROJECT.md` is right
and this file is the one to fix.

## What must never be done

- Never write to `gaxfqcietzoonlmatiot`, and never add a second host, Worker, database,
  master sheet or tab.
- Never write DDL outside `supabase/migrations/`, and never apply it by any route other
  than `deploy-supabase.yml`.
- Never put a project ref, sheet id, token or key in code, a document or a message.
- Never force-push, never rewrite `main`. A clean pull request with green checks merges
  itself (`auto-merge.yml`); a manual merge to `main` outside a pull request is forbidden.
- Never delete on production — archive, label or retire.
- Never invent a number. Write "غير متاح" and stop.

The Savyre stage workflow this file used to describe is retired: there is no
`.savyre/` directory and no `SAVYRE_INSTRUCTIONS.md` in this repository.
