import 'server-only';
import { createClient as createSupabaseClient, SupabaseClient } from '@supabase/supabase-js';

const adminClientsByKey = new Map<string, SupabaseClient>();

function getCandidateKeys(): string[] {
  const raw = [
    process.env.SUPABASE_SECRET_KEY,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.SUPABASE_SERVICE_KEY,
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const k of raw) {
    const trimmed = k?.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function getClientForKey(url: string, key: string): SupabaseClient {
  const existing = adminClientsByKey.get(key);
  if (existing) return existing;
  const client = createSupabaseClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  adminClientsByKey.set(key, client);
  return client;
}

/**
 * Returns a server-only Supabase client initialized with SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY.
 * Bypasses RLS to manage subscriptions and idempotency logs securely on the server.
 */
export function getSupabaseAdmin(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const keys = getCandidateKeys();

  if (!url || keys.length === 0) {
    throw new Error(
      'Server configuration error: SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_URL must be configured.'
    );
  }

  return getClientForKey(url, keys[0]);
}

/**
 * Runs a Supabase admin operation across all configured secret/service_role keys,
 * automatically falling back if one key returns "Invalid API key".
 */
export async function withSupabaseAdminFallback<T>(
  operation: (client: SupabaseClient) => Promise<{ data: T; error: any }>
): Promise<{ data: T; error: any }> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const keys = getCandidateKeys();

  if (!url || keys.length === 0) {
    throw new Error(
      'Server configuration error: SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_URL must be configured.'
    );
  }

  let lastResult: { data: T; error: any } = { data: null as unknown as T, error: null };
  for (let i = 0; i < keys.length; i++) {
    const client = getClientForKey(url, keys[i]);
    const res = await operation(client);
    lastResult = res;
    const errMsg = String(res?.error?.message || '').toLowerCase();
    if (!res.error || (!errMsg.includes('invalid api key') && !errMsg.includes('jwt'))) {
      return res;
    }
  }
  return lastResult;
}
