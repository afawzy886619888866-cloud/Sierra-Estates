#!/usr/bin/env node
/**
 * Sierra Estates — the executor for the local agent runner.
 *
 * This is what `AGENT_EXEC_COMMAND` points at. It reads one task as JSON on
 * stdin (the shape /api/local/agent/claim returns), produces a real answer, and
 * prints it on stdout. The runner then posts that text back to
 * /api/local/agent/result.
 *
 * Why it exists rather than calling the repo's own task runner:
 * `scripts/openclaw-task-runner.ts` is the documented OpenClaw entry point, but
 * it delegates to VertexAgent, which constructs `GoogleGenAI({ vertexai: true,
 * project, location })` — Google Cloud Vertex AI with Application Default
 * Credentials. A machine with a Gemini API key but no GCP project cannot use
 * that path; it fails on auth. So this executor uses the credential the project
 * actually has (a Gemini API key) and falls back to a local Ollama if one is
 * running.
 *
 * It is deliberately narrow: one prompt in, one answer out. It never invents an
 * answer. With no credential and no local model it exits non-zero with the
 * precise reason, which the runner reports as a failed task.
 *
 *   node scripts/local/openclaw-exec.mjs            # reads one task from stdin
 *   echo '{"name":"Test","notes":"Say hello"}' | node scripts/local/openclaw-exec.mjs
 *   node scripts/local/openclaw-exec.mjs --check    # report which backend is available
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');

/** Load KEY=VALUE pairs from a file without printing any of them. */
function loadEnv(path) {
  if (!existsSync(path)) return false;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    if (m[1] in process.env) continue;
    process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return true;
}

loadEnv(join(HERE, '.env.bridge'));
loadEnv(join(REPO, 'apps', 'sierra-estates-realty', '.env.local'));

const GEMINI_KEY =
  (process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_AI_API_KEY ||
    process.env.GOOGLE_GENAI_API_KEY ||
    '').trim();
const GEMINI_MODEL = (process.env.AGENT_MODEL || 'gemini-2.5-flash').trim();
const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
const OLLAMA_MODEL = (process.env.OLLAMA_MODEL || 'llama3.1').trim();

/** The OpenClaw persona, straight from the repo, so the agent behaves as itself. */
function persona() {
  const path = join(REPO, 'packages', 'agents-core', 'src', 'openclaw.md');
  try {
    return readFileSync(path, 'utf8')
      .replace(/^---[\s\S]*?---\s*/, '')
      .trim();
  } catch {
    return 'You are OpenClaw, the data and owner-relations specialist for Sierra Estates Realty.';
  }
}

function buildPrompt(task) {
  const parts = [
    'You are working one task from the Sierra Estates admin task board. Answer with the work product itself — no preamble.',
    '',
    `TASK: ${task.name || task.title || '(untitled)'}`,
  ];
  if (task.notes) parts.push('', `CONTEXT: ${String(task.notes).slice(0, 4_000)}`);
  if (task.instructions) parts.push('', `INSTRUCTIONS: ${String(task.instructions).slice(0, 2_000)}`);
  if (task.priority) parts.push('', `PRIORITY: ${task.priority}`);
  if (task.dueAt) parts.push(`DUE: ${task.dueAt}`);
  return parts.join('\n');
}

async function askGemini(prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: persona() }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 2_048 },
    }),
    signal: AbortSignal.timeout(120_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message || `HTTP ${res.status}`;
    throw new Error(`gemini: ${msg}`);
  }
  const text = body?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!text.trim()) throw new Error('gemini returned an empty answer');
  return text.trim();
}

async function askOllama(prompt) {
  const res = await fetch(`${OLLAMA_URL}/api/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: OLLAMA_MODEL,
      system: persona(),
      prompt,
      stream: false,
      options: { temperature: 0.4 },
    }),
    signal: AbortSignal.timeout(180_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`ollama: ${body?.error || `HTTP ${res.status}`}`);
  const text = String(body?.response || '').trim();
  if (!text) throw new Error('ollama returned an empty answer');
  return text;
}

async function ollamaReachable() {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(2_000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));

  if (args.has('--check')) {
    const ollama = await ollamaReachable();
    console.log('gemini key :', GEMINI_KEY ? `configured (${GEMINI_MODEL})` : 'not configured');
    console.log('ollama     :', ollama ? `reachable at ${OLLAMA_URL} (${OLLAMA_MODEL})` : 'not reachable');
    console.log('backend    :', GEMINI_KEY ? 'gemini' : ollama ? 'ollama' : 'NONE — tasks would be reported as failed');
    process.exit(GEMINI_KEY || ollama ? 0 : 1);
  }

  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let task = {};
  try {
    task = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    task = { name: raw.trim().slice(0, 200), notes: raw.trim() };
  }

  const prompt = buildPrompt(task);

  if (GEMINI_KEY) {
    process.stdout.write(await askGemini(prompt));
    return;
  }
  if (await ollamaReachable()) {
    process.stdout.write(await askOllama(prompt));
    return;
  }
  console.error(
    'no model backend: set GEMINI_API_KEY (or GOOGLE_AI_API_KEY) in scripts/local/.env.bridge, or run a local Ollama',
  );
  process.exit(2);
}

main().catch((err) => {
  console.error(err?.message || String(err));
  process.exit(1);
});
