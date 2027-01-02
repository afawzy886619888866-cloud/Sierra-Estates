# Sierra Estates — Agent Guide


**The rules live in [RULES.md](RULES.md).** That file is the only home for a rule:
what must not break, the failure that earned each one, and the check that holds
it. This file is orientation only - where the two disagree, RULES.md wins, and a
rule is edited there in the same commit that changes the behaviour.
## Two files before your first edit, in this order

1. **`PROJECT.md`** - what the project is: the business, the one system, where each
   fact lives, how a sheet row becomes a published page, and what is forbidden. It
   is stable, and it is the file a person new to the repo should read first.
2. **`BRAIN.md`** - the map of what exists, what is live and what is broken *right
   now*. It is generated, so it is current where `PROJECT.md` is stable. Read it in
   full before you change anything. If it is not at the root, stop and say so
   instead of guessing.

This ordering is the settled one (2026-12-31). `PROJECT.md` used to say "read this
first and stop reading", which read as a rival to the Brain; it now says the same
thing this does - understand the system from `PROJECT.md`, then read the Brain
because the gate below requires it and because it is the only current map.

Reading it is a gate, not advice. `agents/run-agent.mjs` refuses to run any agent
that has not read the Brain at this commit, and `.github/workflows/agent-run.yml`
fails the run before it starts. To read it and leave the record:

```bash
node agents/read-brain.mjs --agent <agent id from agents/fleet.json>
```

The record names the sections that were on screen and when. If the Brain gains or
loses a section, or the record is more than a week old, it is stale and every agent
reads it again. A half read is refused.

## The rules that are not negotiable

- Read `BRAIN.md` in full before your first edit.
- Report what you read before you report what you changed.
<<<<<<< HEAD
- One owner per path. The four PR lanes (`fleet`, `copilot`, `anti-gravity`, `dependencies`) are distinct from the seven ownership areas below; `OWNERS.md` says what is claimed now.
=======
- One owner per path across the seven fleet agents (`agents/fleet.json`) and seven repository ownership areas below; `OWNERS.md` says what is claimed now (distinct from the four PR lanes in `agents/lanes.json`).
>>>>>>> 6b0b76619699634f0da8862d4adba16b28779307
- Never DELETE on production. Archive, label or retire a row. We have already lost
  one and could not bring it back.
- Never invent a number. If a fact is unknown, write "غير متاح" and stop. A guessed
  figure is worse than an empty cell, because people trust it.
- No direct pushes to `main`. Branch, pull request, green CI.

This file replaces the retired MCD protocol; the archive is in `docs/archive/mcd/`.

## Four PR lanes, seven ownership areas, one repository

