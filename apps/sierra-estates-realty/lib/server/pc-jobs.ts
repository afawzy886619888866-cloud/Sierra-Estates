/**
 * THE PC JOB ALLOWLIST — what the owner's PC is allowed to run, and nothing else.
 *
 * WHY THIS FILE EXISTS (2026-12-23). He asked for PowerShell on the admin page
 * so work could happen on his Windows PC while he is away. A page that runs a
 * shell on that machine is not a barrier between the internet and the machine,
 * however good the password is. So the console he sees writes a job into the
 * queue, his PC pulls it, and this file is the whole of what it may pull.
 *
 * Three rules, and they are the reason this is a list and not a text box:
 *
 *   1. A line he types must match an entry here EXACTLY (after trimming and
 *      collapsing spaces). There is no prefix matching, no globbing, no
 *      interpolation and no "close enough". Anything else is refused before it
 *      is queued, with the list of what is allowed.
 *   2. The executable and its arguments live here, not in the queue row. The
 *      queue carries a key; the key is resolved to a fixed argv on the PC. A
 *      row written by hand with an invented key is refused by the PC.
 *   3. Nothing goes through a shell. The PC spawns the executable with an argv
 *      array and `shell: false`, so `;`, `&&`, `|` and backticks are not syntax
 *      there — they are just characters that never reach a command.
 *
 * The PC holds a copy of this list at scripts/local/pc-jobs.allowlist.json and
 * refuses anything it does not hold, so the machine's answer does not depend on
 * the site being reachable or honest. A test pins the two copies together
 * (__tests__/pc-jobs-allowlist.test.ts): drift is a failing build, not a
 * surprise on his desk.
 *
 * Adding a command is a code change with a review, on purpose.
 */

/** How much of stdout/stderr is kept. The rest is cut and the row says so. */
export const PC_JOB_OUTPUT_CAP = 20_000;

/** A line longer than this is not one of ours. */
export const PC_JOB_MAX_LINE_LENGTH = 160;

export type PcJobExe = 'node' | 'powershell' | 'docker';

export interface PcJobCopy {
  en: string;
  ar: string;
}

export interface PcJobSpec {
  /** Stable key: what the queue row carries and the PC resolves. */
  key: string;
  /** The line he types. Canonical form; aliases are matched too. */
  line: string;
  aliases?: string[];
  label: PcJobCopy;
  description: PcJobCopy;
  /** Which executable. The PC maps this to node.exe / powershell.exe / docker. */
  exe: PcJobExe;
  /** Fixed argv. Never contains anything the caller typed. */
  args: string[];
  /** Working directory relative to the repo root. Default: the repo root. */
  cwd?: string;
  /** Killed after this long, and the job is recorded as timed out. */
  timeoutMs: number;
  /** Read-only means it reports and changes nothing — safe to run any time. */
  readOnly: boolean;
}

/**
 * The list. Narrow on purpose: the sync scripts, the station start and stop,
 * the env-file setup, and a read-only diagnostic set. No git, no deploy, no
 * arbitrary PowerShell, no package installs.
 */
