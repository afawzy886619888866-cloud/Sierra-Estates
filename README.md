# Sierra Estates

Sierra Estates is a real-estate platform for New Cairo and the Fifth Settlement in Egypt. It does three jobs at once:

- It runs a public website where people browse resale and rental units, compare prices, look at compounds on a map, and send a request for what they want.
- It runs an internal console where the team keeps the inventory, works the leads, follows up with owners and brokers, and tracks deals and commissions.
- It runs automations that collect listings from owners and brokers over WhatsApp and Telegram, clean them up, and publish them to the website and to Property Finder.

Live site: <https://sierra-estates.net>

Most of the data lives in Supabase (Postgres). Google Sheets and Property Finder are mirrors of it, not the other way round.

## What a visitor sees

| Page | What it does |
|---|---|
| `/` | Home page: what the platform covers, a live listing count, the price and yield lab |
| `/properties` | The listings, with photos, prices and recorded details |
| `/property/<id>` | One unit in full |
| `/compounds` | Compounds and their master plans |
| `/master-map` | Map view of compounds and listings |
| `/request` | The request form: a buyer or tenant says what they are looking for |
| `/easy-listing` | The form an owner or broker uses to add a unit |
| `/roi`, `/price-index` | Investment and price-per-metre tools |
| `/careers` | Jobs, with an application form |

Arabic pages live under `/ar/...`.

The website only ever reads public, redacted data. Owner and broker phone numbers are never sent to a browser; a visitor who asks about a unit is routed to the agency's own contact.

## What the team sees

Everything under `/admin`, behind a sign-in. A plain sign-in lands on the morning screen (`/admin/today`): the clients assigned to that employee and the units that match each one.

The console covers inventory, leads, the deal pipeline, tasks, WhatsApp outreach, Property Finder leads, reports, staff and settings. Each page is documented in the app itself: open **System map** (`/admin/system-map`) to see, page by page, what you edit there and where that edit lands in the database. That page is written from the code, not from a plan, and it marks the pages that are read-only or have nothing writing to them.

## What runs on its own

The automations are numbered workflows in `workflows/` and are started by `workflows/runner.js`:

- intake from WhatsApp groups, Telegram and the website form
- parsing and classifying Arabic listing messages, then normalising phones and minting unit codes
- photo harvesting, freshness checks, and the daily digest
- owner outreach, broker sync, and the Property Finder ad push

They run on an operator machine or a Docker host, not on the website's edge. They talk to owners, so they are started deliberately, never by accident.

## How the pieces fit

```mermaid
flowchart TD
    Visitor["Visitors"] --> Worker["Website and admin<br/>apps/sierra-estates-realty"]
    Staff["Staff"] --> Worker
    Worker --> DB[("Supabase<br/>Postgres, auth, storage")]
    Runner["Workflow runner<br/>workflows/"] --> DB
    Runner --> WA["WhatsApp gateway"]
    Runner --> API["FastAPI services<br/>apps/api"]
    Owners["Owners and brokers"] <--> WA
    Runner <--> Sheets["Google Sheets mirror"]
    API --> PF["Property Finder"]
```

The website is a single Next.js app deployed as one Cloudflare Worker. It serves both the public site and the admin console. Everything that sends a message to an owner runs on the operator host and records what it did in Supabase.

## What is in this folder

| Path | What it is |
|---|---|
| `apps/sierra-estates-realty` | The website and the admin console. The only app deployed to the edge. |
| `apps/api` | Python services: ad scoring, Property Finder sync, memory |
| `apps/agents` | Bots: WhatsApp multi-session gateway, scraper, Telegram bot |
| `packages/` | Shared libraries: database access, UI, memory, inventory pipeline, Property Finder client |
| `workflows/` | The numbered automations, the runner, and the admin bridge |
| `supabase/` | Database migrations and row-level-security tests |
| `scripts/` | Operator and maintenance scripts |
| `infra/` | Docker, Cloudflare, AWS, Kubernetes and n8n definitions |
| `docs/` | Architecture notes, runbooks and dated reports |
| `deploy/` | The old static site. Kept for reference, not the production path. |
| `services/openwa/` | WhatsApp gateway service files |

`docs/REPO-MAP.md` has the folder-by-folder detail.

## Running it on your machine

You need Node.js 24 (see `.nvmrc`), pnpm 9.15.4, and Python 3.10 or newer if you want the Python services.

```bash
pnpm install
cp .env.example .env      # fill in the values you have; the file is git-ignored
pnpm dev                  # website on http://localhost:3000
```

The site starts without a database connection. Pages that need live data say so, or stay empty, instead of inventing numbers; the catalog fills in once `NEXT_PUBLIC_SUPABASE_URL` and the key are set and the inventory snapshot has been generated.

To run the rest of the system, each in its own terminal:

```bash
pip install -r requirements.txt
python sierra_webhook.py                # FastAPI services, port 8000
node workflows/runner.js                # workflow runner, port 2786
pnpm openwa:8lines                      # WhatsApp gateway, port 2785
npx pm2 start ecosystem.config.cjs      # all four daemons under PM2
npx pm2 status
```

Do not point the runner or the gateway at real owner data unless you mean it: they send real WhatsApp messages to real people.

## Checking your work

```bash
pnpm lint
pnpm type-check
pnpm test
pnpm --filter sierra-estates-client-page test
pnpm test:rls           # row-level-security tests against Supabase
```

CI lives in `.github/workflows/`. Merges are currently gated by running these checks locally.

## Deploying

The website deploys as a Cloudflare Worker from `apps/sierra-estates-realty`:

```bash
node scripts/ensure-snapshot.mjs
pnpm exec next build --webpack
npx opennextjs-cloudflare build --skipNextBuild --minify
npx wrangler deploy      # needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID
```

Merging to `main` does not deploy. A deploy is a separate, deliberate step. Rollback is `wrangler rollback <version-id>` or the Cloudflare dashboard.

Database changes are migrations in `supabase/migrations`, applied with `pnpm deploy:schema`.

## Rules the system keeps

1. Supabase is the source of truth. Sheets, feeds and Property Finder are mirrors.
2. Owner and broker phone numbers never reach a browser or a public API response.
3. Phones go through `normalizeEgyptianPhone()`; unit codes are deterministic and are never re-minted on re-ingest.
4. Nothing is invented. Valuations come from recorded listings; when there is too little data the page says so.
5. Every side effect reports success or failure. A failed write fails the request.
6. Secrets stay server-side. `.env.example` lists the variable names and nothing else.

## Where to read more

- `docs/COMPANY.md`: the business in one file, in Arabic. Market, offer, team, system, what is missing and the decisions that are open, with the source document named under every section
- `ARCHITECTURE.md`: the system in more depth, with diagrams
- `docs/REPO-MAP.md`: folder by folder, and what is safe to move
- `DEPLOYMENT.md`: deploy and rollback in detail
- `API.md`: the HTTP surface
- `AGENTS.md`: the rules for anyone, human or AI, writing code here
- `workflows/README.md`: the automations
- `/admin/system-map`: the same map, in Arabic, for the people using the console
