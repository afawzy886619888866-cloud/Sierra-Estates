---
name: sierra-ceo-analyst
description: OpenClaw COO Role 3 & executive strategist — runs inventory quality audits across King Master + Drive + R2 and persists CEO briefings to unified_memory.
tier: heavy
channel: line-2
handler: apps/sierra-estates-realty/lib/openclaw/skills/sierra-ceo-analyst.ts
---

# Sierra CEO Analyst (`sierra-ceo-analyst`)

- **Model Tier:** `heavy` (Bedrock Sonnet / Gemini Pro fallback).
- **Audit Scope:** Flags missing photos, R32 price anomalies, non-canonical phones, and `Pending Verification` units across `King Master` + Drive + R2.
- **Memory Scope:** Persists executive reports to `public.unified_memory` under `ceo_briefings`.
