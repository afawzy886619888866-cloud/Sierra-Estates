"""Sierra Estates engines — owner hunting, inventory RAG, harness memory.

Python engine packages (run on the app host / worker machines):

  engines/hunter/         24/7 owner hunter: portal scrapers (Dubizzle, Bayut,
                          Aqarmap), Facebook-groups scanner, WhatsApp DM
                          scanner, 2-stage broker filter, stealth browser,
                          availability re-checker.
  engines/inventory_rag/  Hybrid inventory RAG: dedup guard, Sheets/Airtable
                          sync pipeline, intent parser, query API, 3-tier
                          client memory.
  engines/harness_memory/ Batch evaluation + supply/demand gap detection,
                          persisted as harness learnings.
  engines/clients/        Client-facing message copy (owner-approved).

Conventions:
  * READ-ONLY by default — every collector runs as a dry run unless
    ``--apply`` (or SIERRA_APPLY=1) is passed; writes only through audited
    paths (Supabase REST with the service key inside server envs, or the
    auth-guarded admin routes).
  * No secret value is ever logged or printed — use
    ``engines.common.logging_utils`` / ``Settings.mask``.
  * Arabic text is normalized through ``engines.common.arabic`` so Python
    and TypeScript pipelines produce identical fingerprints.
"""