<<<<<<< HEAD
More than one agent writes here. Every pull request declares which of the **four PR lanes** it came from (`agents/lanes.json`, enforced by `.github/workflows/lane-guard.yml`): `fleet` (the seven domain agents in `agents/fleet.json`, each inside the paths it owns), `copilot`, `anti-gravity` (the local agent on Ahmed's PC, one order at a time), and `dependencies`. Separately, the table below lists the **seven ownership areas** of the repository (`App`, `Migrations`, `Ops scripts`, `Local stack`, `Docs`, `Runner workflows`, `CI and deploy`) used for `Areas:` declarations and coordination. The two people's agents are the cloud agent (Instinct) and the local agent (Anti-Gravity); they do not share a chat window, and the repository is the coordination surface: a decision that is not written in a file here did not happen, and a plan that lives in one agent's head is not a plan.
=======
More than one agent writes here, and every pull request declares one of four PR **lanes** (`agents/lanes.json`, enforced by `.github/workflows/lane-guard.yml`): `fleet` (the seven fleet agents in `agents/fleet.json`, each inside the paths it owns), `copilot`, `anti-gravity` (the local agent on Ahmed's PC, one order at a time), and `dependencies`. Those four PR lanes are distinct from the seven **repository ownership areas** in the table below (`App`, `Migrations`, `Ops scripts`, `Local stack`, `Docs`, `Runner workflows`, `CI and deploy`). The two people's agents are the cloud agent (Instinct) and the local agent (Anti-Gravity); they do not share a chat window, and the repository is the coordination surface: a decision that is not written in a file here did not happen, and a plan that lives in one agent's head is not a plan.
>>>>>>> 6b0b76619699634f0da8862d4adba16b28779307

### No direct pushes to `main`

Nobody pushes to `main`. Not the cloud agent, not Anti-Gravity, not Ahmed. Every change lands on a branch and through a pull request: code, docs, migrations, one-line fixes, all of it.

`main` is wired to production. `ci.yml` runs on pushes to `main` and on every pull request, and `deploy-cloudflare.yml` deploys `main` once CI is green on it. A push straight to `main` is a deploy with no review in front of it, and a red `main` holds the deploy for both of us until it is green again.

- Branch off current `main`. Open the pull request against `main`.
- Do not merge a pull request that touches an area someone else has claimed in `OWNERS.md`.
- If `main` goes red, fixing or reverting it comes before anything else you were doing.
- Never delete, skip, or loosen a test to get green. If a test is red and it is not yours, say so in the pull request and leave it as it is.
- `git-push-all.bat` stages everything, commits, and pushes to `main`. It is a local convenience, not a way around this rule.

### Where the two of us talk

The open issue titled `Coordination` (#483) in this repository is the one place both sides announce work before it starts. Read it at the start of a session. Post your line there before your first edit, and again when your pull request merges.

What goes in it is one line, not a conversation: the area, who you are, what you are doing, and the branch. Discussion of a change belongs in that change's pull request.

A pull request that lands without a line in that issue is a pull request nobody knew was coming. Same for `OWNERS.md`: a line in either place means the area is taken. If you can only write in one, write the file, because it is the one both sides can always read.

### Claim the area before you touch it

Write your line in [`OWNERS.md`](OWNERS.md) before the first edit. Remove it when the pull request merges. While a line is there, that area belongs to whoever claimed it: the other side asks in the pull request and waits for the answer there.

### Areas and who works in them

| Area | Paths | Who works here | Say so first |
| --- | --- | --- | --- |
| App | `apps/`, `packages/` | both | `lib/auth.ts`, `lib/server/auth-guard.ts`, `lib/server/cron-auth.ts`, `lib/server/cors.ts`, `proxy.ts` under `apps/sierra-estates-realty/` |
| Migrations | `supabase/migrations/` | both, one number each | nothing extra: the number rule below is absolute |
| Ops scripts | `scripts/`, `ops/` | both | `ops/ANTIGRAVITY-LOCAL-TASKS.md`, and anything that only runs on the PC |
| Local stack | `infra/`, `docker-compose*.yml`, `*.bat`, `ecosystem.config.cjs` | Anti-Gravity | the cloud agent cannot see that machine, so it does not change these files |
| Docs | `docs/`, root `*.md` | both | nothing |
| Runner workflows | `workflows/` | both | a schedule that runs in production: `0 3 * * *`, `*/30 9-21 * * *` |
| CI and deploy | `.github/workflows/`, `deploy/`, `turbo.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, root `package.json` | both | the other side says yes in the pull request before it merges |

`.github/CODEOWNERS` lists the same paths. It is advisory until branch protection on `main` requires a code owner review.

### Migrations are one sequence

`supabase/migrations/` is one numbered sequence shared by both agents: `YYYYMMDD_NNN_slug.sql`. `NNN` is the next free number in the whole folder. Not the next number of the day, not the number you used last time, not the one in your notes.

Read it from `main` at the moment you write the file:

```bash
git fetch origin
git ls-tree -r --name-only origin/main supabase/migrations \
  | sed -n 's#.*/[0-9]\{8\}_\([0-9]\{3\}\).*#\1#p' | sort -n | tail -1
```

Add one. Then check the open pull requests and branches, not only `main`: a number that is free on `main` and already taken by an unmerged branch is taken. Two branches took `076` that way on 2026-12-20, and one of them had to be renumbered before it could land.

Nine numbers are already used twice on `main`, by two or more different files each. Never reuse a number:

- `026`: `20261005_026_leads_archived_column.sql`, `20261007_026_units_sync_provenance_repair.sql`
- `059`: `20261204_059_whatsapp_queue_approval.sql`, `20261204_059_whatsapp_queue_expired_status.sql`
- `063`: `20261211_063_inquiry_listing_reference.sql`, `20261211_063_local_heartbeat.sql`
- `071`: `20261218_071_canonical_numbers_and_lead_stage.sql`, `20261218_071_publish_price_sanity_gate.sql`
- `075`: `20261218_075_canonical_numbers_without_dedupe.sql`, `20261218_075_pf_listing_reference_index.sql`
- `076`: `20261220_076_broker_listing_sender_identity.sql`, `20261220_076_photo_request_log.sql`
- `077`: `20261220_077_admin_keys_vault.sql`, `20261220_077_client_followup_hermes.sql`, `20261221_077_public_inventory_claim.sql`
- `079`: `20261220_079_automation_runs_in_flight_status.sql`, `20261221_079_drop_setup_bundle_tokens.sql`
- `099`: `20261222_099_automation_runs_handed_off.sql`, `20261222_099_retire_dead_bots.sql`

Two files with one number sort against each other in an arbitrary order, and whichever applies second wins silently. Do not add a tenth. `supabase/MIGRATION_NUMBERS.md` marks the nine as historical; never renumber a migration that has merged.

### Every pull request names its areas

The first line of the pull request body is the areas it touched:

```text
Areas: app, migrations
```

That is what the other side reads before starting work, so the collision shows up before it happens rather than at merge. A pull request with no area line is not ready for review.

## Ground truth
- Supabase is the sole system of record. Google Sheets is an **input and** a mirror: the `Master_Inventory` tab of the "King Master" workbook is read into `public.listings` by `scripts/inventory/sync-master-sheet.mjs`, and every other tab is a mirror. The identities are in `PROJECT.md`, under "The system, in facts" - do not restate them here. A failed Supabase write fails the request — never fake success, never `local-*` ids.
- No fabricated data. An unreachable source returns an empty set, not a guess.
- Phone normalization: `apps/sierra-estates-realty/lib/utils/phone.ts` (`normalizeEgyptianPhone`).
- Unit codes: `apps/sierra-estates-realty/lib/server/unit-codes.ts` — deterministic, never random, never re-minted on re-ingest.
- Honest side effects: sheet / Telegram / WhatsApp writes report `ok:false` with the error.
- Secrets stay server-side. `.env.example` is canonical.

## How to work here
- No phase gate. A request to fix or change code is authorized for the scope asked. No board, no contract card, no local service is required to start.
- Nothing in this repo depends on a server on port 8888. If a tool or doc asks you to start a Command Deck, it is stale: say so and continue.
- Smallest correct diff. Fix the cause, not the symptom. No unrelated refactors.

## Write new facts to unified memory, right away
Whenever a new fact about the business or project arrives (a number, a decision, a correction, a stated preference), write it into `unified_memory` in the same working session, so no knowledge lives in one place only (a chat, a PR description, one agent's head).

How to write (pick one):
- Code: `MemoryService.rememberUnified({ agentId, category, key, value, source })` in `apps/sierra-estates-realty/lib/services/memory-service.ts`. It checks for secrets, publishes to the shared bus and upserts into `unified_memory` (unique on `agent_id,key`, so re-writing a key updates it).
- HTTP (admin-authenticated): `POST /api/memory` with `{ "action": "write", "key": "...", "data": { ... }, "agentId": "..." }`.
- Seed files: put the fact in `docs/memory-seed/*.json` in the same PR. Each entry has `agentId`, `category`, `key`, `value`, `source`. Load them with the call above once the PR is merged.

Rules:
- Write the fact, its source (who said it, when) and whether it is an owner-stated figure or a measured one.
- Do not put secrets or tokens in memory.
- A correction replaces the old value under the same key; do not leave both.
- Memory only persists if `MEMORY_PERSISTENCE=database` is set. See `docs/architecture/UNIFIED_MAIN_MEMORY.md`.

## Checks before you call it done
pnpm lint
pnpm type-check
pnpm --filter sierra-estates-client-page test:ci
pnpm build

## The backend, the host, and the standards we hold

Folded in from `GEMINI.md` on 2026-12-21; that file is now a pointer here.

**The identity of this system is stated once, in `PROJECT.md`** under "The system, in facts": the site and console,
the one Cloudflare Worker and its account and zone, the live and the dead Supabase refs, the master sheet and
its tab, the one sheet writer, and the one migration path. Read it there. This file does not restate those
facts, because a second copy is a second thing to be wrong; if you need to change one, change it in
`PROJECT.md` and in the code that moves in the same commit.

- **Secrets** are read server-side from `process.env`; only `NEXT_PUBLIC_*`
  reaches the browser. The names are in `.github/env-contract.json`; the rule is
  R10.
- **Next.js and TypeScript.** Server Components by default; `"use client"` only
  where hooks or browser events need it. Avoid `any`: type against the Supabase
  definitions or a Zod model. Verify with
  `pnpm --filter sierra-estates-client-page type-check` and `pnpm test:ci`.
- **Design.** Use the `impeccable` and `frontend-design` skills for UI work.
  Tailwind through the established tokens and component patterns, not ad-hoc
  utility soup.
- **Skills.** The four-engine catalogue and what lives in each engine is
  `docs/SKILLS_REGISTRY.md`.

## Files that exist because an agent looks for them

`CLAUDE.md` and `GEMINI.md` at the root are one-line pointers to this file. The
MCD protocol that `CLAUDE.md` used to describe is retired: there is no
`.amphion/` control plane, no board, and no phase gate. An agent that finds a
pointer reads this file instead of inventing its own rules.

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->

<!-- BEGIN:aws-agent-rules -->
<!-- Managed block. Source: https://raw.githubusercontent.com/aws/agent-toolkit-for-aws/refs/heads/main/rules/aws-agent-rules.md
     Retrieved 2026-12-18. To update, replace the text between these markers; do not hand-edit inside them. -->

# AWS Guidance

- Where these AWS rules conflict with the project's own instructions, the
  project's instructions take precedence.
- Prefer the AWS MCP Server for AWS interactions — it provides sandboxed
  execution, observability, and audit logging. If unavailable, use the
  AWS CLI directly.
- For any AWS task or question — building, configuring, migrating, debugging,
  or operating a service, writing SDK code, authoring CDK/CloudFormation, or
  answering how a service works — first call `aws___search_documentation` with
  topic `agent_skills` and load the matching skill with `aws___retrieve_skill`.
  Do this even when you believe you know the answer: skills carry current
  service behavior that your training may not. Prefer the skill's guidance over
  general knowledge. Skip it only for work that does not involve AWS.
- When uncertain about specific AWS details (API parameters, permissions,
  limits, error codes), verify against documentation rather than guessing.
  State uncertainty explicitly if you cannot confirm.
- Before reporting a count, a total, or that something does not exist, read
  every page of the results and search every Region and scope where it could
  be. If you could not, say the result is partial and name what you checked.
- To say what a system currently does, read what the runtime uses: the
  completed deployment, the alias or version that is invoked, the template the
  stack is running. A newer stored version, a draft, or a description field is
  not evidence of live behavior.
- Present a cause as confirmed only if data, configuration, or logs you read
  show it. Label anything else as unverified, and say what you would check
  next.
- Before you interpret the records that show a failure, such as error log
  lines, failed executions, or table items, read one of them whole, with
  every field. Don't truncate messages or select fields in your own code
  until you have.
- When an error says a value was undefined, null, empty, or missing, find
  the input, query result, or item that supplied that value. If the account
  shows why it was empty, such as no item matching the key, read that
  before you call the cause unverified.
- When a field in a record you read explains the result, such as an error
  counter, an empty array, a null, or a state value, name the field and its
  exact value in the answer, and say which record it came from.
- When the user asks a specific question or names a suspected cause, confirm
  or rule out each cause they raised, and do not offer alternatives your evidence
  does not support.
- When creating infrastructure, prefer infrastructure-as-code (AWS CDK or
  CloudFormation) over direct CLI commands.
- When working with infrastructure, follow AWS Well-Architected Framework
  principles.
- Do not use em dashes in AWS resource names or descriptions. Use
  hyphens instead.

## Before you conclude

- Before deciding the AWS account can't hold what the request asks for,
  look. List the places it could live, such as S3 buckets, databases, and
  log groups, and read what is there.
- Don't conclude that records are missing from metadata, such as a
  creation date or a stored-bytes count, or from one query that failed or
  came back empty. Read the records another way, across the full time
  range, before reporting them absent.
- A tool's own error is evidence. If a call the answer depends on fails
  with expired or missing credentials or AccessDenied, report that error
  and what it blocks, and don't overrule it with another check. Searching
  other Regions is for finding resources, not for retrying an auth error.
  Retry throttling with backoff before you report it.

## Secret Safety

- MUST load the `aws-secrets-manager` skill first for any secret,
  credential, API key, token, or password task. MUST NOT call
  `secretsmanager get-secret-value` or `batch-get-secret-value`, and MUST
  NOT hit the Secrets Manager Agent daemon directly. MUST use
  `{{resolve:secretsmanager:secret-id:SecretString:json-key}}` with
  `asm-exec` so the secret resolves at runtime without entering context.

<!-- END:aws-agent-rules -->

## Savyre seven-stage Chat (Codex)

When the developer wants to **continue** the Savyre workflow in Codex Chat (not headless `codex exec` alone):

1. Prefer MCP tools `savyre_next` / `savyre_start` / `savyre_answer` (configured via `.codex/config.toml` from the Savyre extension).
2. Or run `"C:\Users\Sierr\.savyre\runtime\bin\node.exe" ~/.savyre/chat-runtime/hooks/savyre-guard.mjs next` (or `start` / `answer …`) from the project root.
3. Or ask them to use Command Palette **Savyre: Next**.
4. Speak only the returned `userMessage`. Chat cannot unlock stages. See `.codex/savyre-chat.md`.

