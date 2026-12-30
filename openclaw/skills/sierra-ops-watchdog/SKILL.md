---
name: sierra-ops-watchdog
description: OpenClaw COO Role 1 — monitors WF-1, R2, OpenWA, and closed-loop agent_jobs with 2x auto-retry and line-2 CEO escalation.
tier: fast
channel: line-2
handler: apps/sierra-estates-realty/lib/openclaw/skills/sierra-ops-watchdog.ts
---

# Sierra Ops Watchdog (`sierra-ops-watchdog`)

- **Model Tier:** `fast` (Gemini 2.5 Flash or Bedrock Haiku/Nova).
- **Closed-Loop Table:** `public.agent_jobs` (`attempts`, `max_attempts=2`, `proof_of_execution`).
- **Behavior:** Probes WF-1, R2, OpenWA, and pending/failed `agent_jobs`, retries up to 2x, verifies proof before `verified_done`, and escalates exact blockers to Ahmed Fawzy on `line-2`.
- **Memory Scope:** Writes daily digests to `public.unified_memory` under `ceo_briefings`.
