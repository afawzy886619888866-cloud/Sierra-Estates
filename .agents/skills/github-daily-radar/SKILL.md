---
name: github-daily-radar
description: Run and maintain Sierra Estates' $0 Daily GitHub Radar (scripts/ops/github-daily-radar.mjs + /api/cron/idle-self-improve) to discover permissively licensed open-source tools, RAG/pgvector upgrades, Cloudflare/Next.js optimizations, and agent skills without adding paid SaaS.
---

# Daily GitHub Radar (`$0` OSS Discovery) · Sierra Estates

Use this skill when running, extending, or consuming Sierra Estates' automated GitHub open-source radar in the Unified Brain (`unified_memory`) and Admin Control Room.

## How the Radar Works

1. **Daily Scheduled Execution (`$0`):**
   - Local runner (`workflows/runner.js` slug `github-daily-radar`, daily `06:00 Africa/Cairo`) executes [`scripts/ops/github-daily-radar.mjs`](../../../scripts/ops/github-daily-radar.mjs).
   - Remote/on-demand endpoint `/api/cron/idle-self-improve` also refreshes radar entries alongside the DeepSeek + RAG evaluation harness.
2. **Strict License & Zero-Cost Filter:**
   - Only surfaces repositories with permissive free licenses (`MIT`, `Apache-2.0`, `BSD-3-Clause`, `BSD-2-Clause`, `ISC`).
   - Focuses on 4 Sierra pillars: Cloudflare Workers / OpenNext, Supabase pgvector Hybrid RAG + Evaluation, AI Agent Skills / MCP / Shared Memory, and Arabic PropTech / WhatsApp automation.
   - Never fabricates repositories or star counts — reports honest HTTP/rate-limit errors if GitHub API is unreachable.
3. **Unified Brain Persistence ("One Big Brain"):**
   - Writes `.state/github-daily-radar-latest.json` locally and upserts into Supabase `public.unified_memory` (`id: harness-engineer:github_daily_radar_latest`, `category: github_radar`, 7-day TTL).
   - Readable via `MemoryService.getLatestGithubRadar()`, `/api/memory/brain?action=github_radar`, and automatically injected into `/api/openclaw-terminal` grounding context.
4. **Verification Command:**
   - Run `node scripts/ops/github-daily-radar.mjs --dry-run` for offline-safe local cache generation, or without flags to sync to Supabase `unified_memory`.
