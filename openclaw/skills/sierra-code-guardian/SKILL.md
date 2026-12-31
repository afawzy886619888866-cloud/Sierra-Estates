---
name: sierra-code-guardian
description: OpenClaw COO heavy-tier code guardian — enforces zero secret/session staging, frontend freeze compliance, and Owner_Phone firewall safety.
tier: heavy
channel: internal
handler: apps/sierra-estates-realty/lib/openclaw/skills/sierra-code-guardian.ts
---

# Sierra Code Guardian (`sierra-code-guardian`)

- **Model Tier:** `heavy` (AWS Bedrock Claude Sonnet when AWS credentials are configured; automatic fallback to Gemini Pro).
- **Guards:** Rejects `.env*`, WhatsApp sessions, keys, frozen frontend CSS/UI edits, and any raw `Owner_Phone` exposure.
