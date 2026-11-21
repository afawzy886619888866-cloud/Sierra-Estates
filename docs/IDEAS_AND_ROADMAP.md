# Sierra Estates — Consolidated Ideas, Architecture Specs & Roadmap

> Single canonical ledger preserving all strategic ideas, audit findings, milestones, and design concepts consolidated from `FUTURE_PLAN/*`, `PROJECT.md`, `PROJECT_STATUS_AND_GAPS.md`, `MASTER_PROJECT_ROADMAP.md`, `docs/MASTER_PROJECT_PLAN.md`, `docs/CURRENT_STATE_REPORT.md`, `docs/IMPLEMENTATION_ROADMAP.md`, and `ideas.md` (`2026-11-21`).

---

## 1. Cost & Priority Operating Rule

- **Zero-Cost (`$0`) Tier First:** Maximize Cloudflare Workers Free (`sierra-estates`), Supabase Free/existing tier (`gaxfqcietzoonlmatiot`), Free LLM Router (`agent_llm_providers`), and local/GitHub Actions compute before recommending any paid tier.
- **Keep Code Minimal & Merged:** Reuse existing services in `apps/sierra-estates-realty` and `@sierra-estates/*` instead of spawning parallel apps, duplicate helpers, or extra markdown reports.

---

## 2. Delivered Foundation (`M1`–`M11`, `M13` & Command Deck Milestones)

- **36-Feature Zero-Regression Architecture (`M1`–`M6`):** 4K Retina Dual-Engine GIS Map with New Cairo compound polygons/centroids/drive times, PropertyCard badges (`💎 GEM`, Net ROI, Freshness Score, Old Contract), OpenWA multi-session scheduler (`:2785`), DQE deduplication & `Real_Available_Units` mirroring, automated photo requests + Sierra watermarking, Property Finder Atlas feed (strict helpline privacy scrub), bilingual Laila 7-step concierge + 25% discount / `$100` voucher + 3-way calendar invites, and 25/25/25/25 Commission Engine.
- **Inventory Ingestion & Workflows (`M13`):** 21 workflows (`owner-outreach`, `2h-digest`, `sheets-supabase-sync`, `usb-phone-harvester`, `owner-search`, `email-sender`, `owner-contact`, Scribe/Curator/Atlas/Closer/Watchdog guardians) + Supabase `046`–`054` (Client Requests pipeline, Career scorecard, Inventory OS availability trigger, Agent Memory, Super Broker Memory / Soul, Free LLM Router, Waiting List).
- **Unified Hosting & Scoped Auth (`2026-11-19`–`2026-11-21`):** Cloudflare Worker cutover (Vercel & Firebase retired), OpenClaw OpenAI-compatible gateway (`/api/agents/openclaw/v1/chat/completions`), Owner & CEO login (`a.fawzy8866@gmail.com`), and scoped Inventory Agent + Bot sign-in (`sierraestatesrealty@gmail.com`).

---

## 3. Active Backlog & Self-Improving Zero-Cost Initiatives

### A. Zero-Cost High-Quality Self-Improving RAG Priorities (P0/P1)
1. **Unify Hybrid Retrieval & Eliminate Snapshot Bloat:**
   - Ensure `/api/internal/rag-search`, `lib/services/rag-inventory-service.ts`, and `lib/services/matching-engine.ts` query Supabase `pgvector` + Postgres full-text search with Reciprocal Rank Fusion (`gemini-embeddings.ts`), keeping bundle size & Worker CPU minimal (reducing Cloudflare Free-plan `1102` cold-start pressure on `/api/inventory` and `/property/[id]`).
2. **Closed-Loop RAG Evaluation & Self-Improvement Flywheel (`$0`):**
   - Expand golden query regressions in `lib/server/rag-harness.ts` (`__tests__/rag-harness.test.ts`), `scripts/run-harness.ts`, and `scripts/check-thresholds.ts` covering Egyptian Arabic dialects, compound aliases, budget/area ranges, and price-movement queries.
   - Route low-confidence / zero-hit queries automatically into Super Broker Memory (`broker_memory_entries`) so the Manager Agent assigns surgical gazetteer/synonym/chunking/embedding fixes and gates merges on measurable recall/precision gain.
