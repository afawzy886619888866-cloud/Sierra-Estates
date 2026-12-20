# Sierra Estates — Agent Guide

Read this first. It replaces the retired MCD protocol; the archive is in `docs/archive/mcd/`.

**The rules live in [RULES.md](RULES.md).** That file is the only home for a rule:
what must not break, the failure that earned each one, and the check that holds
it. This file is orientation only — where the two disagree, RULES.md wins, and a
rule is edited there in the same commit that changes the behaviour.

## Where things are
- System of record: Supabase. Google Sheets, Property Finder and the public pages are mirrors.
- Phone normalization: `apps/sierra-estates-realty/lib/utils/phone.ts` (`normalizeEgyptianPhone`).
- Unit codes: `apps/sierra-estates-realty/lib/server/unit-codes.ts` — deterministic, never re-minted on re-ingest.
- Environment contract: `.github/env-contract.json`, every name the repo reads.
- Secrets stay server-side. `.env.example` is canonical; the contract lists every name and no values.

## How to work here
- The working rules — branch and PR, preview then his yes, nothing deleted from
  history, no database writes from a branch, the checks to run — are
  [RULES.md section 1](RULES.md#1-how-to-work).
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
