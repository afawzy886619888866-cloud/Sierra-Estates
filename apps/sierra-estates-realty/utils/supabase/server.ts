import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
// The deploy provides NEXT_PUBLIC_SUPABASE_ANON_KEY (it is the publishable key).
// This read NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY alone, which is set nowhere, so the
// value was undefined at runtime and createBrowserClient() threw "supabaseKey is
// required" on the client - which is why /todos rendered an error boundary for every
// visitor while the server render was fine.
const supabaseKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

/**
 * Cookie-bound server client (@supabase/ssr) for Server Components and Route
 * Handlers that must run under RLS with the signed-in user's session.
 *
 * Use this instead of `getSupabaseAdmin` (service-role, bypasses RLS) whenever
 * the caller should be subject to row-level security. The companion session
 * refresh lives in the proxy boundary — see `proxy.ts` and
 * `utils/supabase/middleware.ts`.
 */
export const createClient = (cookieStore: Awaited<ReturnType<typeof cookies>>) => {
  return createServerClient(
    supabaseUrl!,
    supabaseKey!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options))
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing
            // user sessions.
          }
        },
      },
    },
  )
}
