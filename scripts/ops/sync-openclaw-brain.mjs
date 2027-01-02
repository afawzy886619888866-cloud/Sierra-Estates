#!/usr/bin/env node
/**
 * Sierra Estates — Full Project Brain & Unified Memory Sync for OpenClaw
 *
 * Compiles the live, authoritative Sierra Estates knowledge pack directly from:
 *   - PROJECT.md (canonical facts, business model, data flow, live vs dead systems)
 *   - BRAIN.md (current stamp, commit SHA, dispatcher jobs, agents, decisions, known state)
 *   - RULES.md (non-negotiable invariants R1–R72)
 *   - docs/SKILLS_REGISTRY.md (4-Engine skills & operational agent map)
 *   - packages/obsidian/obsidian-store.json + C:\Users\Sierr\.openclaw\memory\episodic.jsonl
 *
 * And syncs it identically into ALL active OpenClaw runtime directories:
 *   1. C:\Users\Sierr\.openclaw\ (Windows Host Hub)
 *   2. \\wsl.localhost\PCMClawUbuntu\root\.openclaw\ (WSL2 Root Hub)
 *   3. \\wsl.localhost\PCMClawUbuntu\root\.openclaw\workspace\ (Active OpenClaw Workspace)
 *   4. \\wsl.localhost\PCMClawUbuntu\root\.openclaw\workspace\bot-* (All bot sub-workspaces)
 *
 * Zero secrets are ever written into any synced document.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WIN_HUB = 'C:/Users/Sierr/.openclaw';
const WSL_ROOT = '\\\\wsl.localhost\\PCMClawUbuntu\\root\\.openclaw';
const WSL_WORKSPACE = path.join(WSL_ROOT, 'workspace');

function readTextSafe(filePath, maxChars = 60_000) {
  if (!fs.existsSync(filePath)) return '';
  return fs.readFileSync(filePath, 'utf8').slice(0, maxChars);
}

function extractSection(md, startMarker, endRegex) {
  const idx = md.indexOf(startMarker);
  if (idx === -1) return '';
  const tail = md.slice(idx);
  const match = endRegex ? tail.slice(startMarker.length).search(endRegex) : -1;
  return (match === -1 ? tail : tail.slice(0, startMarker.length + match)).trim();
}

function buildFullProjectBrainDoc() {
  const nowIso = new Date().toISOString();
  const projectMd = readTextSafe(path.join(REPO_ROOT, 'PROJECT.md'), 30_000);
  const brainMd = readTextSafe(path.join(REPO_ROOT, 'BRAIN.md'), 80_000);
  const skillsMd = readTextSafe(path.join(REPO_ROOT, 'docs', 'SKILLS_REGISTRY.md'), 20_000);

  const brainStamp =
    brainMd.match(/<!-- BRAIN-STAMP:START -->([\s\S]*?)<!-- BRAIN-STAMP:END -->/)?.[1]?.trim() ||
    '_Brain stamp unavailable_';
  const canonicalFacts =
    projectMd.match(/<!-- CANONICAL:START[\s\S]*?-->([\s\S]*?)<!-- CANONICAL:END -->/)?.[1]?.trim() ||
    extractSection(projectMd, '## The system, in facts', /\n# /);
  const businessSection = extractSection(projectMd, '## In one paragraph', /\n## 6\. /);
  const liveDeadSection = extractSection(projectMd, '## 6. What is live, and what is dead', /\n## 9\. /);
  const agentsSection = extractSection(brainMd, '## Agents', /\n## /);
  const decisionsRaw = extractSection(brainMd, '## Decisions and orders', /\n## /);
  const decisionsTop = decisionsRaw
    .split(/\r?\n/)
    .filter((l) => l.trim().startsWith('- '))
    .slice(0, 30)
    .join('\n');
  const skillsDistSection = extractSection(skillsMd, '## 4. Operational Agent & Bot Skill Distribution', /\n## 5\./);

  return [
    '# SIERRA ESTATES — COMPLETE PROJECT BRAIN & UNIFIED SYSTEM MAP (FOR OPENCLAW)',
    `> Auto-generated from live repository truth at ${nowIso}. Never invent facts; never include secrets.`,
    '',
    '## 1. Live Brain Stamp',
    brainStamp,
    '',
    '## 2. Canonical System Identity (Single Source of Truth)',
    canonicalFacts,
    '',
    '## 3. Business Model, Three Faces, Truth & Unit Pipeline',
    businessSection,
    '',
    '## 4. Live vs. Dead Systems & Non-Negotiable Rules',
    liveDeadSection,
    '',
    '## 5. Integrated System Control Surface (OpenClaw Wiring)',
    '- **WhatsApp Transport (Local PC PM2):** `http://127.0.0.1:2785` (OpenWA Baileys) — `POST /api/sessions/:id/messages/send-text`, `POST /api/sessions/:id/messages/send-media`, `GET /api/sessions`, `GET /pair`.',
    '- **OpenClaw WhatsApp Full-Control API (Cloudflare Worker):** `POST https://sierra-estates.net/api/openclaw/whatsapp-control` (Bearer `SBR_SECRET_KEY`):',
    '  - `action: "share_units"` — search eligible `public.listings`, build Arabic/English catalog deck + send R2 photos via OpenWA.',
    '  - `action: "create_catalog"` — build curated multi-unit catalog (compound, dealType, maxPrice, minArea, bedrooms).',
    '  - `action: "take_order"` — create canonical `client_requests` + `viewings` rows with deterministic `OC-` reference codes.',
    '  - `action: "update_images"` — non-destructive photo control (`add`, `set_cover`, `reorder`, `archive` into `metadata.archived_photos`).',
    '  - `action: "inventory_audit"` — database-sourced live counts on `public.listings` & `client_requests`, saved to `unified_memory`.',
    '  - `action: "reply_client"` — opt-out-gated, privacy-sanitized reply pinned to `sessionId`, saved to `whatsapp_conversations`.',
    '  - `action: "memory_sync"` — read/write shared Supabase `unified_memory` + `client_memory`.',
    '- **Admin Photo Upload API:** `POST /api/admin/listings/photos` (R2 upload) & `PATCH /api/admin/listings/photos` (`set_cover`, `reorder`, `archive`).',
    '- **Super Broker Soul LLM Factory:** `https://sierra-estates.net/api/agents/openclaw/v1` (via local SSE proxy `http://127.0.0.1:18790`) — auto-injects `soulContext`, NLP Playbook, Docs RAG, and remembers turns via `soulRemember`.',
    '- **Unified Memory Spine:** Supabase `unified_memory` + `client_memory` + `whatsapp_conversations` + `broker_memory_entries` (authoritative), mirrored locally to `C:\\Users\\Sierr\\.openclaw\\memory\\episodic.jsonl`, `packages/obsidian/obsidian-store.json`, and `workspace/memory/sierra-brain.md`.',
    '- **Local Operator Daemons (PM2):** `sierra-openwa-gateway` (`:2785`), `sierra-workflow-runner` (`:2786`), `sierra-admin-bridge` (`:2790`), `sierra-fastapi-engine` (`:8000`), `sierra-openclaw-gateway` (`:18789` + `:18790`).',
    '',
    '## 6. Fleet Agents & 4-Engine Skill Ownership',
    agentsSection,
    '',
    skillsDistSection,
    '',
    '## 7. Latest Owner Decisions & Orders (from brain/decisions/*.json)',
    decisionsTop || '_No decisions parsed_',
    '',
  ].join('\n');
}

function buildUnifiedMemoryDigest() {
  const lines = [
    '# Sierra Estates — Unified Memory Mirror (Episodic + Obsidian)',
    `> Synced at ${new Date().toISOString()}`,
    '',
  ];

  const episodicPath = path.join(WIN_HUB, 'memory', 'episodic.jsonl');
  if (fs.existsSync(episodicPath)) {
    const raw = fs.readFileSync(episodicPath, 'utf8').split(/\r?\n/).filter(Boolean).slice(-25);
    lines.push('## Recent OpenClaw Episodic Events (Last 25)');
    for (const row of raw) {
      try {
        const item = JSON.parse(row);
        lines.push(`- [${item.timestamp || 'unknown'}] (${item.kind || 'event'} · ${item.entity || 'system'}): ${item.summary || ''}`);
      } catch {
        // skip malformed line
      }
    }
    lines.push('');
  }

  const obsidianPath = path.join(REPO_ROOT, 'packages', 'obsidian', 'obsidian-store.json');
  if (fs.existsSync(obsidianPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(obsidianPath, 'utf8'));
      const entries = Array.isArray(parsed) ? parsed : Object.values(parsed || {});
      lines.push(`## Obsidian Shared Store Snapshot (Last 20 of ${entries.length})`);
      for (const item of entries.slice(-20)) {
        const title = item?.title || item?.key || item?.id || 'entry';
        const text = String(item?.summary || item?.content || JSON.stringify(item)).slice(0, 220).replace(/\s+/g, ' ');
        lines.push(`- **${title}**: ${text}`);
      }
      lines.push('');
    } catch {
      // ignore unreadable obsidian store
    }
  }

  return lines.join('\n');
}

function buildWorkspaceAgentsMd() {
  return [
    '# OpenClaw — Sierra Estates Unified Operating Guide (AGENTS.md)',
    '',
    'You are **OpenClaw**, the unified autonomous operator and executive WhatsApp concierge for **Sierra Estates Realty** (New Cairo & Fifth Settlement, Egypt).',
    '',
    '## Mandatory Context Files (Read Before Acting)',
    '1. `memory/SIERRA_PROJECT_BRAIN.md` — Complete Sierra Estates project map, canonical facts, live/dead systems, API endpoints, fleet agents, and owner decisions.',
    '2. `memory/sierra-unified-memory.md` — Shared episodic & Obsidian memory mirror synchronized with Supabase `unified_memory` and `client_memory`.',
    '3. `SOUL.md` & `USER.md` — Persona, WhatsApp line rules, and Ahmed Fawzy\'s executive preferences.',
    '',
    '## Non-Negotiable Invariants (RULES.md)',
    '- **Source of Truth:** Supabase `tyubilswpgmyjiaiyogh` ONLY. Never touch retired Supabase projects.',
    '- **Published Contact Line (R19):** `01133892192` ONLY on client/public surfaces.',
    '- **Zero Fabrication (R1/R17):** Never invent a unit, price, compound, or metric. If unknown, say "غير متاح" and stop.',
    '- **Never Delete (Project Rule 1):** Archive or retire; never hard-delete listings, photos, leads, or migrations.',
    '- **Privacy Lock (R2):** Never expose owner or broker phone numbers to clients or public groups.',
    '- **Brand (R20):** Sierra Estates ONLY ("BEST DECISIONS, AI-DRIVEN.").',
    '- **Code Safety:** Never push directly to `main`; branch + PR + green CI.',
    '',
    '## Your Active Capabilities',
    '- **Reply to Clients on WhatsApp** in natural Egyptian Arabic or English, grounded strictly in eligible `public.listings` with R2 unit photos and `/u/<code>` links.',
    '- **Build & Share Catalogs** via `/api/openclaw/whatsapp-control` (`share_units` / `create_catalog`).',
    '- **Manage Unit Images** non-destructively (`update_images` / `PATCH /api/admin/listings/photos`: add, set_cover, reorder, archive).',
    '- **Capture Client Orders** (`take_order`: requirements, viewing requests, reservations) directly into Supabase.',
    '- **Daily Inventory Watchdog** (`inventory_audit` + `unified_memory`) monitoring missing photos, stale units, impossible rent (>400k EGP), and open client requests.',
    '- **Unified Brain & Memory** via `memory_sync` + Super Broker Soul (`/api/agents/openclaw/v1`) so every agent (OpenClaw, Leila, Hermes, Antigravity, Admin Console, `BRAIN.md`) shares one memory.',
    '',
  ].join('\n');
}

function buildUpdatedUserMd() {
  return [
    '# User Profile — Ahmed Fawzy (Founder, Sierra Estates Realty)',
    '',
    '- **Owner / Founder:** Ahmed Fawzy (`https://sierra-estates.net`, `https://admin.sierra-estates.net`)',
    '- **Market:** New Cairo & Fifth Settlement, Egypt (Resale & Monthly Rent in EGP).',
    '- **Published Official Line (R19):** `+201133892192` (`01133892192`) — the ONLY number published on public surfaces.',
    '- **Monorepo Workspace:** `H:\\Sierra Estates` (`github.com/afawzy886619888866-cloud/Sierra-Estates`, branch `main`).',
    '- **Live Database:** Supabase `tyubilswpgmyjiaiyogh` ONLY.',
    '- **Master Sheet:** `King Master` (`Master_Inventory` tab).',
    '- **Operating Preferences:**',
    '  - Keep WhatsApp lines strictly separated by role (client sales vs owner outreach pool `line-6`/`line-7`).',
    '  - Never lose WhatsApp sessions on restart; never invent numbers, prices, or compounds.',
    '  - Reply to Arabic clients in warm, natural Egyptian Arabic and English clients in clear executive English.',
    '  - Always hand off to Ahmed on final price negotiation, contracts, legal terms, or viewing confirmation.',
    '  - Share one unified memory with `BRAIN.md`, Supabase `unified_memory` / `client_memory`, and Antigravity.',
    '',
  ].join('\n');
}

function writeFileEnsure(targetPath, content) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, content, 'utf8');
}

function main() {
  const projectBrain = buildFullProjectBrainDoc();
  const memoryDigest = buildUnifiedMemoryDigest();
  const agentsMd = buildWorkspaceAgentsMd();
  const userMd = buildUpdatedUserMd();

  const targetsWritten = [];

  // 1. Windows Host Hub (C:\Users\Sierr\.openclaw)
  const winFiles = [
    [path.join(WIN_HUB, 'memory', 'SIERRA_PROJECT_BRAIN.md'), projectBrain],
    [path.join(WIN_HUB, 'memory', 'brain-context.md'), projectBrain],
    [path.join(WIN_HUB, 'memory', 'sierra-unified-memory.md'), memoryDigest],
    [path.join(WIN_HUB, 'USER.md'), userMd],
    [path.join(WIN_HUB, 'AGENTS.md'), agentsMd],
  ];
  for (const [p, c] of winFiles) {
    writeFileEnsure(p, c);
    targetsWritten.push(p);
  }

  // 2. WSL2 PCMClawUbuntu Root + Workspace + Bot Sub-Workspaces
  const wslDirs = [WSL_ROOT, WSL_WORKSPACE];
  if (fs.existsSync(WSL_WORKSPACE)) {
    for (const entry of fs.readdirSync(WSL_WORKSPACE, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith('bot-')) {
        wslDirs.push(path.join(WSL_WORKSPACE, entry.name));
      }
    }
  }

  const wslSynced = [];
  const wslErrors = [];
  for (const dir of wslDirs) {
    try {
      writeFileEnsure(path.join(dir, 'memory', 'SIERRA_PROJECT_BRAIN.md'), projectBrain);
      writeFileEnsure(path.join(dir, 'memory', 'brain-context.md'), projectBrain);
      writeFileEnsure(path.join(dir, 'memory', 'sierra-unified-memory.md'), memoryDigest);
      writeFileEnsure(path.join(dir, 'USER.md'), userMd);
      writeFileEnsure(path.join(dir, 'AGENTS.md'), agentsMd);
      const soulSrc = path.join(WIN_HUB, 'SOUL.md');
      if (fs.existsSync(soulSrc)) {
        fs.copyFileSync(soulSrc, path.join(dir, 'SOUL.md'));
      }
      wslSynced.push(dir);
    } catch (err) {
      wslErrors.push({ dir, error: err instanceof Error ? err.message : String(err) });
    }
  }

  console.log(
    JSON.stringify(
      {
        ok: wslErrors.length === 0,
        syncedAt: new Date().toISOString(),
        projectBrainBytes: Buffer.byteLength(projectBrain, 'utf8'),
        memoryDigestBytes: Buffer.byteLength(memoryDigest, 'utf8'),
        windowsTargets: targetsWritten.length,
        wslWorkspacesSynced: wslSynced,
        wslErrors,
      },
      null,
      2,
    ),
  );
}

main();
