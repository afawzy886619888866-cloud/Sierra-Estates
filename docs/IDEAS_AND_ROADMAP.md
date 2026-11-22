# Sierra Estates — Consolidated Ideas, Architecture Specs & Roadmap

> Single canonical ledger preserving all strategic ideas, audit findings, milestones, and design concepts consolidated from `FUTURE_PLAN/*`, `PROJECT.md`, `PROJECT_STATUS_AND_GAPS.md`, `MASTER_PROJECT_ROADMAP.md`, `docs/MASTER_PROJECT_PLAN.md`, `docs/CURRENT_STATE_REPORT.md`, `docs/IMPLEMENTATION_ROADMAP.md`, and `ideas.md` (updated `2026-11-22`).

---

## 1. Cost & Priority Operating Rule

- **Zero-Cost (`$0`) Tier First:** Maximize Cloudflare Workers Free (`sierra-estates`), Supabase Free/existing tier (`gaxfqcietzoonlmatiot`), Free LLM Router (`agent_llm_providers` API Factory), and local/PM2 + GitHub Actions compute before recommending any paid tier.
- **Keep Code Minimal & Merged:** Reuse existing services in `apps/sierra-estates-realty` and `@sierra-estates/*` instead of spawning parallel apps, duplicate helpers, or extra markdown reports.

---

## 2. Delivered Foundation (`M1`–`M13` & Phase 2 Core — 2026-11-22)

- **36-Feature Zero-Regression Architecture (`M1`–`M6`):** 4K Retina Dual-Engine GIS Map with New Cairo compound polygons/centroids/drive times, PropertyCard badges (`💎 GEM`, Net ROI, Freshness Score, Old Contract), OpenWA multi-session gateway (`:2785`), DQE deduplication & `Real_Available_Units` mirroring, automated photo requests + Sierra watermarking, Property Finder Atlas feed (strict helpline privacy scrub `01092048333`), bilingual Laila concierge + 25% discount / `$100` voucher + 3-way calendar invites, and 25/25/25/25 Commission Engine.
- **Inventory Ingestion & Workflows (`M13` + Track A):** 21+ workflows under clean single PM2 supervision (`sierra-workflow-runner` `:2786`, container conflict eliminated), headless persistent 4-line OpenWA gateway (`:2785` with `HEADLESS=true`, manual-only `/logout`, vault protection), 45-day archived real-estate group scraping (`0 4 * * 0,3` Cairo + `openChatBottom` hydration), 2-hour post-outreach feedback & `Next_Available_Date` rented follow-ups, E.164 `+20...` phone normalization, PR `#88` `dealMode`/`priceEgp` map sync, and Google Sheet `Last_Contact_Date` / `Next_Available_Date` / `Feedback_Status` tracking columns (`38/38` collision recodes applied).
- **Unified Hosting, Scoped Auth & One Big Brain (`2026-11-19`–`2026-11-22`):**
  - Cloudflare Worker cutover (`sierra-estates`, Vercel & Firebase permanently retired), Owner & CEO login (`a.fawzy8866@gmail.com`), and scoped Inventory Agent + Bot sign-in (`sierraestatesrealty@gmail.com`).
  - **API Factory Quota Distribution (`lib/llm/agent-router.ts`):** Rolling cooldowns (`429` 5m / `502-503` 90s), round-robin `$0` quota spread (`routeWithFreeQuota`), and telemetry (`getApiFactoryQuotaSummary`) wired into `/api/internal/run-harness` and `/api/memory/brain`.
  - **Unified "One Big Brain" & `$0` Idle Self-Improvement (`lib/services/memory-service.ts`, `/api/memory/brain`, `/api/openclaw-terminal`, `/api/cron/idle-self-improve`):** SharedMemoryBus + Supabase `unified_memory` + ECC + read-only Super Broker summary (strictly vault-sanitized), expanded 8-query bilingual RAG retrieval harness (`lib/server/rag-harness.ts`), and automated daily `03:30`/`06:00` Cairo self-improvement + GitHub OSS Radar (`scripts/ops/github-daily-radar.mjs`).
- **Activated Workspace Agent Skills (`.agents/skills/`):** Includes `sierra-delivery-manager`, `ingest-listings`, `ecc-memory-engine`, `rag-implementation`, plus newly activated `arabic-egyptian-proptech-parser`, `cloudflare-worker-perf`, and `github-daily-radar`.

---

## 3. Active Backlog (`$0` Priorities)

### A. Zero-Cost Self-Improving RAG & Eval Priorities (P0/P1)
1. **Unify Hybrid Retrieval & Eliminate Snapshot Bloat:**
   - Keep `/api/internal/rag-search`, `lib/services/rag-inventory-service.ts`, and `lib/services/matching-engine.ts` querying Supabase `pgvector` + Postgres FTS with Reciprocal Rank Fusion (`gemini-embeddings.ts`), keeping bundle size & Worker CPU minimal (eliminating Cloudflare Free-plan `1102` pressure on `/api/inventory` and `/property/[id]`).
2. **Closed-Loop Continuous RAG Tuning:**
   - Monitor `/api/cron/idle-self-improve` findings in the Admin Control Room (`unified_memory` `idle_self_improve_latest`) and feed low-confidence queries into compound gazetteer / synonym / embedding refreshes (`scripts/generate-supabase-embeddings.ts`), gating merges on measurable RAG accuracy gains.

### B. Operations, Security & RLS Hardening (P1)
1. **Complete Line-6 QR Link & Apps Script Redeploy (Operator Action):**
   - Scan `line-6` QR once in Admin WhatsApp Station (`line-1`, `line-2`, `line-3` already persistent in headless mode), and redeploy updated `scripts/google-apps-script/GoogleAppsScript_SierraEstates_OS.gs` as Web App ("Anyone") to turn live `WF_SHEET_WRITE_URL` pushes from `403` to `200`.
2. **Supabase RLS & Schema Tightening:**
   - Verify `client_requests_staff_access` and `broker_sessions` policies enforce `public.is_staff()` or `service_role` only; run `pnpm test:rls`.
3. **End-to-End Route Hardening & Egypt 2023 Transparency:**
   - Audit remaining legacy internal endpoints for explicit auth guards (`verifyAdminRequest` / `verifyInventoryAgentOrAdmin`), verify zero simulated `{ ok: true }` returns, and optionally back `verified` listings with `ownershipDocRef` + `verifiedAt`.

### C. Product Growth & Media Enhancements (`FUTURE_PLAN/04`, `M12`)
1. **Sierra Price Index & Branded PDF Tear-Sheets:** Reuse `sierra-price-index` + `roi-service` for free organic SEO market reports and WhatsApp Top-3 PDF proposals via `whatsapp-queue`.
2. **Smart/Eco Filters & Saved Broker Views:** Restore shareable Sierra DSL filtered views (`visibility: 'broker'`) and Smart/Eco compound amenity tags; evaluate reservation escrow after legal review.
3. **On-Demand Audio/Video Briefings (`M12`):** Trigger Gemini API yield/location teasers only on user demand (no idle spend); keep `mempalace` expansion on hold (`Do nothing` default while `pgvector` + `unified_memory` + `broker_memory_entries` cover memory needs cleanly).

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
