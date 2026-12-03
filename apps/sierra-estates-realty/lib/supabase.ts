import { getSupabaseAdmin } from './db-stub';

export interface StubSession {
  access_token: string;
  user: {
    id: string;
    email?: string;
    app_metadata?: Record<string, unknown>;
    user_metadata?: { full_name?: string };
  };
}

export const supabase = {
  ...getSupabaseAdmin(),
  auth: {
    getSession: async () => ({
      data: { session: null as StubSession | null },
      error: null as Error | null,
    }),
    onAuthStateChange: (
      _cb: (_event: string, _session: StubSession | null) => void,
    ) => ({
      data: { subscription: { unsubscribe: () => {} } },
    }),
    signInWithPassword: async ({ email }: { email: string; password?: string }) => {
      if (!email) return { data: { user: null, session: null }, error: new Error('Email is required') };
      return {
        data: { user: null, session: null },
        error: new Error('Supabase Auth is not connected in local preview mode.'),
      };
    },
    signUp: async (_opts?: { email?: string; password?: string; [key: string]: unknown }) => ({
      data: { user: null, session: null },
      error: new Error('Supabase Auth is not connected in local preview mode.'),
    }),
    signInWithOtp: async (_opts?: unknown) => ({
      data: {},
      error: new Error('Magic link auth is not configured in local preview mode.'),
    }),
    signInWithOAuth: async (_opts?: unknown) => ({
      data: { provider: 'google', url: null },
      error: new Error('OAuth is not configured in local preview mode.'),
    }),
    exchangeCodeForSession: async (_code?: string) => ({
      data: {
        session: null as StubSession | null,
      },
      error: new Error('OAuth session exchange is not configured in local preview mode.') as Error | null,
    }),
    signOut: async (_opts?: unknown) => ({ error: null as Error | null }),
  },
  channel: (_name: string) => {
    const ch: any = {
      on: () => ch,
      subscribe: (cb?: (status: string) => void) => {
        cb?.('CLOSED');
        return ch;
      },
    };
    return ch;
  },
  removeChannel: async (_channel?: unknown) => 'ok',
};
