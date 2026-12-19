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

    const userId = user.id;

    let admin: any = null;
    try {
      const { data: verifiedClient } = await withSupabaseAdminFallback(async (client) => {
        const res = await client.from('profiles').select('id').eq('id', userId).maybeSingle();
        return { data: res.error ? null : client, error: res.error };
      });
      admin = verifiedClient;
    } catch { }
    if (!admin) {
      try {
        admin = getSupabaseAdmin();
      } catch {
        admin = dbClient;
      }
    }
    if (!admin) {
      return NextResponse.json({ error: 'Database unavailable' }, { status: 500 });
    }

    // 1. Delete ALL user-owned focus, room, timetable, and season data
    // Billing/subscription tables (subscriptions, billing_events, payment_events, processed_payment_events)
    // are intentionally untouched so active Pro subscriptions remain intact.
    const tablesToPurge = [
      'study_sessions',
      'active_sessions',
      'focus_goals',
      'todos',
      'subjects',
      'room_members',
      'room_presence',
      'room_messages',
      'season_history',
      'season_recaps',
      'profile_flair',
      'timetable_schedules',
      'timetable_streaks',
      'processed_timer_events',
    ];
    for (const table of tablesToPurge) {
      try {
        const { error } = await admin.from(table).delete().eq('user_id', userId);
        if (error && error.code !== '42P01' && error.code !== '42703') {
          console.warn(`[ResetFocusData] Non-fatal delete error on ${table}:`, error.message);
        }
      } catch { }
    }

    // Delete rooms hosted by this user (host_id)
    try {
      await admin.from('study_rooms').delete().eq('host_id', userId);
    } catch { }

    // Verify study_sessions was completely wiped (try dbClient fallback if needed)
    const { count: remainingAfterAdmin } = await admin
      .from('study_sessions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId);
    if ((remainingAfterAdmin ?? 0) > 0 && dbClient && dbClient !== admin) {
      await dbClient.from('study_sessions').delete().eq('user_id', userId);
    }

    // 2. Reset profile to a completely fresh account state while preserving Pro subscription
    const placeholderUsername = `scholar_${String(userId).replace(/-/g, '').slice(0, 8)}`;
    const fullResetPayload: Record<string, unknown> = {
      is_onboarded: false,
      onboarding_done: false,
      intro_completed_at: null,
      study_mode: null,
      name: 'Scholar',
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
      streak_restored_dates: [],
      season_rp: 0,
      season_base_rp: 0,
      carryover_rp: 0,
      rank_title: 'BRONZE I',
      current_rank: 'BRONZE I',
      rank_badge: 'bronze-1',
      last_season_rank: null,
      last_streak_bonus_date: null,
      last_reset_month: null,
      username_updated_at: null,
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
        ['name', 'Scholar'],
        ['display_name', null],
        ['username', placeholderUsername],
        ['avatar_url', null],
        ['bio', null],
        ['daily_goal_hours', 4],
        ['lifetime_xp', 0],
        ['last_seen_level', 1],
        ['level_title', 'Novice Scholar'],
        ['streak_restored_dates', []],
        ['season_rp', 0],
        ['season_base_rp', 0],
        ['carryover_rp', 0],
        ['rank_title', 'BRONZE I'],
        ['current_rank', 'BRONZE I'],
        ['rank_badge', 'bronze-1'],
        ['last_season_rank', null],
        ['last_streak_bonus_date', null],
        ['last_reset_month', null],
        ['username_updated_at', null],
      ];
      for (const [col, val] of optionalEntries) {
        await admin.from('profiles').update({ [col]: val }).eq('id', userId);
      }
    }

    try {
      await (admin as any).auth?.admin?.updateUserById?.(userId, {
        user_metadata: {
          is_onboarded: false,
          onboarding_done: false,
          study_mode: null,
          intro_completed_at: null,
          level: 1,
          xp: 0,
          lifetime_xp: 0,
          levelTitle: 'Novice Scholar',
          streak_restored_dates: [],
        },
      });
    } catch { }

    // Verify profile reset actually persisted on the server
    const { data: verifyProfile, error: verifyErr } = await admin
      .from('profiles')
      .select('id, level, xp, lifetime_xp, season_rp, total_study_seconds')
      .eq('id', userId)
      .maybeSingle();

    if (
      !verifyErr &&
      verifyProfile &&
      (Number(verifyProfile.level ?? 1) > 1 ||
        Number(verifyProfile.lifetime_xp ?? 0) > 0 ||
        Number(verifyProfile.xp ?? 0) > 0)
    ) {
      return NextResponse.json(
        { error: 'Profile level/XP reset did not persist cleanly on server.' },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error('[ResetFocusData] Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to delete focus data' },
      { status: 500 }
    );
  }
}
