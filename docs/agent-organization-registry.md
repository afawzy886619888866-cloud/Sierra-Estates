# Sierra Estates agent organization registry (foundation)

This is an evidence-based inventory and rollout boundary, not a claim that every
listed persona is independently deployed. Supabase remains the system of record.
No upstream harness was installed or run, no model API was called, and no
deployment or production data was changed for this first slice.

## What exists today

| Component | Evidence and actual responsibility | Existing interface | Boundary |
|---|---|---|---|
| Scribe | `apps/sierra-estates-realty/lib/agents/scribe.ts`; lifecycle stages S1-S2, reads a pipeline record, asks the Gemini-backed `aiService` to normalize it, then writes normalized values through `StateManager`. | Internal only, called by `OrchestratorService`. | Not a free-form chat agent. It mutates listing/pipeline data and has no independently scoped API. |
| Curator | `apps/sierra-estates-realty/lib/agents/curator.ts`; stages S3-S5 generate listing/distribution copy, may process listing images, and advance pipeline state. | Internal only, called by `OrchestratorService`. | Has data and media side effects; stage execution should stay behind workflow authorization. |
| Matchmaker | `apps/sierra-estates-realty/lib/agents/matchmaker.ts`; stages S6-S8 profile leads, run matching, create briefing/proposal artifacts, and pause for human review before S8. | Internal only, called by `OrchestratorService`. | Lead and proposal operations need explicit staff authorization and the existing review pause. |
| Closer | `apps/sierra-estates-realty/lib/agents/closer.ts`; stages S9-S10 advance finalization state and initiate feedback handling. | Internal only, called by `OrchestratorService`. | State-changing workflow; not a general-purpose chat endpoint. |
| Admin bot workflows | `apps/sierra-estates-realty/app/api/admin/bots/run/route.ts` has real Scribe, Curator, Closer, and Matchmaker workflows; its Zod enum also includes four engine actions. | `POST /api/admin/bots/run` with an allowlisted `workflow` value. | Supabase/session admin only; workflow actions can write Supabase and Closer can enqueue WhatsApp. This is a shared staff control plane, not per-agent credentials or rate limits. |
| OpenClaw gateway | `apps/sierra-estates-realty/app/api/agents/openclaw/v1/chat/completions/route.ts` routes non-streaming completions through the server-side LLM router, consults/updates Soul memory, rejects phone-like content, and bounds request fields with Zod. | `POST /api/agents/openclaw/v1/chat/completions`; `GET /api/agents/openclaw/v1/models`. | Uses `verifyBearerSecret`; currently accepts shared `SBR_SECRET_KEY` as well as OpenClaw secrets. No route-level rate limiter is applied. Treat as one shared gateway, not an isolated key-per-agent service. |
| Soul memory API | `apps/sierra-estates-realty/app/api/agents/soul/route.ts` exposes validated recall/remember operations and rejects obvious raw phone numbers before writes. | `GET` and `POST /api/agents/soul`. | Uses the shared `SBR_SECRET_KEY` header. It is a memory service, not an agent executor; callers share its service identity. |
| WhatsApp scraper worker | The heartbeat handler at `apps/sierra-estates-realty/app/api/whatsapp/heartbeat/route.ts` records worker pulses and applies the existing limiter. | `GET`/`POST /api/whatsapp/heartbeat`. | Heartbeat is not proof that the worker is live or authorized to perform other actions. |
| Remote MCP gateway | `apps/sierra-estates-realty/app/api/mcp/route.ts` authenticates OAuth access tokens and checks tool execution scope. | Streamable HTTP MCP at `/api/mcp`. | A scoped tool transport, not an LLM agent runtime. Keep its per-tool authorization as the action boundary. |

### Not registerable as production agents yet

- `agents/index.ts` exports six `*DryRun` helpers and a prompt descriptor manifest.
  Their outputs are deterministic local calculations, not model-backed agent
  runs; some fields are defaulted. Do not expose them as live AI services or
  report their output as verified market data.
- `apps/sierra-estates-realty/app/api/agent/hub/route.ts` is not a safe agent facade: its Curator and Closer
  handlers return fixed narrative strings, and its Scribe error handler returns
  a success-shaped response. Its Matchmaker path is generic text generation,
  not the pipeline Matchmaker implementation above.
- `apps/sierra-estates-realty/app/api/admin/agents` is a staff-managed display registry; create/update
  operations store display metadata, not executable capabilities or agent
  identities. `apps/sierra-estates-realty/app/api/admin/bots` also contains canned defaults and synthetic
  status fields. Neither is an execution-authority registry.
- `packages/deepseek-harness` is an internal evaluation prototype. Its harness
  uses a deterministic mock response when no custom runner is supplied, and
  currently defaults its key to `demo-mock-key`; its reasoning engine returns
  canned conclusions. Do not wire it as a production agent or use its scores
  as live evaluation evidence.

## API and credential posture

