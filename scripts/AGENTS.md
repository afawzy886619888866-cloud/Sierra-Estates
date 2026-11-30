# scripts/ — Agent Guide

Repo-wide rules live in the root `AGENTS.md`. Read that first.

- Scripts are one-off operations and pipelines, not app code. Reuse the helpers already in this folder; prefer `tsx`.
- Any script that writes to Supabase, Sheets, Telegram or WhatsApp must report failure honestly (`ok:false` + the error) and must never fabricate records.
- Do not add anything that needs a local server on a fixed port.
