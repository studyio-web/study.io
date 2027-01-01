import React, { Suspense } from 'react';
import { createClient } from '../../lib/supabaseServer';
import { redirect } from 'next/navigation';
import RecapLoading from './loading';
import EmptyRecapFallback from '../../components/recap/EmptyRecapFallback';
import RecapClientWrapper from '../../components/recap/RecapClientWrapper';
import {
  getPreviousSeasonId,
  getSeasonUtcBoundaries,
  getSeasonDisplayName,
  calculateSeasonReset,
  resolveSeasonCarryoverRP,
} from '../../lib/rankedSystem';
import { calculateSeasonRp } from '../../lib/ranks';

export const dynamic = 'force-dynamic';

export default async function RecapPage(props: {
  searchParams?: Promise<{ season?: string; devDate?: string }>;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/');
  }

  // 1. Resolve PREVIOUS completed season and strict UTC boundaries
  const searchParams = props.searchParams ? await props.searchParams : undefined;
  let previousSeasonKey: string;
  if (process.env.NODE_ENV !== 'production' && searchParams?.season) {
    previousSeasonKey = searchParams.season;
  } else if (process.env.NODE_ENV !== 'production' && searchParams?.devDate) {
    previousSeasonKey = getPreviousSeasonId(new Date(searchParams.devDate));
  } else {
    const now = new Date();
    previousSeasonKey = getPreviousSeasonId(now);
  }

  const seasonDisplayName = getSeasonDisplayName(previousSeasonKey);
  const { start: seasonStart, end: seasonEnd } = getSeasonUtcBoundaries(previousSeasonKey);
  const startIso = seasonStart.toISOString();
  const endIso = seasonEnd.toISOString();
  const twoMonthsAgoKey = getPreviousSeasonId(seasonStart);

  const fetchPriorSessions = async () => {
    try {
      const { data, error } = await supabase
        .from('study_sessions')
        .select('credited_seconds, duration_seconds, started_at')
        .eq('user_id', user.id)
        .lt('started_at', startIso)
        .order('started_at', { ascending: false })
        .limit(5000);
      if (!error && data) return data;
      if (error && (error.code === '42703' || error.message?.toLowerCase().includes('credited_seconds'))) {
        const fb = await supabase
          .from('study_sessions')
          .select('duration_seconds, started_at')
          .eq('user_id', user.id)
          .lt('started_at', startIso)
          .order('started_at', { ascending: false })
          .limit(5000);
        return fb.data || [];
      }
      return [];
    } catch {
      return [];
    }
  };

  // Start RPC early so cache miss avoids an extra serial wait
  const rpcPromise = Promise.resolve(
    supabase.rpc('get_season_recap', {
      p_user_id: user.id,
      p_season_start: startIso,
      p_season_end: endIso,
    })
  ).catch((err: any) => ({ data: null, error: err }));

  const timeoutPromise = new Promise<{ data: null; error: { message: string } }>((res) =>
    setTimeout(() => res({ data: null, error: { message: 'timeout' } }), 2000)
  );

  // 2. Fetch cached recap alongside profile, season_history, and prior carryover sessions
  const [
    cachedRecapRes,
    profileRes,
    historyRes,
    twoMonthsAgoHistoryRes,
    priorSessions,
  ] = await Promise.all([
    Promise.resolve(
      supabase
        .from('season_recaps')
        .select('data')
        .eq('user_id', user.id)
        .eq('season_key', previousSeasonKey)
        .maybeSingle()
    ).catch(() => ({ data: null })),
    supabase
      .from('profiles')
      .select('name, username, rp, season_rp, season_base_rp, rank_title, level, last_acknowledged_season, streak_days, current_rank, last_season_rank, last_reset_month')
      .eq('id', user.id)
      .maybeSingle(),
    supabase
      .from('season_history')
      .select('previous_rank, new_rank, previous_rp, new_rp, season_id')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('season_history')
      .select('new_rp')
      .eq('user_id', user.id)
      .eq('season_id', twoMonthsAgoKey)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    fetchPriorSessions(),
  ]);

  const profile = profileRes.data;
  const history = historyRes.data;
  const twoMonthsAgoBase = Number(twoMonthsAgoHistoryRes.data?.new_rp || 0);
  const knownPrevBase =
    profile?.last_reset_month === previousSeasonKey
      ? Math.max(Number(profile?.season_base_rp || 0), twoMonthsAgoBase)
      : twoMonthsAgoBase;
  const meta = (user.user_metadata || {}) as Record<string, any>;
  const prevCarryoverRp = resolveSeasonCarryoverRP(
    {
      id: user.id,
      username: profile?.username || meta.username || meta.user_name,
      name: profile?.name || meta.name || meta.full_name,
      season_base_rp: profile?.season_base_rp,
      last_reset_month: profile?.last_reset_month,
    },
    priorSessions,
    previousSeasonKey,
    knownPrevBase
  );

  try {
    const cachedRecap = cachedRecapRes?.data;

    if (cachedRecap?.data) {
      const payload = { ...cachedRecap.data };
      if (payload.totalSeconds === 0) {
        return <EmptyRecapFallback seasonDisplayName={seasonDisplayName} seasonKey={previousSeasonKey} />;
      }
      const cachedSeconds = Number(payload.totalSeconds || 0);
      const prevRp =
        cachedSeconds > 0
          ? calculateSeasonRp(prevCarryoverRp, cachedSeconds)
          : Math.max(Number(payload.previousRP || 0), prevCarryoverRp);
      const softReset = calculateSeasonReset(prevRp);
      const expectedPrevRank = softReset.previousTier.fullTitle;
      const expectedCurrRank = softReset.newTier.fullTitle;
      const expectedStartRp = softReset.newRP;

      const expectedFirstSeason = Boolean(payload.isFirstSeason) && prevCarryoverRp === 0 && priorSessions.length === 0;

      if (
        payload.previousRank !== expectedPrevRank ||
        payload.currentRank !== expectedCurrRank ||
        payload.startingRP !== expectedStartRp ||
        payload.previousRP !== prevRp ||
        Boolean(payload.isFirstSeason) !== expectedFirstSeason
      ) {
        payload.previousRP = prevRp;
        payload.previousRank = expectedPrevRank;
        payload.currentRank = expectedCurrRank;
        payload.startingRP = expectedStartRp;
        payload.currentLiveRP = expectedStartRp;
        payload.isFirstSeason = expectedFirstSeason;
        try {
          await supabase
            .from('season_recaps')
            .update({ data: payload })
            .eq('user_id', user.id)
            .eq('season_key', previousSeasonKey);
        } catch {}
      }

      return (
        <Suspense fallback={<RecapLoading />}>
          <RecapClientWrapper {...payload} />
        </Suspense>
      );
    }
  } catch (cacheErr) {
    // Graceful fallback if table does not exist or network glitch
  }

  // 3. Wait for RPC recap aggregation if cache missed
  const rpcRes = await Promise.race([rpcPromise, timeoutPromise]);

  // 4. Resolve aggregated stats: from RPC if succeeded, or via parallel JS aggregation fallback
  let totalSeconds = 0;
  let activeDays = 0;
  let topSubject = 'General Study';
  let topSubjectSeconds = 0;
  let subjectBreakdown: { name: string; seconds: number }[] = [];
  let bestWeekday: string | null = null;
  let peakHour: number | null = 14;
  let completedTasks = 0;
  let activeDatesList: string[] = [];
  let streakStartDate: string | null = null;
  let streakEndDate: string | null = null;

  if (rpcRes.data && typeof rpcRes.data === 'object' && !rpcRes.error) {
    const rpc = rpcRes.data as any;
    totalSeconds = Number(rpc.total_seconds) || 0;
    activeDays = Number(rpc.active_days) || 0;
    topSubject = String(rpc.top_subject || 'General Study');
    topSubjectSeconds = Number(rpc.top_subject_seconds) || 0;
    subjectBreakdown = Array.isArray(rpc.subject_breakdown) ? rpc.subject_breakdown : [];
    bestWeekday = rpc.best_weekday ? String(rpc.best_weekday) : null;
    peakHour = rpc.peak_hour !== undefined ? Number(rpc.peak_hour) : 14;
    completedTasks = Number(rpc.completed_tasks) || 0;
    if (Array.isArray(rpc.active_dates)) {
      activeDatesList = rpc.active_dates.map(String).sort();
    }
    if (rpc.streak_start_date) streakStartDate = String(rpc.streak_start_date);
    if (rpc.streak_end_date) streakEndDate = String(rpc.streak_end_date);
  } else {
    // Fallback parallel queries for local dev, offline, or prior to RPC deployment
    const [sessionsRes, subjectsRes, todosRes] = await Promise.all([
      supabase
        .from('study_sessions')
        .select('credited_seconds, duration_seconds, subject_id, started_at, ended_at')
        .eq('user_id', user.id)
        .lt('started_at', endIso)
        .gt('ended_at', startIso),
      supabase
        .from('subjects')
        .select('id, name')
        .eq('user_id', user.id),
      supabase
        .from('todos')
        .select('id')
        .eq('user_id', user.id)
        .eq('is_completed', true)
        .gte('created_at', startIso)
        .lt('created_at', endIso),
    ]);

    let sessions = sessionsRes.data || [];
    if (sessionsRes.error && (sessionsRes.error.code === '42703' || sessionsRes.error.message?.toLowerCase().includes('credited_seconds'))) {
      const fb = await supabase
        .from('study_sessions')
        .select('duration_seconds, subject_id, started_at, ended_at')
        .eq('user_id', user.id)
        .lt('started_at', endIso)
        .gt('ended_at', startIso);
      if (fb.data) {
        sessions = fb.data.map((r: any) => ({
          ...r,
          credited_seconds: r.duration_seconds,
        }));
      }
    }
    const subjects = subjectsRes.data || [];
    completedTasks = todosRes.data?.length || 0;

    const rangeStartMs = new Date(startIso).getTime();
    const rangeEndMs = new Date(endIso).getTime();
    const clippedRows = sessions.map((s: any) => {
      if (s.started_at && s.ended_at) {
        const sMs = Math.max(rangeStartMs, new Date(s.started_at).getTime());
        const eMs = Math.min(rangeEndMs, new Date(s.ended_at).getTime());
        const clippedSec = Math.max(0, Math.floor((eMs - sMs) / 1000));
        return {
          ...s,
          started_at: new Date(sMs).toISOString(),
          credited_seconds: clippedSec,
          duration_seconds: clippedSec,
        };
      }
      return s;
    }).filter((s: any) => (Number(s.credited_seconds ?? s.duration_seconds) || 0) > 0);

    totalSeconds = clippedRows.reduce((sum, s) => sum + (Number(s.credited_seconds ?? s.duration_seconds) || 0), 0);

    const subjectMap = new Map<string, number>();
    const activeDates = new Set<string>();
    const weekdaySeconds: Record<string, number> = {};
    const hourCounts: Record<number, number> = {};

    clippedRows.forEach((s) => {
      const dur = Number(s.credited_seconds ?? s.duration_seconds) || 0;
      if (s.subject_id) {
        subjectMap.set(s.subject_id, (subjectMap.get(s.subject_id) || 0) + dur);
      }
      if (s.started_at) {
        const d = new Date(s.started_at);
        activeDates.add(d.toISOString().substring(0, 10));
        const dayName = d.toLocaleString('en-US', { weekday: 'long', timeZone: 'UTC' });
        weekdaySeconds[dayName] = (weekdaySeconds[dayName] || 0) + dur;
        const hour = d.getUTCHours();
        hourCounts[hour] = (hourCounts[hour] || 0) + 1;
      }
    });

    activeDays = activeDates.size;
    activeDatesList = Array.from(activeDates).sort();

    // Top subject & breakdown
    let maxSec = 0;
    let maxId = '';
    const breakdownList: { name: string; seconds: number }[] = [];
    for (const [id, sec] of subjectMap.entries()) {
      const name = subjects.find((sub) => sub.id === id)?.name || 'General Study';
      breakdownList.push({ name, seconds: sec });
      if (sec > maxSec) {
        maxSec = sec;
        maxId = id;
      }
    }
    breakdownList.sort((a, b) => b.seconds - a.seconds);
    subjectBreakdown = breakdownList.slice(0, 4);
    topSubjectSeconds = maxSec;
    topSubject = subjects.find((sub) => sub.id === maxId)?.name || (breakdownList[0]?.name ?? 'General Study');

    // Best weekday
    let maxDaySec = 0;
    for (const [day, sec] of Object.entries(weekdaySeconds)) {
      if (sec > maxDaySec) {
        maxDaySec = sec;
        bestWeekday = day;
      }
    }

    // Peak hour
    let maxHourCount = 0;
    for (const [h, count] of Object.entries(hourCounts)) {
      if (count > maxHourCount) {
        maxHourCount = count;
        peakHour = parseInt(h, 10);
      }
    }
  }

  // Calculate contiguous streak range from activeDatesList
  let computedStreak = 0;
  if (activeDatesList.length > 0) {
    let currentStreak = 1;
    let maxStreak = 1;
    let currentStart = activeDatesList[0];
    let bestStart = activeDatesList[0];
    let bestEnd = activeDatesList[0];

    for (let i = 1; i < activeDatesList.length; i++) {
      const prev = new Date(activeDatesList[i - 1] + 'T00:00:00Z').getTime();
      const curr = new Date(activeDatesList[i] + 'T00:00:00Z').getTime();
      const diffDays = Math.round((curr - prev) / (1000 * 60 * 60 * 24));

      if (diffDays === 1) {
        currentStreak++;
        if (currentStreak > maxStreak) {
          maxStreak = currentStreak;
          bestStart = currentStart;
          bestEnd = activeDatesList[i];
        }
      } else if (diffDays > 1) {
        currentStreak = 1;
        currentStart = activeDatesList[i];
      }
    }

    computedStreak = maxStreak;
    if (!streakStartDate) streakStartDate = bestStart;
    if (!streakEndDate) streakEndDate = bestEnd;
  }

  // 5. Zero-session edge case
  if (totalSeconds === 0) {
    return <EmptyRecapFallback seasonDisplayName={seasonDisplayName} seasonKey={previousSeasonKey} />;
  }

  // 6. Rank calculations
  const isFirstSeason = !history && prevCarryoverRp === 0 && priorSessions.length === 0;

  let previousRP = 0;
  if (totalSeconds > 0) {
    previousRP = calculateSeasonRp(prevCarryoverRp, totalSeconds);
  } else if (history?.previous_rp) {
    previousRP = Number(history.previous_rp);
  } else if (profile?.season_rp) {
    previousRP = Math.max(Number(profile.season_rp), prevCarryoverRp);
  } else if (prevCarryoverRp > 0) {
    previousRP = prevCarryoverRp;
  }

  const softReset = calculateSeasonReset(previousRP);
  const previousRank = softReset.previousTier.fullTitle;
  const startingRP = softReset.newRP;
  const currentRank = softReset.newTier.fullTitle;
  const currentLiveRP = startingRP;

  const resolvedStreak = Math.max(computedStreak, profile?.streak_days || 0, Math.min(activeDays, 1));

  const payload = {
    seasonKey: previousSeasonKey,
    seasonDisplayName,
    totalSeconds,
    activeDays: Math.max(activeDays, 1),
    topSubject,
    topSubjectSeconds,
    subjectBreakdown,
    bestWeekday,
    peakHour,
    longestStreak: resolvedStreak,
    completedTasks,
    previousRank,
    previousRP,
    currentRank,
    startingRP,
    currentLiveRP,
    isFirstSeason,
    username: profile?.name || profile?.username || 'Scholar',
    activeDates: activeDatesList,
    streakStartDate,
    streakEndDate,
  };

  // 7. Cache in season_recaps table for future sub-100ms primary key lookups
  try {
    await supabase
      .from('season_recaps')
      .upsert({
        user_id: user.id,
        season_key: previousSeasonKey,
        data: payload,
      });
  } catch (saveErr) {
    // Non-fatal if table not created
  }

  return (
    <Suspense fallback={<RecapLoading />}>
      <RecapClientWrapper {...payload} />
    </Suspense>
  );
}
