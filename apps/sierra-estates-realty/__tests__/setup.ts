// Jest setup — canonical mocks for Supabase and external services
if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://gaxfqcietzoonlmatiot.supabase.co';
}
if (!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
}
// FORCE the filtered service-key placeholder, unconditionally. CI
// (.github/workflows/ci.yml) exports placeholder
// credentials so the presence-only backend-policy gate passes. Any value
// other than the exact literals OwnerListingIntakeService.usableEnv() filters
// builds a REAL Supabase client inside jest — intake tests then attempt real
<<<<<<< HEAD
// network calls and fail closed ("TypeError: fetch failed") in the CI
=======
// network calls and fail closed ("TypeError: fetch failed") in the production
>>>>>>> origin/backup/vercel-removal-wip-20261128
// build container. Overwriting here keeps every suite hermetic regardless of
// what the wrapper exported; suites that manage their own env do so on top.
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';

// Neutralize Next.js `server-only` guard so server modules can be unit-tested
// under the jest node environment (outside the Next server runtime).
jest.mock('server-only', () => ({}));

// Keep pino-pretty's thread-stream worker from keeping Jest workers alive.
jest.mock('pino', () => {
  const logger = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  };
  return { __esModule: true, default: jest.fn(() => logger) };
});

// Mock heavy services
jest.mock('@/lib/services/orchestrator');
jest.mock('@/lib/services/profiling-service');
jest.mock('@/lib/services/matching-engine');
jest.mock('@/lib/services/legal-brain');
jest.mock('@/lib/services/sales-engine');
jest.mock('@/lib/services/closing-engine');

// Global test timeout. 10s flaked under CI's maxWorkers=2 load when the suite
// grew past ~190 files (broker-saved-views + supabase-firebase-compat hit it
// while passing in 1-2s locally) — 20s keeps headroom without masking hangs.
jest.setTimeout(20000);

// Suppress console noise from intentional error-path tests and function logs
beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

// M1 hardening: guarded routes verify x-sbr-secret-key against
// SBR_SECRET_KEY captured at route-module load. Suites that need it absent
// (fail-closed contract tests) delete/override this in their own scopes.
process.env.SBR_SECRET_KEY = 'test-sbr-secret';
