<p align="center">
  <img src="./assets/brand/sierra-logo.png" alt="Sierra Estates, the best decisions, AI-driven" width="220">
</p>

<h1 align="center">Sierra Estates</h1>

<p align="center"><b>The best decisions, AI-driven.</b><br>
AI-run real estate brokerage and PropTech platform for New Cairo / East Cairo, Egypt.<br>
<a href="https://sierra-estates.net">sierra-estates.net</a></p>

<p align="center">
  <img alt="Status" src="https://img.shields.io/badge/progress-about%2042%25%20to%20full%20power-1f3a68?style=flat&labelColor=b87333">
  <img alt="Site" src="https://img.shields.io/badge/site-live-1f3a68?style=flat&labelColor=b87333">
</p>

> **Status (27 Nov 2026):** about 42% of the way to full automation. The website is live and the data engine is partly built. The main gap is clean inventory data (one unit-code scheme, one sync writer, prices, photos). See [Status and roadmap](#status-and-roadmap). Percentages are estimates, not measurements.

## Vision

Every listing is clean, priced and photographed. Every client request is matched to the right units automatically. Owners and brokers are contacted with approved messages. The team closes deals while the system handles the repetitive work.

## System at a glance

```mermaid
flowchart TD
    subgraph IN["1. Intake"]
        WA["WhatsApp groups and DMs"]
        TG["Telegram intake"]
        FORM["Website forms (add-listing, easy-listing)"]
        SHEET["Google Sheet"]
        PFL["Property Finder leads"]
    end
    subgraph BRAIN["2. Processing engines"]
        PARSE["Parser agent (Arabic NLP)"]
        CODE["Unit coder + dedupe + phone normalizer"]
        MATCH["Matcher + lead qualifier"]
        SCORE["Ad scorer + photo gate"]
    end
    subgraph TRUTH["3. Source of truth"]
        DB[("Supabase: Postgres, pgvector, storage")]
        MIRROR["Master sheet (mirror)"]
        DAEMONS["Local daemons: FastAPI, workflow runner, WhatsApp gateway, admin bridge"]
    end
    subgraph OUT["4. Output"]
        SITE["Client website (Cloudflare Worker)"]
        ADMIN["Admin console"]
        PFP["Property Finder publishing"]
        OUTREACH["WhatsApp outreach (approval first)"]
        SOCIAL["Social and ads"]
    end
    IN --> PARSE --> CODE --> DB
    DB <--> MIRROR
    DB --> MATCH --> OUTREACH
    DB --> SCORE --> PFP
    DB --> SITE
    DB --> ADMIN
    DAEMONS <--> DB
    SCORE --> SOCIAL
```

## Engines

| # | Engine | What it does | Where it lives | Est. progress |
|---|---|---|---|---|
| 1 | Inventory | Intake, dedupe, master data | `workflows/`, `supabase/`, master sheet | 55% |
| 2 | Client website | Public site and tools | `apps/sierra-estates-realty` | 70% |
| 3 | Lead and matching | Property Finder leads, client-to-unit matching | `packages/property-finder-api`, sheet tabs | 45% |
| 4 | Outreach | WhatsApp / Telegram messages, approval first | `apps/whatsapp-bot`, `packages/whatsapp-*` | 35% |
| 5 | AI agents | Parser, coder, matcher, qualifier, dispatcher | `packages/agents*`, `packages/ai-*` | 40% |
| 6 | Syndication and ads | Property Finder publishing, social | `scripts/`, `packages/property-finder-api` | 15% |
| 7 | Team and company pack | Roles, commission scheme | project docs | 60% |
| 8 | DevOps and quality | CI, builds, deploys | `.github/`, `scripts/` | 40% |
| 9 | Data hygiene and ops | Mail, files, backups | outside repo | 20% |

Overall: about 42% (simple average).

## Repository map

```
apps/
  sierra-estates-realty/   Next.js client site (Cloudflare Worker "sierra-estates")
  api/  agents/  automations/  whatsapp-bot/
packages/                  Shared libraries (agents, db, arabic-nlp, property-finder-api, shared, ui, whatsapp-*)
workflows/                 Numbered automation jobs (runner, intake, sync, outreach)
supabase/                  Schema, migrations, RLS tests
scripts/                   Operations and checks
docs/                      Architecture, deployment, data and reports
```

Top-level folders such as `.agents`, `.amazonq`, `.claude` and `.codex` are tool configuration for AI assistants, not product code.

## Rules the system must keep

1. **Owner privacy:** owner and broker phone numbers never appear in public views or API responses. Public inquiries go to the agency helpline.
2. **Supabase is the source of truth.** Google Sheets are mirrors.
3. **One identity per unit:** one canonical code per unit, other codes kept as aliases. (Open decision: see roadmap.)
4. **Phones** go through `normalizeEgyptianPhone()` (`01xxxxxxxxx`).
5. **Rent ceiling and AVM guard:** rent is capped at 400,000 EGP/month. Estimates come from compound benchmarks and are never invented.
6. **No silent failures:** side effects return explicit success or error.
7. **Nothing is sent, published or deleted without owner approval.**

## Status and roadmap

**Done:** live website; master sheet consolidated; Property Finder leads read-only export (13,422 leads, 8,960 clients); client-to-unit matching for Oct-Nov 2026; company pack v4 drafted; homepage redesign and ROI/pricing tools in review (PR #114).

**Next, in order:**
1. Ship PR #114 (needs CI minutes restored or a build on a machine with 4 GB+ free RAM).
2. **Stage A, clean data:** pick one unit-code scheme, keep one sync writer, fix missing prices (about 3,971 units) and photos (about 173 of 15,780 available units), dry-run before any write.
3. Fix the Property Finder flag so a unit is marked published only after PF confirms.
4. Approve outreach text, then send in small batches.
5. Matching with broker confirmation, then client follow-up.
6. Ad scoring, social posting, dashboards.

Counts above come from reports dated 27 Nov 2026 and drift; re-check before quoting them.

## Quickstart

```bash
npx pm2 status                                   # local daemons
pnpm vitest run                                  # root tests
pnpm --filter sierra-estates-client-page type-check
pnpm --filter sierra-estates-client-page build:low-memory   # needs about 3.3 GB RAM
```

Daemons (PM2, see `ecosystem.config.cjs`): FastAPI `:8000`, WhatsApp gateway `:2785`, workflow runner `:2786`, admin bridge `:2790`.

## Documentation

<<<<<<< HEAD
- [Architecture blueprint](./ARCHITECTURE.md)
- [Roadmap to 100%](./docs/ROADMAP-TO-100.md)
- [Owner to-do list](./docs/OWNER-TODO.md)
- [Repository map and cleanup proposals](./docs/REPO-MAP.md)
- [Brand assets](./assets/brand/README.md)
- [Deployment manual](./DEPLOYMENT.md)
- [Cloudflare setup](./docs/deployment/cloudflare-setup.md)
- [Code maps](./docs/CODEMAPS/architecture.md)
=======
- **[Project Status, Workflow Audit & Gap Analysis (`PROJECT_STATUS_AND_GAPS.md`)](./PROJECT_STATUS_AND_GAPS.md):** Live operational status across all server workflows, Nov 20 five-gap repairs (`14-sheets-supabase-sync`, `21-usb-phone-harvester`, `02-owner-search`, `04-email-sender`, `03-owner-contact`), and remaining external credential items.
- **[Cloudflare Migration Announcement (`docs/CLOUDFLARE_MIGRATION_ANNOUNCEMENT.md`)](./docs/CLOUDFLARE_MIGRATION_ANNOUNCEMENT.md):** Unified Cloudflare Worker (`sierra-estates`) production cutover.
- **[Architecture Blueprint (`ARCHITECTURE.md`)](./ARCHITECTURE.md):** In-depth system design, data models, package boundaries, and sequence diagrams.
- **[Cloudflare Setup & DNS Guide (`docs/deployment/cloudflare-setup.md`)](./docs/deployment/cloudflare-setup.md):** Step-by-step custom domain and Cloudflare Email Routing configuration.
- **[Deployment Manual (`DEPLOYMENT.md`)](./DEPLOYMENT.md):** Release procedures, environment hygiene, and operational runbooks.
>>>>>>> origin/backup/vercel-removal-wip-20261128
