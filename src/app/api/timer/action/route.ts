import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabaseServer';
import { getSupabaseAdmin, withSupabaseAdminFallback } from '@/lib/server/supabaseAdmin';
import { getActiveUltraLock } from '@/lib/timerUltraLock';
import {
  STILL_STUDYING_AFTER_HOURS,
  CONFIRM_WINDOW_MINUTES,
  ABSOLUTE_MAX_SESSION_HOURS,
  PAUSED_SESSION_AUTO_CLOSE_HOURS,
} from '@/config/timerConfig';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface TimerActionRequest {
  action: 'start' | 'pause' | 'resume' | 'stop' | 'confirm' | 'checkpoint';
  session_id: string;
  expected_version?: number;
  event_id?: string;
  client_ts?: string;
  mode?: string;
  subject_id?: string | null;
  accumulated_seconds?: number;
  planned_duration_seconds?: number | null;
  is_ultra?: boolean;
  device_id?: string;
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    let user: any = null;
    let userScopedClient = supabase;

    // 1. Authenticate via cookies or Authorization Bearer header
    const {
      data: { user: cookieUser },
    } = await supabase.auth.getUser();

    let adminKeyHealthy = false;
    if (cookieUser) {
      user = cookieUser;
    } else {
      const authHeader = req.headers.get('authorization');
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.substring(7).trim();
        try {
          const { data: adminUser } = await withSupabaseAdminFallback(async (client) => {
            const res = await client.auth.getUser(token);
            return { data: res.data?.user ?? null, error: res.error };
          });
          if (adminUser) {
            user = adminUser;
            adminKeyHealthy = true;
          }
        } catch {}

        if (!user) {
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
                userScopedClient = createSupabaseClient(url, key, {
                  global: { headers: { Authorization: `Bearer ${token}` } },
                  auth: { persistSession: false, autoRefreshToken: false },
                });
              }
            }
          } catch { }
        }
      }
    }

    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Session missing or expired.' },
        { status: 401 }
      );
    }

    const body = (await req.json()) as TimerActionRequest;
    const { action, session_id, expected_version, event_id, client_ts, device_id } = body;

    if (!session_id || !action) {
      return NextResponse.json(
        { success: false, error: 'action and session_id are required.' },
        { status: 400 }
      );
    }

    let dbClient = userScopedClient;
    if (adminKeyHealthy) {
      try {
        const admin = getSupabaseAdmin();
        if (admin) dbClient = admin;
      } catch { }
    }

    const serverNow = new Date();

    // Event deduplication check if event_id is supplied
    if (event_id) {
      const { data: existingEvent } = await dbClient
        .from('processed_timer_events')
        .select('event_id')
        .eq('event_id', event_id)
        .maybeSingle();

      if (existingEvent) {
        // Already processed, return current active session idempotently
        const { data: currentActive } = await dbClient
          .from('active_sessions')
          .select('*')
          .eq('user_id', user.id)
          .maybeSingle();

        return NextResponse.json({
          success: true,
          isDuplicateEvent: true,
          session: currentActive,
        });
      }

      // Record event
      try {
        await dbClient.from('processed_timer_events').insert({
          event_id,
          session_id,
          user_id: user.id,
          event_type: action,
          processed_at: serverNow.toISOString(),
        });
      } catch { }
    }

    // Process action
    let resultPayload: any = { success: true };

    if (action === 'start') {
      // 1. Inspect existing active session
      const { data: existingActive } = await dbClient
        .from('active_sessions')
        .select('*')
        .eq('user_id', user.id)
        .maybeSingle();

      // A. Idempotency: Duplicate start calls with same session_id return existing session
      const existingSessMatch = String(existingActive?.device_id || '').match(/#sess:([a-f0-9-]+)/i);
      const existingSessId = existingActive?.session_id || (existingSessMatch ? existingSessMatch[1] : null);
      if (existingActive && existingSessId && existingSessId === session_id && (existingActive.status === 'running' || existingActive.status === 'paused')) {
        return NextResponse.json({ success: true, is_duplicate: true, session: existingActive });
      }

      // B. Ultra strict lock check on start: reject starting new session if existing session is locked (both new and legacy schemas)
      const startUltraLock = getActiveUltraLock(existingActive, serverNow.getTime());
      if (startUltraLock.locked && existingSessId !== session_id) {
        return NextResponse.json(
          {
            error: 'ULTRA_LOCKED',
            message: 'Cannot start a new session while an active Ultra Strict session is locked.',
            remaining_seconds: startUltraLock.remainingSec,
            ultra_ends_at: startUltraLock.ultraEndsAt,
            session: existingActive,
          },
          { status: 423 }
        );
      }

      // C. No Silent Discard: If previous non-Ultra session was running or paused with > 0 focus seconds, save it
      if (existingActive && (existingActive.status === 'running' || existingActive.status === 'paused')) {
        let prevDuration = Number(existingActive.accumulated_seconds) || 0;
        let prevEnd = serverNow;

        if (existingActive.status === 'running' && existingActive.started_at) {
          const runSlice = Math.max(0, Math.floor((serverNow.getTime() - new Date(existingActive.started_at).getTime()) / 1000));
          prevDuration += runSlice;
        } else if (existingActive.status === 'paused' && existingActive.last_paused_at) {
          prevEnd = new Date(existingActive.last_paused_at);
        }

        // Apply 12h stopwatch limit clipping or countdown limits
        if (existingActive.mode === 'stopwatch' && !existingActive.planned_end_at) {
          const startDate = existingActive.started_at ? new Date(existingActive.started_at) : serverNow;
          if (existingActive.confirmed_until && new Date(existingActive.confirmed_until).getTime() > (startDate.getTime() + STILL_STUDYING_AFTER_HOURS * 3600 * 1000)) {
            const maxSec = Math.min(
              Math.floor((new Date(existingActive.confirmed_until).getTime() - startDate.getTime()) / 1000),
              ABSOLUTE_MAX_SESSION_HOURS * 3600
            );
            prevDuration = Math.min(prevDuration, maxSec);
          } else {
            prevDuration = Math.min(prevDuration, STILL_STUDYING_AFTER_HOURS * 3600);
          }
        } else if (existingActive.mode === 'countdown' || existingActive.planned_end_at) {
          let plannedSec = 0;
          if (existingActive.planned_end_at && existingActive.started_at) {
            plannedSec = Math.floor((new Date(existingActive.planned_end_at).getTime() - new Date(existingActive.started_at).getTime()) / 1000);
          } else if (existingActive.pomodoro_duration_seconds) {
            plannedSec = Number(existingActive.pomodoro_duration_seconds);
          }
          plannedSec = Math.min(plannedSec, 90000);
          if (plannedSec > 0) {
            prevDuration = Math.min(prevDuration, plannedSec);
          }
        }

        if (prevDuration > 0 && existingActive.session_id) {
          const prevStart = new Date(prevEnd.getTime() - prevDuration * 1000);
          await dbClient.from('study_sessions').upsert({
            user_id: user.id,
            session_id: existingActive.session_id,
            subject_id: existingActive.subject_id,
            duration_seconds: prevDuration,
            started_at: prevStart.toISOString(),
            ended_at: prevEnd.toISOString(),
            mode: existingActive.mode || 'stopwatch',
            offline_synced: false,
            client_skew_ms: 0,
          }, { onConflict: 'session_id' });
        }
      }

      const plannedSec = Number(body.planned_duration_seconds) || null;
      const isUltra = Boolean(body.is_ultra);
      const mode = body.mode || 'stopwatch';
      const subjectId = body.subject_id || null;

      let plannedEnd: Date | null = null;
      let ultraEnds: Date | null = null;

      if (plannedSec && plannedSec > 0) {
        // Allow countdown lengths up to 24h exactly
        const clampedPlannedSec = Math.min(24 * 3600, plannedSec);
        plannedEnd = new Date(serverNow.getTime() + clampedPlannedSec * 1000);
        if (isUltra) {
          ultraEnds = plannedEnd;
        }
      }

      // Default confirmed_until window ONLY for open-ended stopwatch sessions
      // For countdown and Ultra, leave it null and use planned_end_at as the limit
      const confirmedUntil = mode === 'stopwatch'
        ? new Date(serverNow.getTime() + STILL_STUDYING_AFTER_HOURS * 3600 * 1000)
        : null;

      const clientTsDate = client_ts ? new Date(client_ts) : serverNow;
      const skewMs = Math.round(serverNow.getTime() - clientTsDate.getTime());

      const activeRecord = {
        user_id: user.id,
        session_id,
        session_created_at: serverNow.toISOString(),
        status: 'running',
        mode,
        subject_id: subjectId,
        started_at: serverNow.toISOString(),
        accumulated_seconds: 0,
        accumulated_ms: 0,
        pomodoro_duration_seconds: plannedSec,
        planned_end_at: plannedEnd ? plannedEnd.toISOString() : null,
        is_ultra: isUltra,
        ultra_ends_at: ultraEnds ? ultraEnds.toISOString() : null,
        confirmed_until: confirmedUntil ? confirmedUntil.toISOString() : null,
        device_id: device_id || null,
        version: 1,
        client_skew_ms: skewMs,
        last_paused_at: null,
        updated_at: serverNow.toISOString(),
      };

      let { data, error } = await dbClient
        .from('active_sessions')
        .upsert(activeRecord, { onConflict: 'user_id' })
        .select()
        .single();

      if (error && (error.code === '42703' || error.message?.toLowerCase().includes('column'))) {
        const legacyRecord = {
          user_id: user.id,
          status: 'running',
          mode: mode === 'pomodoro' ? 'pomodoro' : 'stopwatch',
          subject_id: subjectId,
          started_at: serverNow.toISOString(),
          accumulated_seconds: 0,
          pomodoro_duration_seconds: plannedSec,
          device_id: device_id || null,
          updated_at: serverNow.toISOString(),
        };
        const retry = await dbClient
          .from('active_sessions')
          .upsert(legacyRecord, { onConflict: 'user_id' })
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        console.error('[Timer Action] Error upserting start_session:', error);
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }

      resultPayload = { success: true, session: data || activeRecord };
    } else if (action === 'pause') {
      const { data: active, error: fetchErr } = await dbClient
        .from('active_sessions')
        .select('*')
        .eq('user_id', user.id)
        .maybeSingle();

      if (fetchErr || !active) {
        return NextResponse.json({ success: true, session: null });
      }

      // Check version
      if (typeof expected_version === 'number' && active.version !== expected_version) {
        return NextResponse.json(
          {
            error: 'VERSION_CONFLICT',
            current_version: active.version,
            session: active,
          },
          { status: 409 }
        );
      }

      // ULTRA STRICT ENFORCEMENT
      const pauseUltraLock = getActiveUltraLock(active, serverNow.getTime());
      if (pauseUltraLock.locked) {
        return NextResponse.json(
          {
            error: 'ULTRA_LOCKED',
            message: 'Ultra Strict mode is sealed and cannot be paused.',
            remaining_seconds: pauseUltraLock.remainingSec,
            ultra_ends_at: pauseUltraLock.ultraEndsAt,
            session: active,
          },
          { status: 423 }
        );
      }

      let addedMs = 0;
      if (active.started_at && active.status === 'running') {
        addedMs = Math.max(0, serverNow.getTime() - new Date(active.started_at).getTime());
      }
      const totalAccumMs = (Number(active.accumulated_ms) || 0) + addedMs;

      const updateData = {
        status: 'paused',
        started_at: null,
        last_paused_at: serverNow.toISOString(),
        accumulated_ms: totalAccumMs,
        accumulated_seconds: Math.floor(totalAccumMs / 1000),
        version: (active.version || 1) + 1,
        device_id: device_id || active.device_id,
        updated_at: serverNow.toISOString(),
      };

      let { data, error } = await dbClient
        .from('active_sessions')
        .update(updateData)
        .eq('user_id', user.id)
        .select()
        .single();

      if (error && (error.code === '42703' || error.message?.toLowerCase().includes('column'))) {
        const legacyUpdate = {
          status: 'paused',
          started_at: null,
          accumulated_seconds: Math.floor(totalAccumMs / 1000),
          device_id: device_id || active.device_id,
          updated_at: serverNow.toISOString(),
        };
        const retry = await dbClient
          .from('active_sessions')
          .update(legacyUpdate)
          .eq('user_id', user.id)
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }
      resultPayload = { success: true, session: data };
    } else if (action === 'resume') {
      const { data: active, error: fetchErr } = await dbClient
        .from('active_sessions')
        .select('*')
        .eq('user_id', user.id)
        .maybeSingle();

      if (fetchErr || !active) {
        return NextResponse.json({ success: true, session: null });
      }

      // Auto-close if paused > 24 hours
      if (active.last_paused_at) {
        const pauseAgeHours = (serverNow.getTime() - new Date(active.last_paused_at).getTime()) / (3600 * 1000);
        if (pauseAgeHours >= PAUSED_SESSION_AUTO_CLOSE_HOURS) {
          await dbClient
            .from('active_sessions')
            .update({
              status: 'idle',
              started_at: null,
              accumulated_seconds: 0,
              accumulated_ms: 0,
              version: (active.version || 1) + 1,
              updated_at: serverNow.toISOString(),
            })
            .eq('user_id', user.id);

          return NextResponse.json(
            {
              error: 'PAUSED_EXPIRED',
              message: 'Session was closed after being paused for more than 24 hours.',
            },
            { status: 410 }
          );
        }
      }

      if (typeof expected_version === 'number' && active.version !== expected_version) {
        return NextResponse.json(
          {
            error: 'VERSION_CONFLICT',
            current_version: active.version,
            session: active,
          },
          { status: 409 }
        );
      }

      const updateData = {
        status: 'running',
        started_at: serverNow.toISOString(),
        last_paused_at: null,
        version: (active.version || 1) + 1,
        device_id: device_id || active.device_id,
        updated_at: serverNow.toISOString(),
      };

      let { data, error } = await dbClient
        .from('active_sessions')
        .update(updateData)
        .eq('user_id', user.id)
        .select()
        .single();

      if (error && (error.code === '42703' || error.message?.toLowerCase().includes('column'))) {
        const legacyUpdate = {
          status: 'running',
          started_at: serverNow.toISOString(),
          device_id: device_id || active.device_id,
          updated_at: serverNow.toISOString(),
        };
        const retry = await dbClient
          .from('active_sessions')
          .update(legacyUpdate)
          .eq('user_id', user.id)
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }
      resultPayload = { success: true, session: data };
    } else if (action === 'stop') {
      const { data: active } = await dbClient
        .from('active_sessions')
        .select('*')
        .eq('user_id', user.id)
        .maybeSingle();

      if (!active || active.status === 'idle') {
        return NextResponse.json({ success: true, duration_seconds: 0, session: null });
      }

      // Check version conflict if expected_version is provided
      if (typeof expected_version === 'number' && active.version !== expected_version) {
        return NextResponse.json(
          {
            error: 'VERSION_CONFLICT',
            current_version: active.version,
            session: active,
          },
          { status: 409 }
        );
      }

      // ULTRA STRICT ENFORCEMENT
      const stopUltraLock = getActiveUltraLock(active, serverNow.getTime());
      if (stopUltraLock.locked) {
        return NextResponse.json(
          {
            error: 'ULTRA_LOCKED',
            message: 'Ultra Strict mode is sealed until the countdown finishes.',
            remaining_seconds: stopUltraLock.remainingSec,
            ultra_ends_at: stopUltraLock.ultraEndsAt,
            session: active,
          },
          { status: 423 }
        );
      }

      // Offline stops calculation:
      let effectiveEnd = serverNow;
      let isOfflineSynced = false;
      let clientSkew = 0;
      const clientTsDate = body.client_ts ? new Date(body.client_ts) : null;
      if (clientTsDate && !isNaN(clientTsDate.getTime())) {
        const clientSkewMs = serverNow.getTime() - clientTsDate.getTime();
        clientSkew = clientSkewMs;
        if (clientSkewMs > 30000) {
          isOfflineSynced = true;
          // Clamp client stop time to [started_at / last_paused_at / updated_at, now()]
          const startBound = active.started_at
            ? new Date(active.started_at)
            : (active.last_paused_at ? new Date(active.last_paused_at) : (active.updated_at ? new Date(active.updated_at) : serverNow));
          const clampedMs = Math.max(startBound.getTime(), Math.min(serverNow.getTime(), clientTsDate.getTime()));
          effectiveEnd = new Date(clampedMs);
        }
      }

      // Paused session auto-close: if paused for >= 24 hours, credit accumulated time up to pause point
      if (active.status === 'paused' && active.last_paused_at) {
        const pauseAgeHours = (serverNow.getTime() - new Date(active.last_paused_at).getTime()) / (3600 * 1000);
        if (pauseAgeHours >= PAUSED_SESSION_AUTO_CLOSE_HOURS) {
          effectiveEnd = new Date(active.last_paused_at);
        }
      }

      // Calculate authoritative duration
      let totalMs = Number(active.accumulated_ms) || 0;
      if (active.status === 'running' && active.started_at) {
        totalMs += Math.max(0, effectiveEnd.getTime() - new Date(active.started_at).getTime());
      }
      let finalSeconds = Math.max(0, Math.floor(totalMs / 1000));

      // 12h / 24h still studying cap ONLY for open-ended stopwatch sessions
      if (active.mode === 'stopwatch' && !active.planned_end_at) {
        let maxAllowed = STILL_STUDYING_AFTER_HOURS * 3600;
        if (active.confirmed_until) {
          const confDate = new Date(active.confirmed_until);
          const startDate = active.started_at ? new Date(active.started_at) : serverNow;
          const confirmedSpan = Math.floor((confDate.getTime() - startDate.getTime()) / 1000);
          maxAllowed = Math.min(ABSOLUTE_MAX_SESSION_HOURS * 3600, confirmedSpan);
        }
        finalSeconds = Math.min(finalSeconds, maxAllowed);
      } else if (
        active.mode === 'countdown' ||
        active.mode === 'pomodoro' ||
        active.planned_end_at
      ) {
        // For countdown, Pomodoro, and Ultra:
        // The credited time is min(elapsed, planned_end_at - started_at), NEVER clipped by the 12h rule.
        let plannedDuration = 0;
        if (active.planned_end_at && active.started_at) {
          plannedDuration = Math.floor((new Date(active.planned_end_at).getTime() - new Date(active.started_at).getTime()) / 1000);
        } else if (active.pomodoro_duration_seconds) {
          plannedDuration = Number(active.pomodoro_duration_seconds);
        }

        // Allow added time (+5m snooze) up to 25h (90,000s) maximum
        plannedDuration = Math.min(plannedDuration, 90000);

        if (plannedDuration > 0) {
          finalSeconds = Math.min(finalSeconds, plannedDuration);
        }
      }

      const effectiveStart = new Date(effectiveEnd.getTime() - finalSeconds * 1000);

      let savedRecord: any = null;
      if (finalSeconds > 0) {
        const insertPayload: any = {
          user_id: user.id,
          session_id,
          client_session_id: session_id,
          subject_id: active.subject_id || null,
          duration_seconds: finalSeconds,
          started_at: effectiveStart.toISOString(),
          ended_at: effectiveEnd.toISOString(),
          mode: active.mode || 'stopwatch',
          offline_synced: isOfflineSynced,
          client_skew_ms: clientSkew,
        };

        let { data: inserted, error: insertErr } = await dbClient
          .from('study_sessions')
          .insert([insertPayload])
          .select()
          .single();

        if (insertErr && (insertErr.code === '42703' || insertErr.message?.toLowerCase().includes('column'))) {
          const compatPayload: any = {
            user_id: user.id,
            client_session_id: session_id,
            subject_id: active.subject_id || null,
            duration_seconds: finalSeconds,
            started_at: effectiveStart.toISOString(),
            ended_at: effectiveEnd.toISOString(),
            mode: active.mode || 'stopwatch',
          };
          const retry1 = await dbClient
            .from('study_sessions')
            .insert([compatPayload])
            .select()
            .single();
          inserted = retry1.data;
          insertErr = retry1.error;

          if (insertErr && insertErr.code === '42703') {
            const { client_session_id: _omit, ...minPayload } = compatPayload;
            const retry2 = await dbClient
              .from('study_sessions')
              .insert([minPayload])
              .select()
              .single();
            inserted = retry2.data;
            insertErr = retry2.error;
          }
        }

        if (insertErr && insertErr.code === '23505') {
          // Idempotent duplicate catch
          const { data: dup } = await dbClient
            .from('study_sessions')
            .select('*')
            .eq('client_session_id', session_id)
            .maybeSingle();
          savedRecord = dup || insertPayload;
        } else if (insertErr) {
          console.error('[TimerActionAPI] Failed to insert study_sessions on stop:', insertErr);
          return NextResponse.json(
            { error: insertErr.message || 'Failed to save study session', code: insertErr.code },
            { status: 500 }
          );
        } else {
          savedRecord = inserted || insertPayload;
        }
      }

      // Reset active_sessions (compatible with both full and legacy schemas)
      const fullReset = {
        status: 'idle',
        started_at: null,
        accumulated_seconds: 0,
        accumulated_ms: 0,
        is_ultra: false,
        ultra_ends_at: null,
        planned_end_at: null,
        confirmed_until: null,
        last_paused_at: null,
        version: (active.version || 1) + 1,
        device_id: device_id || active.device_id,
        updated_at: serverNow.toISOString(),
      };
      const { error: resetErr } = await dbClient
        .from('active_sessions')
        .update(fullReset)
        .eq('user_id', user.id);

      if (resetErr && resetErr.code === '42703') {
        await dbClient
          .from('active_sessions')
          .update({
            status: 'idle',
            started_at: null,
            accumulated_seconds: 0,
            device_id: device_id || active.device_id,
            updated_at: serverNow.toISOString(),
          })
          .eq('user_id', user.id);
      }

      resultPayload = {
        success: true,
        duration_seconds: finalSeconds,
        session: savedRecord,
      };
    } else if (action === 'confirm') {
      const { data: active } = await dbClient
        .from('active_sessions')
        .select('*')
        .eq('user_id', user.id)
        .eq('session_id', session_id)
        .maybeSingle();

      if (!active) {
        return NextResponse.json({ success: false, error: 'SESSION_NOT_FOUND' }, { status: 404 });
      }

      if (active.mode !== 'stopwatch' || active.planned_end_at) {
        return NextResponse.json(
          { error: 'INVALID_MODE', message: 'Confirm still studying is only available for open-ended stopwatch sessions.' },
          { status: 400 }
        );
      }

      const startDate = active.started_at ? new Date(active.started_at) : serverNow;
      const absoluteMaxDate = new Date(startDate.getTime() + ABSOLUTE_MAX_SESSION_HOURS * 3600 * 1000);
      const extendedDate = new Date(serverNow.getTime() + STILL_STUDYING_AFTER_HOURS * 3600 * 1000);
      const newConfirmedUntil = extendedDate < absoluteMaxDate ? extendedDate : absoluteMaxDate;

      const { data, error } = await dbClient
        .from('active_sessions')
        .update({
          confirmed_until: newConfirmedUntil.toISOString(),
          version: (active.version || 1) + 1,
          device_id: device_id || active.device_id,
          updated_at: serverNow.toISOString(),
        })
        .eq('user_id', user.id)
        .eq('session_id', session_id)
        .select()
        .single();

      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }

      resultPayload = {
        success: true,
        confirmed_until: newConfirmedUntil.toISOString(),
        session: data,
      };
    } else if (action === 'checkpoint') {
      const updatePatch: Record<string, any> = {
        updated_at: serverNow.toISOString(),
      };
      if (typeof body.accumulated_seconds === 'number' && Number.isFinite(body.accumulated_seconds)) {
        updatePatch.accumulated_seconds = Math.max(0, Math.floor(body.accumulated_seconds));
      }

      const { data, error } = await dbClient
        .from('active_sessions')
        .update(updatePatch)
        .eq('user_id', user.id)
        .eq('status', 'running')
        .select()
        .maybeSingle();

      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }

      resultPayload = {
        success: true,
        session: data,
      };
    }

    return NextResponse.json(resultPayload);
  } catch (err: any) {
    console.error('[Timer Action] Unhandled server error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Server error processing timer action.' },
      { status: 500 }
    );
  }
}