export const PC_JOBS: readonly PcJobSpec[] = [
  // ── The sync scripts ─────────────────────────────────────────────────────
  {
    key: 'sync-units',
    line: 'sync units',
    label: { en: 'Sync units', ar: 'مزامنة الوحدات' },
    description: {
      en: 'Sheet → Supabase units sync (workflow 08). Reads the inventory sheet and upserts listings.',
      ar: 'مزامنة الوحدات من الشيت للسوبابيز (ووركفلو 08).',
    },
    exe: 'node',
    args: ['workflows/08-units-sync/sync.js'],
    cwd: 'workflows/08-units-sync',
    timeoutMs: 25 * 60_000,
    readOnly: false,
  },
  {
    key: 'sync-sheets',
    line: 'sync sheets',
    label: { en: 'Sync sheets', ar: 'مزامنة الشيتات' },
    description: {
      en: 'Supabase ↔ Master sheet two-way sync (workflow 14).',
      ar: 'مزامنة الاتجاهين بين السوبابيز وشيت الماستر (ووركفلو 14).',
    },
    exe: 'node',
    args: ['workflows/14-sheets-supabase-sync/sync.js'],
    cwd: 'workflows/14-sheets-supabase-sync',
    timeoutMs: 25 * 60_000,
    readOnly: false,
  },
  {
    key: 'sync-phone',
    line: 'sync phone',
    label: { en: 'Sync phone', ar: 'مزامنة التليفون' },
    description: {
      en: 'Pull the WhatsApp cable export from the phone (scripts/sync-phone-cable.ps1).',
      ar: 'سحب نسخة واتساب من التليفون بالكابل.',
    },
    exe: 'powershell',
    args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/sync-phone-cable.ps1'],
    timeoutMs: 30 * 60_000,
    readOnly: false,
  },
  {
    key: 'sync-obsidian',
    line: 'sync obsidian',
    label: { en: 'Sync Obsidian', ar: 'مزامنة الأوبسيديان' },
    description: {
      en: 'Sync the notes vault (scripts/sync-obsidian.ps1).',
      ar: 'مزامنة ملفات الملاحظات (أوبسيديان).',
    },
    exe: 'powershell',
    args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/sync-obsidian.ps1'],
    timeoutMs: 15 * 60_000,
    readOnly: false,
  },

  // ── The station: start and stop ──────────────────────────────────────────
  {
    key: 'station-start',
    line: 'station start',
    label: { en: 'Start the station', ar: 'تشغيل المحطة' },
    description: {
      en: 'Start the 8-line WhatsApp RAG station (docker compose, rag-station).',
      ar: 'تشغيل محطة واتساب (٨ خطوط) بالدوكر.',
    },
    exe: 'docker',
    args: ['compose', '-f', 'infra/docker-compose.rag-station.yml', 'up', '-d'],
    timeoutMs: 15 * 60_000,
    readOnly: false,
  },
  {
    key: 'station-stop',
    line: 'station stop',
    label: { en: 'Stop the station', ar: 'إيقاف المحطة' },
    description: {
      en: 'Stop the WhatsApp RAG station. The workflow runner is a separate stack.',
      ar: 'إيقاف محطة واتساب. الرانر شغّال لوحده ومش هيتأثر.',
    },
    exe: 'docker',
    args: ['compose', '-f', 'infra/docker-compose.rag-station.yml', 'down'],
    timeoutMs: 5 * 60_000,
    readOnly: false,
  },
  {
    key: 'runner-start',
    line: 'runner start',
    label: { en: 'Start the workflow runner', ar: 'تشغيل الرانر' },
    description: {
      en: 'Start the workflow control plane (docker compose, runner).',
      ar: 'تشغيل الرانر (ووركفلو كنترول) بالدوكر.',
    },
    exe: 'docker',
    args: ['compose', '-f', 'infra/docker-compose.runner.yml', 'up', '-d'],
    timeoutMs: 15 * 60_000,
    readOnly: false,
  },
  {
    key: 'runner-stop',
    line: 'runner stop',
    label: { en: 'Stop the workflow runner', ar: 'إيقاف الرانر' },
    description: {
      en: 'Stop the workflow control plane. The WhatsApp station is unaffected.',
      ar: 'إيقاف الرانر. محطة واتساب مش هتتأثر.',
    },
    exe: 'docker',
    args: ['compose', '-f', 'infra/docker-compose.runner.yml', 'down'],
    timeoutMs: 5 * 60_000,
    readOnly: false,
  },

  // ── The env files ────────────────────────────────────────────────────────
  {
    key: 'env-check',
    line: 'env check',
    label: { en: 'Check env files', ar: 'فحص ملفات الإعداد' },
    description: {
      en: 'Which env files exist and which keys are set — names only, values are never printed.',
      ar: 'بيقول أي ملفات إعداد موجودة وأنهي مفاتيح متسجلة — الأسماء بس، والقيم مش بتتطبع.',
    },
    exe: 'node',
    args: ['scripts/local/env-tool.mjs', '--check'],
    timeoutMs: 2 * 60_000,
    readOnly: true,
  },
  {
    key: 'env-init',
    line: 'env init',
    label: { en: 'Create missing env files', ar: 'تجهيز ملفات الإعداد الناقصة' },
    description: {
      en: 'Create scripts/local/.env.bridge and infra/.env from their examples if they are missing. Never overwrites, never prints a value.',
      ar: 'يعمل ملفات الإعداد الناقصة من الأمثلة. مش بيكتب فوق موجود، ومش بيطبع أي قيمة.',
    },
    exe: 'node',
    args: ['scripts/local/env-tool.mjs', '--init'],
    timeoutMs: 2 * 60_000,
    readOnly: false,
  },

  // ── Read-only diagnostics ────────────────────────────────────────────────
  {
    key: 'diag-services',
    line: 'diag services',
    label: { en: 'Diagnose services', ar: 'فحص الخدمات' },
    description: {
      en: 'Which of the local services answer right now (scripts/check-live-services.mjs).',
      ar: 'بيقول أنهي خدمات شغالة دلوقتي على الجهاز.',
    },
    exe: 'node',
    args: ['scripts/check-live-services.mjs'],
    timeoutMs: 5 * 60_000,
    readOnly: true,
  },
  {
    key: 'diag-supabase',
    line: 'diag supabase',
    label: { en: 'Diagnose Supabase', ar: 'فحص السوبابيز' },
    description: {
      en: 'Read the database connection and row counts (scripts/check-supabase-db.mjs).',
      ar: 'فحص الاتصال بقاعدة البيانات وعدد الصفوف.',
    },
    exe: 'node',
    args: ['scripts/check-supabase-db.mjs'],
    timeoutMs: 5 * 60_000,
    readOnly: true,
  },
  {
    key: 'diag-lines',
    line: 'diag lines',
    label: { en: 'Diagnose WhatsApp lines', ar: 'فحص خطوط واتساب' },
    description: {
      en: 'WhatsApp line doctor (scripts/local/wa-doctor.mjs).',
      ar: 'دكتور خطوط واتساب: بيقول كل خط واقف على إيه.',
    },
    exe: 'node',
    args: ['scripts/local/wa-doctor.mjs'],
    timeoutMs: 5 * 60_000,
    readOnly: true,
  },
  {
    key: 'diag-ports',
    line: 'diag ports',
    label: { en: 'Listening ports', ar: 'البورتات المفتوحة' },
    description: {
      en: 'Every listening port on the machine and the process that owns it.',
      ar: 'كل بورت مفتوح على الجهاز والبرنامج اللي فاتحه.',
    },
    exe: 'powershell',
    args: [
      '-NoProfile',
      '-Command',
      'Get-NetTCPConnection -State Listen | Sort-Object LocalPort | Select-Object LocalAddress,LocalPort,OwningProcess | Format-Table -AutoSize',
    ],
    timeoutMs: 2 * 60_000,
    readOnly: true,
  },
  {
    key: 'diag-disk',
    line: 'diag disk',
    label: { en: 'Disk space', ar: 'مساحة الهارد' },
    description: {
      en: 'Free and used space on every drive.',
      ar: 'المساحة الفاضية والمستخدمة على كل درايف.',
    },
    exe: 'powershell',
    args: [
      '-NoProfile',
      '-Command',
      "Get-PSDrive -PSProvider FileSystem | Select-Object Name,@{n='FreeGB';e={[math]::Round($_.Free/1GB,1)}},@{n='UsedGB';e={[math]::Round($_.Used/1GB,1)}} | Format-Table -AutoSize",
    ],
    timeoutMs: 2 * 60_000,
    readOnly: true,
  },
  {
    key: 'diag-procs',
    line: 'diag procs',
    label: { en: 'Running processes', ar: 'البرامج الشغالة' },
    description: {
      en: 'Node, Docker and cloudflared processes with their start time.',
      ar: 'برامج نود ودوكر وكلاودفلير ووقت تشغيلها.',
    },
    exe: 'powershell',
    args: [
      '-NoProfile',
      '-Command',
      "Get-Process node,docker,cloudflared -ErrorAction SilentlyContinue | Select-Object ProcessName,Id,StartTime | Format-Table -AutoSize",
    ],
    timeoutMs: 2 * 60_000,
    readOnly: true,
  },
  {
    key: 'diag-log',
    line: 'diag log',
    label: { en: 'Runner log', ar: 'لوج الرانر' },
    description: {
      en: 'The last 120 lines of the job runner log.',
      ar: 'آخر ١٢٠ سطر من لوج الرانر.',
    },
    exe: 'powershell',
    args: ['-NoProfile', '-Command', 'Get-Content -Tail 120 -Path scripts/local/.runner/job-runner.log'],
    timeoutMs: 2 * 60_000,
    readOnly: true,
  },

  // ── Hermes config: one read, one guarded write (2026-12-24) ───────────────
  // He asked for his Hermes config to be sorted out while he was away. These
  // two entries are the whole of that: one file, fixed in the script, never
  // taken from the caller. Read prints it; write replaces it from
  // config.next.yaml in the same folder after a verified timestamped backup.
  // The read output lands on the queue row and a config holds API keys, so the
  // row is the one place it persists — clear it when the work is done.
  {
    key: 'hermes-read',
    line: 'hermes read',
    label: { en: 'Read the Hermes config', ar: 'قراءة إعدادات هيرميس' },
    description: {
      en: 'Prints C:\\Users\\Sierr\\AppData\\Local\\hermes\\config.yaml. Read-only, but it holds API keys and the text lands on the queue row: clear the row when you are done.',
      ar: 'يطبع ملف إعدادات هيرميس. قراءة فقط، بس الملف فيه مفاتيح والنتيجة بتتخزن في صف الطابور: امسح الصف بعد ما تخلص.',
    },
    exe: 'powershell',
    args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/local/hermes-config.ps1', '-Read'],
    timeoutMs: 60_000,
    readOnly: true,
  },
  {
    key: 'hermes-write',
    line: 'hermes write',
    label: { en: 'Replace the Hermes config', ar: 'استبدال إعدادات هيرميس' },
    description: {
      en: 'Copies the config to a timestamped backup beside it, checks the copy, then replaces the config from config.next.yaml in the same folder. Refuses to write if the backup fails.',
      ar: 'بيعمل نسخة احتياطية بالتاريخ جانب الملف ويتأكد منها، وبعدين يستبدل الإعدادات من config.next.yaml في نفس المجلد. لو النسخة فشلت بيرفض.',
    },
    exe: 'powershell',
    args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/local/hermes-config.ps1', '-Write'],
    timeoutMs: 60_000,
    readOnly: false,
  },
] as const;

