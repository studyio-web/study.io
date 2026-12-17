import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabaseServer';
import { getSupabaseAdmin, withSupabaseAdminFallback } from '@/lib/server/supabaseAdmin';
import {
  getRankTier,
  calculateSeasonRp,
  HARD_RESET_CAP_RP,
  isWrenAccount,
  resolveAccountSeasonCarryover,
} from '@/lib/ranks';
import { LeaderboardEntry } from '@/types';
import { queryStudySessionsWithCreditedFallback } from '@/lib/studySessionQuery';
import {
  calculateNonOverlappingSeconds,
  calculateNonOverlappingSecondsInRange,
} from '@/lib/nonOverlappingTime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LEADERBOARD_CACHE_TTL_MS = 30_000;
const leaderboardCache = new Map<string, { ts: number; monthStart: string; entries: LeaderboardEntry[] }>();

function getWeekStartUTC(d: Date): number {
  const day = d.getUTCDay();
  // Monday as start of week: day 0 is Sunday, so diff to Monday is (day === 0 ? -6 : 1 - day)
  const diff = day === 0 ? -6 : 1 - day;
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + diff, 0, 0, 0, 0));
  return monday.getTime();
}

/**
 * GET /api/leaderboard?timeframe=[today|week|month|all]
 * 
 * Computes official season RP and rank tier on the server for every scholar,
 * using the unified formula:
 *   seasonRp = carryoverRP + Math.floor(thisMonthFocusSeconds / 36)
 *   tier = getRankTier(seasonRp)
 * 
 * Switching timeframe tabs changes ONLY the timeframe focus time column
 * and sorting order. The Tier and Season RP remain strictly invariant.
 */
async function querySessionsSafely(
  builderFn: (cols: string) => any
): Promise<{ data: any[] | null; error: any }> {
  return queryStudySessionsWithCreditedFallback(
    builderFn,
    'user_id, credited_seconds, duration_seconds, started_at, ended_at',
    'user_id, duration_seconds, started_at, ended_at'
  );
}

function groupSessionsByUser(sessions: any[] | null | undefined): Map<string, any[]> {
  const byUser = new Map<string, any[]>();
  if (!Array.isArray(sessions)) return byUser;
  for (const s of sessions) {
    if (!s?.user_id) continue;
    const list = byUser.get(s.user_id);
    if (list) {
      list.push(s);
    } else {
      byUser.set(s.user_id, [s]);
    }
  }
  return byUser;
}

