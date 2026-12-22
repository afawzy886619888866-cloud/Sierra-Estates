# Agent and skill sources: what we took, what we rejected

On 19 December 2026 Ahmed sent eight GitHub links and asked which of them we
actually need. Seven distinct repos (hermes-agent was sent twice, with and
without `.git`). Each repo was cloned and read before any judgement; nothing
here is taken from a README's claims alone.

**Nothing in this change installs a runtime, starts a process, or adds a paid
dependency.** It adds skill files (Markdown plus small helper scripts) and the
lock entries that record where they came from. No agent gains network access or
credentials from any of it.

## Taken

| Skill | Source | Licence | Why |
| --- | --- | --- | --- |
| `test-driven-development` | `obra/superpowers` @ `522986d` | MIT | We had no TDD skill. `references/testing-patterns.md` is a checklist, not a method. |
| `systematic-debugging` | `obra/superpowers` @ `522986d` | MIT | Root-cause tracing and "find the polluter" before proposing a fix. |
| `verification-before-completion` | `obra/superpowers` @ `522986d` | MIT | Evidence before the claim. Closes the gap that produced the "green" smoke runs in `HANDOVER_CHECKPOINT.md`. |
| `writing-plans` | `obra/superpowers` @ `522986d` | MIT | Plan a multi-step change before touching code. |
| `webapp-testing` | `anthropics/skills` @ `c82f95b` | Apache 2.0 | Playwright recipes for a local dev server, including `with_server.py` and console/network capture. Needs Playwright installed to be useful; the skill itself installs nothing. |

Provenance is recorded in `config/skills-lock.json` using the same shape as the
existing `supabase` entries: `source`, `sourceType`, `skillPath`, and
`computedHash`, where the hash is sha256 of the upstream `SKILL.md` as vendored.
Each skill directory carries the upstream licence as `LICENSE`.

Two notes on behaviour, read from the sources:

- `obra/superpowers` ships an optional visual companion whose logo is loaded
  from the author's website by default and reports the Superpowers version. Its
  README documents `SUPERPOWERS_DISABLE_TELEMETRY`. We took skill files only, so
  that path does not exist in this repo.
- `webapp-testing/scripts/with_server.py` starts a server you name and waits for
  a port. It is a deliberate helper an agent runs; nothing calls it on its own.

## Rejected, with reasons

Recorded here so nobody re-opens the question in three weeks.

- **`NousResearch/hermes-agent`** (MIT) - a full self-hosted agent framework: a
  Python 3.14 + Node + pnpm + ffmpeg runtime, one gateway holding Telegram,
  Discord, Slack, WhatsApp and Signal sessions, its own cron and memory loop. We
  already run an agent gateway and a WhatsApp stack; a second gateway would
  compete for the same WhatsApp session. Every model call is a paid provider
  call. Not adopted.
- **`deepseek-ai/deepseek-harness`** (MIT) - despite the name, this is not an
  eval suite. It is `dsh`, a plugin-architecture coding-agent harness with a web
  UI, published as a developer preview that warns of breaking changes. It
  competes with Pi and OpenCode. Our `packages/deepseek-harness` is a different
  thing: an evaluation suite. Not adopted.
- **`affaan-m/ECC`** (MIT) - an installer, not content: it writes 72 agents, 329
  skills, 99 commands, hooks and rules into Claude Code, Codex and Kimi Code
  config directories. Its hooks and rules would collide with `.agents/`, and its
  private-repo GitHub App is $19/seat/month. Unrelated to our own
  `.agents/skills/ecc-memory-engine`, which is ours. Not adopted.
- **`anomalyco/opencode`** (MIT) - a full terminal coding agent, an alternative
  to Claude Code and Codex. Useful only as a second CLI on a developer machine;
  it adds nothing to this repo. Not adopted.
- **`anthropics/skills` beyond `webapp-testing`** - the document skills (`docx`,
  `xlsx`, `pdf`, `pptx`, 1.3-1.4 MB each with Python scripts and templates) and
  `mcp-builder` (171 KB) were left out. We generate documents in application
  code, and we consume MCP servers rather than author them. Revisit `mcp-builder`
  if we ever ship one.
- **`earendil-works/pi`** (MIT) - real, and it is the "Pi" Ahmed asked about
  earlier. Pi's own README names OpenClaw as a real-world integration built on
  Pi, which fits OpenClaw running on his PC; OpenClaw's own README describes
  swappable harness plugins without naming Pi, so treat that link as Pi's claim.
  It is a coding-agent CLI for a developer machine (Node 22.19+), not something
  this repo can depend on. Not adopted; a candidate for his PC only.
