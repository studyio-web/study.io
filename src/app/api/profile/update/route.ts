import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabaseServer';
import { getSupabaseAdmin } from '@/lib/server/supabaseAdmin';
import { applyScholarProfileUpdate } from '@/lib/server/profileUpdate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * REST API Route: POST /api/profile/update
 * Authenticates via Bearer token (critical on Capacitor/Android WebView) or SSR cookies,
 * then validates & upserts the scholar's profile row.
 */
export async function POST(req: NextRequest) {
  try {
    let user: any = null;
    let dbClient: any = null;

    // 1. Prefer Bearer JWT header when provided (skips unnecessary cookie SSR roundtrip)
    const authHeader = req.headers.get('authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7).trim();
      if (token) {
        try {
          const admin = getSupabaseAdmin();
          const { data: tokenData } = await admin.auth.getUser(token);
          if (tokenData?.user) {
            user = tokenData.user;
            dbClient = admin;
          }
        } catch {
          // Fall through to anon-key scoped client below
        }

        if (!user) {
          const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
          const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';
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

    const body = await req.json().catch(() => ({}));
    const result = await applyScholarProfileUpdate(dbClient, user, {
      name: body?.name || '',
      username: body?.username || '',
      avatar_url: body?.avatar_url || '',
      daily_goal_minutes:
        typeof body?.daily_goal_minutes === 'number' ? body.daily_goal_minutes : undefined,
    });

    if (!result.success) {
      return NextResponse.json(result, { status: 400 });
    }

    return NextResponse.json(result, { status: 200 });
  } catch (err: any) {
    console.error('[API /api/profile/update] Error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Server error while saving profile.' },
      { status: 500 }
    );
  }
}