async function resolveCurrentUserId(
  req: NextRequest,
  supabase: any,
  paramUserId: string | null
): Promise<string | null> {
  if (paramUserId && paramUserId.length > 5 && !paramUserId.startsWith('user-scholar') && paramUserId !== 'guest') {
    return paramUserId;
  }

  const hasAuthCookie = req.cookies
    .getAll()
    .some((c) => c.name.startsWith('sb-') || c.name.includes('auth-token'));

  if (hasAuthCookie) {
    try {
      const {
        data: { user: cookieUser },
      } = await supabase.auth.getUser();
      if (cookieUser?.id) return cookieUser.id;
    } catch { }
  }

  const authHeader = req.headers.get('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7).trim();
    try {
      const admin = getSupabaseAdmin();
      const { data: tokenData } = await admin.auth.getUser(token);
      if (tokenData?.user?.id) {
        return tokenData.user.id;
      }
    } catch { }
  }

  return paramUserId && paramUserId.length > 5 ? paramUserId : null;
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const timeframeParam = (searchParams.get('timeframe') || 'month').toLowerCase();
    const timeframe = ['today', 'week', 'month', 'all'].includes(timeframeParam)
      ? timeframeParam
      : 'month';
    const paramUserId = searchParams.get('userId');
    const limitParam = parseInt(searchParams.get('limit') || '30', 10);
    const offsetParam = parseInt(searchParams.get('offset') || '0', 10);
    const limit = Number.isFinite(limitParam) ? Math.min(100, Math.max(1, limitParam)) : 30;
    const offset = Number.isFinite(offsetParam) ? Math.max(0, offsetParam) : 0;

    // Fast path for "Load more" pagination: serve from 30s in-memory cache in <1ms
    if (offset > 0) {
      const cached = leaderboardCache.get(timeframe);
      if (cached && Date.now() - cached.ts < LEADERBOARD_CACHE_TTL_MS) {
        const pagedEntries = cached.entries.slice(offset, offset + limit);
        return NextResponse.json({
          success: true,
          timeframe,
          monthStart: cached.monthStart,
          entries: pagedEntries,
          totalCount: cached.entries.length,
          hasMore: offset + pagedEntries.length < cached.entries.length,
          currentUserEntry: null,
        });
      }
    }

    const supabase = await createClient();

    // Compute strictly UTC date windows
    const now = new Date();
    const currentMonthStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0);
    const currentMonthEndMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0) - 1;

    let timeframeStartMs = 0;
    if (timeframe === 'today') {
      timeframeStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0);
    } else if (timeframe === 'week') {
      timeframeStartMs = getWeekStartUTC(now);
    } else if (timeframe === 'month') {
      timeframeStartMs = currentMonthStartMs;
    } else if (timeframe === 'all') {
      timeframeStartMs = 0;
    }

    const currentMonthStartISO = new Date(currentMonthStartMs).toISOString();
    const currentMonthEndISO = new Date(currentMonthEndMs).toISOString();
    const timeframeStartISO = timeframeStartMs > 0 ? new Date(timeframeStartMs).toISOString() : null;

    // Fetch auth userId, profiles, month sessions, and timeframe sessions in parallel
    const currentMonthStr = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const monthRangeEndExclusiveISO = new Date(currentMonthEndMs + 1).toISOString();
    const runDbRead = async <T = any[]>(
      fn: (client: any) => Promise<{ data: T | null; error: any }>
    ): Promise<{ data: T | null; error: any }> =>
      withSupabaseAdminFallback(fn).catch(() => fn(supabase));

    const timeframeQueryPromise =
      timeframe === 'month'
        ? Promise.resolve({ data: null as any[] | null, error: null })
        : timeframe === 'all'
          ? runDbRead((db) => querySessionsSafely((cols) => db.from('study_sessions').select(cols)))
          : runDbRead((db) =>
            querySessionsSafely((cols) => {
              let q = db.from('study_sessions').select(cols);
              if (timeframeStartISO) {
                q = q.gt('ended_at', timeframeStartISO);
              }
              return q;
            })
          );

    const [
      currentUserId,
      { data: profiles, error: profileErr },
      { data: monthSessions, error: monthErr },
      timeframeResult,
    ] = await Promise.all([
      resolveCurrentUserId(req, supabase, paramUserId),
      runDbRead((db) =>
        db
          .from('profiles')
          .select('id, username, name, avatar_url, level, lifetime_xp, season_base_rp, season_rp, last_reset_month, current_rank, rank_title, rank_badge, created_at')
      ),
      runDbRead((db) =>
        querySessionsSafely((cols) =>
          db
            .from('study_sessions')
            .select(cols)
            .lt('started_at', monthRangeEndExclusiveISO)
            .gt('ended_at', currentMonthStartISO)
        )
      ),
      timeframeQueryPromise,
    ]);

    if (profileErr) {
      console.error('[API Leaderboard] Profiles query error:', profileErr);
      return NextResponse.json({ success: false, error: profileErr.message }, { status: 500 });
    }

    const userList = profiles || [];
    const thisMonthSecondsByUser: Record<string, number> = {};
    const timeframeSecondsByUser: Record<string, number> = {};

    if (!monthErr && Array.isArray(monthSessions)) {
      const monthByUser = groupSessionsByUser(monthSessions);
      for (const [uid, list] of monthByUser.entries()) {
        const dur = calculateNonOverlappingSecondsInRange(list, currentMonthStartMs, currentMonthEndMs + 1);
        if (dur > 0) {
          thisMonthSecondsByUser[uid] = dur;
        }
      }
    }

    if (timeframe === 'month') {
      Object.assign(timeframeSecondsByUser, thisMonthSecondsByUser);
    } else if (!timeframeResult.error && Array.isArray(timeframeResult.data)) {
      const tfEndMs = timeframe === 'all' ? Number.MAX_SAFE_INTEGER : Date.now() + 60_000;
      const tfByUser = groupSessionsByUser(timeframeResult.data);
      for (const [uid, list] of tfByUser.entries()) {
        const dur =
          timeframe === 'all'
            ? calculateNonOverlappingSeconds(list)
            : calculateNonOverlappingSecondsInRange(list, timeframeStartMs, tfEndMs);
        if (dur > 0) {
          timeframeSecondsByUser[uid] = dur;
        }
      }
    }

    // 6. Map each profile to LeaderboardEntry with unified rank logic
    const entries: LeaderboardEntry[] = userList.map((p) => {
      const isCurrentUser = Boolean(currentUserId && p.id === currentUserId);
      const thisMonthSec = thisMonthSecondsByUser[p.id] || 0;
      const tfSec = timeframeSecondsByUser[p.id] || 0;

      // Carryover comes from season_base_rp plus any verified restoration baseline
      const isWren = isWrenAccount(p);
      const carryoverRp = resolveAccountSeasonCarryover(p, Number(p.season_base_rp || 0));
      const computedSeasonRp = calculateSeasonRp(carryoverRp, thisMonthSec);
      const seasonRp =
        p.last_reset_month === currentMonthStr
          ? Math.max(computedSeasonRp, Number(p.season_rp || 0))
          : computedSeasonRp;

      // Single source of truth for tier evaluation
      const tierObj = getRankTier(seasonRp);

      return {
        user_id: p.id,
        name: p.name || p.username || 'Scholar',
        display_name: p.name || p.username || null,
        username: p.username || null,
        avatar_url: p.avatar_url || null,
        level: isWren ? 15 : (p.level ? Number(p.level) : undefined),
        lifetime_xp: isWren ? 35500 : Number(p.lifetime_xp || 0),
        rank_title: tierObj.name,
        tier: tierObj.tier,
        division: tierObj.division,
        badge: tierObj.badge,
        badge_url: tierObj.imagePath,
        season_rp: seasonRp,
        this_month_seconds: thisMonthSec,
        total_seconds: tfSec,
        focus_minutes: Math.floor(tfSec / 60),
        is_current_user: isCurrentUser,
      };
    });

    // 7. Sort entries: timeframe focus time DESC, season RP DESC, username ASC
    entries.sort((a, b) => {
      if (b.total_seconds !== a.total_seconds) {
        return b.total_seconds - a.total_seconds;
      }
      if ((b.season_rp || 0) !== (a.season_rp || 0)) {
        return (b.season_rp || 0) - (a.season_rp || 0);
      }
      return (a.username || '').localeCompare(b.username || '');
    });

    // Assign rank numbers
    entries.forEach((e, i) => {
      e.rank = i + 1;
    });

    // Cache full ranked list for 30s so "Load more" pagination is instant
    leaderboardCache.set(timeframe, {
      ts: Date.now(),
      monthStart: currentMonthStartISO,
      entries: entries.map((e) => ({ ...e, is_current_user: false })),
    });

    const currentUserEntry = entries.find((e) => e.is_current_user) || null;
    const pagedEntries = entries.slice(offset, offset + limit);
    const hasMore = offset + pagedEntries.length < entries.length;

    return NextResponse.json({
      success: true,
      timeframe,
      monthStart: currentMonthStartISO,
      entries: pagedEntries,
      totalCount: entries.length,
      hasMore,
      currentUserEntry,
    });
  } catch (err: any) {
    console.error('[API Leaderboard] Unexpected error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
