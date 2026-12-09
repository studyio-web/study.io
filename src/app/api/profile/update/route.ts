import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabaseServer';
import { getSupabaseAdmin, withSupabaseAdminFallback } from '@/lib/server/supabaseAdmin';
import { applyScholarProfileUpdate } from '@/lib/server/profileUpdate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * REST API Route: POST /api/profile/update
 * Authenticates via Bearer token (critical on Capacitor/Android WebView) or SSR cookies,
 * then validates & upserts the scholar's profile row.
 */
export async function POST(req: NextRequest) {
  const routeStart = performance.now();
  try {
    let user: any = null;
    let dbClient: any = null;

    // 1. Prefer Bearer JWT header when provided (skips unnecessary cookie SSR roundtrip)
    const authHeader = req.headers.get('authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7).trim();
      if (token) {
        try {
          const { data: tokenData, error: adminErr } = await withSupabaseAdminFallback(async (client) => {
            const res = await client.auth.getUser(token);
            if (!res.error && res.data?.user) {
              dbClient = client;
            }
            return { data: res.data?.user ?? null, error: res.error };
          });
          if (!adminErr && tokenData) {
            user = tokenData;
          }
        } catch {
          // Fall through to anon-key scoped client below
        }

        if (!user) {
          const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
          const key =
            process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
            process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
            process.env.SUPABASE_ANON_KEY ||
            '';
          if (url && key) {
            const scoped = createSupabaseClient(url, key, {
              global: { headers: { Authorization: `Bearer ${token}` } },
              auth: { persistSession: false, autoRefreshToken: false },
            });
            const { data: tokenData } = await scoped.auth.getUser(token);
            if (tokenData?.user) {
              user = tokenData.user;
              dbClient = scoped;
            }
          }
        }
      }
    }

    // 2. Fallback to SSR cookies only when Bearer token was absent or invalid
    if (!user) {
      const supabase = await createClient();
      dbClient = supabase;
      const {
        data: { user: cookieUser },
      } = await supabase.auth.getUser();
      if (cookieUser) {
        user = cookieUser;
      }
    }

    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Session expired or not found. Please log in again.' },
        { status: 401 }
      );
    }

    const authMs = Math.round(performance.now() - routeStart);
    const body = await req.json().catch(() => ({}));
    const result = await applyScholarProfileUpdate(dbClient, user, {
      name: body?.name || '',
      username: body?.username || '',
      avatar_url: body?.avatar_url || '',
      daily_goal_minutes:
        typeof body?.daily_goal_minutes === 'number' ? body.daily_goal_minutes : undefined,
      onboarding_done: typeof body?.onboarding_done === 'boolean' ? body.onboarding_done : undefined,
      intro_completed_at: typeof body?.intro_completed_at === 'string' ? body.intro_completed_at : undefined,
      study_mode: typeof body?.study_mode === 'string' ? body.study_mode : undefined,
    });

    if (!result.success) {
      return NextResponse.json(result, { status: 400 });
    }

    return NextResponse.json(
      {
        ...result,
        timings: {
          ...result.timings,
          authMs,
          routeTotalMs: Math.round(performance.now() - routeStart),
        },
      },
      { status: 200 }
    );
  } catch (err: any) {
    console.error('[API /api/profile/update] Error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Server error while saving profile.' },
      { status: 500 }
    );
  }
}