The existing OpenClaw and Soul endpoints, the allowlisted admin workflow
endpoint, and a narrow staff-only agent alias route are the agent-adjacent APIs
listed here. `POST /api/admin/agents/{id}/run` accepts only `scribe-agent`,
`curator-agent`, `matchmaker-agent`, and `closer-agent`; it accepts no body (or
an empty JSON object) and delegates to the exact existing
`/api/admin/bots/run` handler with the corresponding fixed workflow name. Both
handlers verify staff-admin authorization, and the canonical handler retains
its Zod workflow schema, side-effect behavior, and error responses. Unknown
IDs and non-empty/malformed bodies are rejected. The alias does not accept
per-agent tokens, grant anonymous invocation, or create a new model execution
path. It is a convenience route, not a per-agent identity, credential, or
quota boundary. Closer inherits the existing ten-message-per-run queue cap;
Matchmaker alias calls the existing bulk matching workflow, not the separate
S6-S8 lifecycle worker or its proposal flow.

The shared runtime mission and context layer requested for the organization
is not yet wired. The mission is: provide an accurate, bilingual natural-
language real-estate broker experience; ground sales assistance in verified
property facts; be transparent about uncertainty; respect consent, opt-outs,
and privacy; and require human approval before binding commitments or
outreach. This is recorded here as the intended organizational policy, not as
a prompt or memory consumed by agents.

Do not inject listing or Soul memory into all agents yet. The listing retrieval
RPC `match_listings_gemini` filters active status but accepts no tenant,
partner, user, or publishability scope; the internal RAG route calls it with
the admin client. Soul recall can be global, has no tenant/user ACL, and
converts retrieval failures to empty context. Actual agent entry points also
do not share a caller scope: OpenClaw chat, OpenClaw terminal, ingestion
pipelines, and the staff batch workflows assemble context independently, while
the four lifecycle workers have no common context factory. Automatically
attaching these results risks cross-portfolio context exposure and would make
retrieval failure indistinguishable from "no relevant facts." Establish a
scoped retrieval contract, provenance, explicit failure behavior, and a shared
invocation context before wiring RAG or claiming that every member receives
the mission at runtime.

Use the existing provider configuration only for upstream inference:

- The Gemini adapter is `GoogleAIServiceImpl` / `GoogleAIService`; the
  admin-configurable router can also use its seeded Gemini, Cloudflare Workers
  AI, Zhipu, ModelScope, and Pollinations providers. Provider rows store
  environment-variable names; the values remain in environment secrets.
- The standalone OpenClaw terminal has Gemini, OpenAI, and OpenRouter routing.
- The internal DeepSeek evaluation prototype reads `DEEPSEEK_API_URL` and
  `DEEPSEEK_API_KEY`, but its default evaluation path is mocked.
- `.env.example` contains blank provider-key placeholders. Use separate
  credentials for inference providers and agent clients; never reuse an
  upstream model key as an agent API token. No live key belongs in this repo.

Before offering agent-specific external credentials or quotas, establish a
stable agent identity, a per-agent credential and rotation path, and
distributed request/token quotas. Keep provider selection/configuration
separate from execution permissions. Preserve the existing staff and human
review boundaries; do not infer them from an agent ID.

## Authorized data import and real-chat learning

The first local-only import path is
`scripts/import-authorized-whatsapp-review.ts`. It accepts one explicitly
selected WhatsApp `.txt` export, requires `--authorized-export`, and writes
JSONL only to an explicit, new `.jsonl` output path; existing files are not
overwritten. Example:

```sh
pnpm exec tsx scripts/import-authorized-whatsapp-review.ts --authorized-export --file <authorized-export.txt> --out <review.jsonl>
```

It records a source-file SHA-256, message index and timestamp, extracts only
facts with direct text evidence, only normalizes allowlisted compound names,
keeps uncertain/conflicting fields unresolved, and does not persist raw message
bodies, sender names or phone numbers.
Participant and candidate identifiers are keyed pseudonyms using a local key
under the user's OS profile (Windows:
`%LOCALAPPDATA%\Sierra Estates\Import Review`; other platforms: the XDG/user
state directory). A local `opt-out-tokens.jsonl` sidecar stores only
pseudonymous participant tokens and source references so opt-out signals can
carry across imports when the export uses a consistent sender identity. A
changed display name can produce a different token, so the local ledger still
requires human review. All review records have `consentState: unverified` and
`reviewStatus: needs_human_review`.

This tool has no Drive, phone/MTP, network, Supabase, RAG, storage, or messaging
path. It does not update the canonical `public.opt_out` registry, so its local
opt-out ledger does not itself suppress production outreach. Human review and
a separately authorized future write path remain required. It supports only
the described plaintext export format; media, ZIPs, Drive files, and canonical
Supabase listing writes are out of scope.

The remaining paths are not interchangeable with that safe importer:

