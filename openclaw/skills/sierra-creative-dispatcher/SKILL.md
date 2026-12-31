---
name: sierra-creative-dispatcher
description: Dispatches brochure, teaser, and media-pack creative jobs into closed-loop agent_jobs with strict public contact branding and zero Owner_Phone leaks.
tier: fast
channel: internal
handler: apps/sierra-estates-realty/lib/openclaw/skills/sierra-creative-dispatcher.ts
---

# Sierra Creative Dispatcher (`sierra-creative-dispatcher`)

- **Model Tier:** `fast`.
- **Execution:** Enqueues creative tasks into `public.agent_jobs` (`max_attempts=2`) after stripping all owner PII via `applyDirectOwnerFirewall`.
- **Public Contact:** Always stamps `+20 113 389 2192` and `sierra-estates.net`.
