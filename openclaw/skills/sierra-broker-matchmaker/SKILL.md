---
name: sierra-broker-matchmaker
description: OpenClaw COO Role 4 — B2B broker matchmaker for the Official WhatsApp Broker Group with BROKER_MATCH_MODE toggle and Strict Direct Owner Firewall.
tier: fast
channel: broker-group
group_url: https://chat.whatsapp.com/D6AExC2APpoArzhYkmns5i
handler: apps/sierra-estates-realty/lib/openclaw/skills/sierra-broker-matchmaker.ts
---

# Sierra B2B Broker Matchmaker (`sierra-broker-matchmaker`)

- **Model Tier:** `fast` (Gemini 2.5 Flash / Bedrock Haiku/Nova).
- **Mode Toggle:** `BROKER_MATCH_MODE` defaults to `free_growth`; switchable to `referral_10pct` for 10% co-broke deal referral tracking.
- **Strict Direct Owner Firewall:** Whenever a matched unit is `Direct Owner` (or ambiguous), NEVER expose `Owner_Phone`, owner name, or direct contact — redact completely and route exclusively to Ahmed Fawzy (`+20 113 389 2192`). Peer-to-peer intro is allowed ONLY when both sides are verified Brokers.