3. **Free Multi-Model Router Optimization (`agent_llm_providers`):**
   - Use fast free models (Gemini Flash / Groq / Cloudflare Workers AI) for query normalization, entity extraction, and reranking, reserving top-tier free endpoints for final synthesis and Manager Agent planning.

### B. Security, RLS & Runtime Hardening Backlog (from Floorplan & Audit Reports)
1. **Supabase RLS & Schema Tightening:** Verify `client_requests_staff_access` and `broker_sessions` policies require `public.is_staff()` or `service_role` only; run `pnpm test:rls`.
2. **Audit Remaining Unauthenticated / Fallback Paths:** Continue locking down legacy internal/telemetry endpoints (`verifyAdminRequest` or `verifyInventoryAgentOrAdmin` where appropriate), verify zero simulated `"ok: true"` returns on sheet/CRM side-effects, and ensure `/matches`, `/api/matches`, and CRM stage persistence stay end-to-end DB-backed.
3. **Egypt 2023 Transparency Compliance (Idea from `FUTURE_PLAN/04`):** Back `verified` listing status with ownership doc ref + verifier + timestamp (`ownershipDocRef`, `verifiedAt`).
4. **Live Environment & Worker Hygiene:** Keep `:2786` runner under single supervision (PM2/detached daemon without container conflict), refresh `line-1` QR when needed, and configure optional `RESEND_API_KEY` / `GOOGLE_SERVICE_ACCOUNT_KEY` only if remote email or live Sheets API writes are required beyond free local/gviz sync.

### C. Product Growth & Media Enhancements (`FUTURE_PLAN/04`, `M12`)
1. **Sierra Price Index / Monthly Market Pulse:** Leverage `sierra-price-index` + `roi-service` as a free SEO lead magnet + Soul digest summary.
2. **Branded PDF Tear-Sheets on WhatsApp:** Matchmaker/Closer sends Top-3 PDF proposals directly through `whatsapp-queue` (using existing PDF + queue services without adding paid SaaS).
3. **Reservation Escrow Link & Eco/Smart Compound Tags:** Optional down-payment reservation gate (legal review required first) and `Smart / Eco Compound` amenity taxonomy filter.
4. **Saved Views via Restored Sierra DSL (`@sierra-estates/db`):** Expose shareable broker filtered views (`visibility: 'broker'`).
5. **Realtime Audio Briefings & Video Tours (`M12`):** Low/zero-cost spoken yield/location summaries via Gemini API when triggered on demand (skipping idle background spend).
6. **`mempalace` Evaluation Note (`FUTURE_PLAN/02`):** Retained on hold (`Do nothing` default); existing `pgvector` + `broker_memory_entries` + `memory-engine` + `gravity-memory` (`openmemory-py`) already cover multi-tier memory without introducing a conflicting 3rd store unless needed later.

---

## 4. Creative & Design Spec Archive (Preserved from `ideas.md`)

### Arabic Career Page Concept — «ورق العمل المعاصر» (Editorial Paper & Burnt Coral)
- **Design Movement:** Swiss International Style editorial warmth (`ورق العمل المعاصر` selected over *هدوء مؤسسي* and *نبض الفريق*).
- **Palette:** Deep Navy (`الكحلي الداكن` — trust/authority), Warm Ivory (`العاجي` — paper texture), Signature Accent Burnt Coral `#E46C55` (`مرجاني محروق` — reserved strictly for primary actions & key highlights).
- **Layout & Signature Elements:** Sticky left/side info column + editorial modular scroll (mobile collapses to vertical flow + sticky apply bar); vertical coral accent rule beside section headers, faint large editorial section numbers, file-tab badge pills (`دوام كامل`, `عن بُعد جزئيًا`), `< 260ms` fade-up with `prefers-reduced-motion` support.
- **Typography & Voice:** Headings `Cairo` (700/800), body `Noto Kufi Arabic` (400/500). Brand slogans:
  - *«وظيفتك القادمة تبدأ من التفاصيل الصحيحة.»*
  - *«أرسل ملفك، ودعنا نتعرّف على قصتك.»*
- **Wordmark Motif:** Folded sheet transitioning into an upward arrow (no text), representing career progression.
