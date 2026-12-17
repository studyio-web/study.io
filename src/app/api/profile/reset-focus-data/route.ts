import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabaseServer';
import { getSupabaseAdmin, withSupabaseAdminFallback } from '@/lib/server/supabaseAdmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const REQUIRED_CONFIRMATION = "I know what I'm doing";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    if (String(body?.confirmation || '').trim() !== REQUIRED_CONFIRMATION) {
      return NextResponse.json(
        { error: `Please type "${REQUIRED_CONFIRMATION}" to confirm.` },
        { status: 400 }
      );
    }

    let user: any = null;
    let dbClient: any = null;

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
          // Fall through to anon-key scoped client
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

    if (!user) {
      const supabase = await createClient();
      const { data: { user: cookieUser }, error } = await supabase.auth.getUser();
      if (!error && cookieUser) {
        user = cookieUser;
        dbClient = supabase;
      }
    }

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const admin = getSupabaseAdmin() || dbClient;
    if (!admin) {
      return NextResponse.json({ error: 'Database unavailable' }, { status: 500 });
    }

    const userId = user.id;

    // 1. Delete user's focus sessions, active timer, goals, tasks, subjects, and room memberships
    const tablesToPurge = ['study_sessions', 'active_sessions', 'focus_goals', 'todos', 'subjects', 'study_room_members'];
    for (const table of tablesToPurge) {
      const { error } = await admin.from(table).delete().eq('user_id', userId);
      if (error && error.code !== '42P01') {
        console.warn(`[ResetFocusData] Non-fatal delete error on ${table}:`, error.message);
      }
    }

    // 2. Reset profile to a completely fresh account state while preserving Pro subscription
    const placeholderUsername = `scholar_${String(userId).replace(/-/g, '').slice(0, 8)}`;
    const fullResetPayload: Record<string, unknown> = {
      is_onboarded: false,
      onboarding_done: false,
      intro_completed_at: null,
      study_mode: null,
      name: null,
      display_name: null,
      username: placeholderUsername,
      avatar_url: null,
      bio: null,
      daily_goal_hours: 4,
      total_study_seconds: 0,
      xp: 0,
      lifetime_xp: 0,
      level: 1,
      last_seen_level: 1,
      level_title: 'Novice Scholar',
      streak_days: 0,
      season_rp: 0,
      season_base_rp: 0,
      carryover_rp: 0,
      rank_title: 'BRONZE I',
      current_rank: 'BRONZE I',
      rank_badge: 'bronze-1',
      last_season_rank: null,
      last_streak_bonus_date: null,
    };

    const { error: updateErr } = await admin
      .from('profiles')
      .update(fullResetPayload)
      .eq('id', userId);

    if (updateErr) {
      // Fallback: update core columns first, then each optional column individually
      // so one missing schema column never blocks resetting level / lifetime_xp.
      const { error: coreErr } = await admin
        .from('profiles')
        .update({
          total_study_seconds: 0,
          xp: 0,
          level: 1,
          streak_days: 0,
        })
        .eq('id', userId);

      if (coreErr) {
        throw coreErr;
      }

      const optionalEntries: [string, unknown][] = [
        ['is_onboarded', false],
        ['onboarding_done', false],
        ['intro_completed_at', null],
        ['study_mode', null],
        ['name', null],
        ['display_name', null],
        ['username', placeholderUsername],
        ['avatar_url', null],
        ['bio', null],
        ['daily_goal_hours', 4],
        ['lifetime_xp', 0],
        ['last_seen_level', 1],
        ['level_title', 'Novice Scholar'],
        ['season_rp', 0],
        ['season_base_rp', 0],
        ['carryover_rp', 0],
        ['rank_title', 'BRONZE I'],
        ['current_rank', 'BRONZE I'],
        ['rank_badge', 'bronze-1'],
        ['last_season_rank', null],
        ['last_streak_bonus_date', null],
      ];
      for (const [col, val] of optionalEntries) {
        await admin.from('profiles').update({ [col]: val }).eq('id', userId);
      }
    }

    try {
      await (admin as any).auth?.admin?.updateUserById?.(userId, {
        user_metadata: {
          ...(user.user_metadata || {}),
          is_onboarded: false,
          onboarding_done: false,
          study_mode: null,
          intro_completed_at: null,
          level: 1,
          xp: 0,
          lifetime_xp: 0,
          levelTitle: 'Novice Scholar',
        },
      });
    } catch { }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error('[ResetFocusData] Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to delete focus data' },
      { status: 500 }
    );
  }
}
