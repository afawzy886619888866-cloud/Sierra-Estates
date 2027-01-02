# Contributing to Sierra Estates

This repository uses a Cloudflare Workers + Supabase stack. Keep contributions aligned with the canonical architecture in `DEPLOYMENT.md` and `CLAUDE.md`.

## Active architecture

- Web app: `apps/sierra-estates-realty` on the unified Cloudflare Worker
- Public host: `sierra-estates.net`
- Admin host: `admin.sierra-estates.net`
- Canonical backend: Supabase PostgreSQL + Auth + Storage + pgvector + RLS
- Worker services: `apps/api`, n8n, GitHub Actions, scheduled jobs

Legacy Firebase deployment instructions are retired and should not be used for active work.

## Local setup

```bash
git clone https://github.com/afawzy886619888866-cloud/Sierra-Estates.git
cd Sierra-Estates
pnpm install
```

Use the repo-root environment and secrets management process; do not add service-role keys or secrets to the frontend or repo files.

## Working conventions

The rules themselves — branching, preview before production, history, database
writes, and the checks that must pass — are in [RULES.md](../RULES.md) section 1.
What follows is the mechanics.

### Branching

Create a branch from `main` using a clear, task-based name:

- `feature/...`
- `fix/...`
- `refactor/...`
- `docs/...`
- `chore/...`

### Validation before PR

Run the active validation set before shipping:

```bash
pnpm lint
pnpm type-check
pnpm test:ci
pnpm check:backend
pnpm deploy:check
```

### Code standards

- Prefer typed server-side logic over implicit runtime behavior.
- Fail loudly when the canonical backend config is missing; do not silently fall back to legacy paths.
- Keep long-running work in workers and services, not in the Next.js request lifecycle.
- Keep docs and scripts consistent with the active Cloudflare Workers + Supabase deployment model.

## Canonical commands

Use the repo root commands below as the source of truth:

```bash
pnpm install
pnpm dev
pnpm build
pnpm lint
pnpm type-check
pnpm test:ci
pnpm check:public-env
pnpm check:backend
pnpm deploy:check
pnpm deploy:supabase
pnpm migrate:supabase
```

Do not rely on Firebase-era commands such as `pnpm deploy:rules` or `pnpm deploy:functions` for regular development or deployment.

## Commit and PR guidance

Follow conventional commits where practical, for example:

```text
feat(listings): add inventory sync guard
fix(auth): enforce server-only backend access
refactor(db): centralize canonical backend assertions
```

Then open a pull request with a concise summary of what changed and what was validated.

## Main references

- `DEPLOYMENT.md` — authoritative architecture and deployment contract
- `CLAUDE.md` — AI/session operating brief
- `../.github/SECURITY.md` — current security posture and guardrails
- `README.md` — repo-level overview

## The owner word, as a required check (2027-01-01)

Main now requires three contexts: `One lane, one owner`, `Realty app + packages ·
Type-check + Lint + Test + Build`, and `Owner word required`.

The third one is new and it changes what a pull request has to carry. It is
published by `.github/workflows/owner-word-check.yml` on every non-draft pull
request and decided by `.github/scripts/owner-word-check.cjs`, which is read from
`main`, never from the branch it judges:

- a diff that touches no customer-facing file: **green**, nothing to do;
- a diff that does, with a decision recorded for **that exact commit** at
  `.github/owner-approvals/<pr>.json` on `main`: **green**;
- a diff that does, with no decision: **red**, and the merge endpoint refuses it.

The record binds to the head sha, so a new push invalidates it and the check goes
red again until someone records a decision for the new diff. The record travels as
its own pull request, which means writing a decision is as hard as making the
change it authorises.

A draft pull request does not get the check, and a draft cannot merge anyway.
Marking it ready publishes the check.

## Pushing a branch from an agent sandbox (2027-01-02)

An agent sandbox has no git credential: `git push` answers
`could not read Username for 'https://github.com'`. The token is in the vault, and
it reaches the shell as a file, never as output:

```bash
tools vault write-file --key password \
  --name "GitHub fine-grained token - Sierra-Estates repo only (contents, pull requests, workflows)" \
  --return-channel app_chat
# → {"path": "/home/sandbox/.vault/<entry>/password"}   (mode 0600)

TOKEN="$(cat /home/sandbox/.vault/<entry>/password)"
git push "https://x-access-token:${TOKEN}@github.com/afawzy886619888866-cloud/Sierra-Estates.git" \
  <branch>:<branch>
```

Never print the token, echo it, or put it in a remote URL that gets saved, a log,
a patch or a pull request body. Use the URL inline for the one push, and delete the
vault file when the lane is done. Two lanes lost time to this on 2026-01-02; this
paragraph is so the third does not.

Do not clone the whole tree into a sandbox to work: it takes minutes per directory.
Fetch the tarball once and extract only the paths the work reads.