const BY_KEY = new Map(PC_JOBS.map((job) => [job.key, job]));

/** The entry for a key, or null. Used by both the API and the PC's copy check. */
export function getPcJob(key: string): PcJobSpec | null {
  return BY_KEY.get(String(key || '').trim()) ?? null;
}

/** Trim, collapse whitespace, lower-case. The only normalisation applied. */
export function normalizeJobLine(input: string): string {
  return String(input ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Characters that only mean something to a shell. They are not "sanitised" —
 * the whole line is refused, because a line containing them was never one of
 * ours, and pretending to clean it would be the start of a parser nobody asked
 * for.
 */
const SHELL_CHARS = /[;&|<>$`\\"'(){}[\]*?~!^%\n\r]/;

export interface JobLineRefusal {
  ok: false;
  error: string;
  errorAr: string;
  allowed: string[];
}

export interface JobLineAccepted {
  ok: true;
  job: PcJobSpec;
}

/**
 * Resolve what he typed to an allowlist entry, or refuse it with the reason.
 * This runs on the server BEFORE anything is queued, and again on the PC before
 * anything is spawned.
 */
export function resolveJobLine(input: string): JobLineAccepted | JobLineRefusal {
  const allowed = PC_JOBS.map((job) => job.line);
  const line = normalizeJobLine(input);

  if (!line) {
    return { ok: false, error: 'Type a command, or "help" to see what is allowed.', errorAr: 'اكتب أمر، أو "help" تشوف المسموح.', allowed };
  }
  if (line.length > PC_JOB_MAX_LINE_LENGTH) {
    return {
      ok: false,
      error: `That line is longer than ${PC_JOB_MAX_LINE_LENGTH} characters, so it is not one of ours.`,
      errorAr: 'السطر أطول من المسموح، فمش من الأوامر المعروفة.',
      allowed,
    };
  }
  if (SHELL_CHARS.test(line)) {
    return {
      ok: false,
      error: 'This box takes an allowlisted command, not a shell line. Shell characters are refused, not cleaned.',
      errorAr: 'الصندوق ده بياخد أوامر من القائمة المسموحة بس، مش سطر شل. الرموز دي مرفوضة.',
      allowed,
    };
  }
  for (const job of PC_JOBS) {
    const names = [job.line, ...(job.aliases ?? [])].map(normalizeJobLine);
    if (names.includes(line)) return { ok: true, job };
  }
  return {
    ok: false,
    error: `"${line}" is not on the allowlist. Nothing was queued and nothing ran.`,
    errorAr: `"${line}" مش في القائمة المسموحة. مفيش حاجة اتنفذت ومفيش حاجة اتحطت في الطابور.`,
    allowed,
  };
}

/**
 * The roles that may open the PC console.
 *
 * Deliberately NOT ADMIN_CONSOLE_ROLES: a manager runs the business, not a
 * shell on the owner's machine. The admin layout admits every portal role
 * (partners and viewers included), so this check is what keeps a customer
 * account out — and the API re-checks it on every call.
 */
export const PC_CONSOLE_ROLES = ['superadmin', 'admin', 'owner'] as const;

export function isPcConsoleRole(role: unknown): boolean {
  return (
    typeof role === 'string' &&
    (PC_CONSOLE_ROLES as readonly string[]).includes(role.trim().toLowerCase())
  );
}

/** The list the console prints for "help", in the order it is defined. */
export function allowlistLines(): string[] {
  return PC_JOBS.map((job) => job.line);
}