- `scripts/data-pipelines/data_pipeline.py` contains a PyDrive2 download path
  for untyped spreadsheets and heuristic field classification, then feeds a
  local GravityMemory vault and clears/overwrites a configured Google Sheet.
  It is not connected to the reviewed local importer and must not be used as a
  dry-run. No Drive account or files were accessed. The generic
  `packages/open-memory/.../google_drive.py` connector is not verified as
  connected to Sierra's inventory ingestion.
- `scripts/pull-s24-whatsapp-now.ps1` accesses an attached phone over MTP to
  copy files. It was inspected, not run. `scripts/ingest-listings.mjs
  --dry-run` now skips device checks/pulls, live scraping, database and
  scraped-owner syncs, map sync, and Sheets sync even if sync flags are also
  supplied. It still parses local staged WhatsApp exports, so use it only with
  an explicitly authorized export; it was not run during this audit. Normal
  mode remains a live, write-capable operation.
  The ingest orchestrator now exits non-zero rather than printing an all-synced
  success message when a phone pull, live scrape, scraped-owner, map, or requested
  Sheets sync stage fails.
- `scripts/import-whatsapp-chat.mjs` supports optional Supabase/Storage writes
  and assigns `PUBLISHABLE` status while applying fallback property values.
  Per-file processing errors now fail the command instead of being hidden by a
  successful exit. It is not reused for this review-only flow.
- `scripts/ingest-customer-chats.mjs` runs
  `workflows/lib/customer-chat-learner.js` with database writes skipped, but
  still stores sender, chat ID and message snippets in a local learning
  ledger. Its current extraction is deterministic regex/rule logic, not
  model training. The aggregate figures in
  `docs/CLIENT_CONVERSATIONAL_LEARNINGS.md` do not establish that a trained
  NLP model or connected training corpus exists.

The Drive mapping remains deferred until sanitized export file types and
column names/types are supplied. No exports, personal-device contents,
production services, or external APIs were accessed for this inventory.

## Automation workflow audit

The current offline-testable paths are: local export review and parsing;
listing submission validation/workflow dispatch; the staff-only bot workflow
route; cron dispatch/auth/dedupe/telemetry; and unit-tested workflow helpers.
The inventory sync, durable workflow persistence, model providers, Drive,
WhatsApp gateway, production Supabase, and scheduled runner were not exercised
against live services.

`POST /api/listings/submit` validates a listing submission, applies request
authentication/rate limits, and starts the durable listing workflow; the
workflow and downstream persistence need local service doubles for end-to-end
testing. The manual staff bot route performs real database work, and its
Closer can enqueue outbound messages. The cron
dispatcher invokes registered handlers in-process, records run/DLQ telemetry,
and must classify both explicit `{ok:false}` results and positive failure
counts as failures.

Outbound WhatsApp jobs are queued in Supabase and sent by the cron drain.
`gateOutbound` fails closed if the canonical opt-out lookup is unavailable;
opt-out is checked before approval and sender claim. The staff outbox now
requires explicit approval for each supported text message, binding an
append-only audit record and SHA-256 fingerprint to the exact recipient,
rendered body, purpose, template metadata, and schedule. The drain rechecks
that audit and payload before claiming a sender. Missing, stale, unsupported,
or unverifiable approvals cannot be sent; media payloads remain blocked until
the UI can support an exact review. Staff auth, cron auth, and queue status
alone do not authorize a message. The migration
`supabase/migrations/20261204_059_whatsapp_queue_approval.sql` is added but has
not been applied, so this safeguard is not active in a deployed database yet.

Root `build` and the app build were deliberately not run: their scripts can
refresh Supabase-backed inventory snapshots or apply database migrations.
Live ingest, scheduled, gateway, Drive, and provider workflows were also not
run. Offline route/helper tests and type-check/lint results belong to the
specific audit session that ran them; they are not production integration
evidence.

## Upstream references

- [ECC](https://github.com/affaan-m/ECC) provides agent skills and harness
  tooling (planning, verification, reusable workflows and related developer
  aids); it is not a model API provider or Sierra agent runtime.
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) describes
  itself as an open-source, plugin-based agent harness in developer preview.
  Its [safety notice](https://github.com/deepseek-ai/deepseek-harness/blob/master/SAFETY.md)
  says it has not undergone a security audit and can execute generated
  commands/code, load third-party plugins, and access available files,
  credentials, processes, and networks; its sandbox and approvals do not
  guarantee isolation. Do not run it against Sierra credentials or data.
- [Harness Open Source](https://github.com/harness/harness) is a developer
  platform for source control, CI/CD, hosted development environments, and
  artifact registries. It is not an LLM agent runtime.

## First implementation boundary

This slice registers the verified existing components and adds the authenticated
agent alias route without duplicating workflow logic or adding provider calls.
It does not create per-agent credentials, invoke display-only agents, or attach
unscoped RAG memory. The next safe step for shared context is to define and
enforce tenant/property scopes and explicit retrieval failure semantics, then
thread authorized context through each real invocation path and test that the
mission reaches all executable members.
