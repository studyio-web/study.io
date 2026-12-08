import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabaseServer';
import { getSupabaseAdmin, withSupabaseAdminFallback } from '@/lib/server/supabaseAdmin';
import { validateAndSaveSession } from '@/lib/server/sessionValidation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * REST API Route: POST /api/sessions/save
 * Authenticates user via cookies OR Authorization Bearer token, then applies
 * server-side duration calculation and 12h/24h caps.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();

    let user: any = null;
    let dbClient = supabase;

    // 1. Prefer Bearer token in Authorization header when present (avoids extra cookie auth round-trip)
    const authHeader = req.headers.get('authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7).trim();
      if (token) {
        try {
          const { data: adminUser } = await withSupabaseAdminFallback(async (client) => {
            const res = await client.auth.getUser(token);
            return { data: res.data?.user ?? null, error: res.error };
          });
          if (adminUser) {
            user = adminUser;
          }
        } catch {}

        if (!user) {
          // If admin key is unavailable or invalid, verify JWT with public Supabase client
          try {
            const { data: tokenData } = await supabase.auth.getUser(token);
            if (tokenData?.user) {
              user = tokenData.user;
              const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
              const key =
                process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
                process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
                process.env.SUPABASE_ANON_KEY ||
                '';
              if (url && key) {
                dbClient = createSupabaseClient(url, key, {
                  global: { headers: { Authorization: `Bearer ${token}` } },
                  auth: { persistSession: false, autoRefreshToken: false },
                });
              }
            }
          } catch {}
        }
      }
    }

    // 2. Fall back to cookie auth if no Bearer token user resolved
    if (!user) {
      const {
        data: { user: cookieUser },
      } = await supabase.auth.getUser();
      if (cookieUser) {
        user = cookieUser;
      }
    }

    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Session missing or expired.' },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const result = await validateAndSaveSession(dbClient, user, body);

    if (!result.success) {
      return NextResponse.json(result, { status: 400 });
    }

    return NextResponse.json(result, { status: 200 });
  } catch (err: any) {
    console.error('Error in POST /api/sessions/save:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Server error' },
      { status: 500 }
    );
  }
}
