import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabaseServer';
import { getSupabaseAdmin, withSupabaseAdminFallback } from '@/lib/server/supabaseAdmin';
import { validateAndSaveSession } from '@/lib/server/sessionValidation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface SyncEventRequest {
  event_id: string;
  entity_type: 'task' | 'subject' | 'setting' | 'session' | 'timer';
  action: 'create' | 'update' | 'delete' | 'upsert' | string;
  entity_id?: string;
  client_ts?: string;
  updated_at?: string;
  payload: Record<string, any>;
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    let user: any = null;
    let dbClient = supabase;

    // 1. Authenticate via Authorization Bearer JWT (mobile WebView / reliable) or SSR cookies
    let adminKeyHealthy = false;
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
            adminKeyHealthy = true;
          }
        } catch {}

        if (!user) {
          try {
            const { data: tokenData } = await supabase.auth.getUser(token);
            if (tokenData?.user) {
              user = tokenData.user;
              const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
              const anonKey =
                process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
                process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
                process.env.SUPABASE_ANON_KEY ||
                '';
              if (url && anonKey) {
                dbClient = createSupabaseClient(url, anonKey, {
                  global: { headers: { Authorization: `Bearer ${token}` } },
                });
              }
            }
          } catch {}
        }
      }
    }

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

    if (adminKeyHealthy) {
      try {
        const admin = getSupabaseAdmin();
        if (admin) dbClient = admin;
      } catch {}
    }

    const body = (await req.json().catch(() => null)) as SyncEventRequest;
    if (!body || !body.event_id || !body.entity_type) {
      return NextResponse.json(
        { success: false, error: 'event_id and entity_type are required.' },
        { status: 400 }
      );
    }

    const { event_id, entity_type, action, entity_id, updated_at, payload } = body;
    const incomingUpdatedAt = updated_at ? new Date(updated_at).getTime() : Date.now();

    const isUuid = (val?: string | null): val is string =>
      typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());

    const markEventProcessed = async () => {
      try {
        await dbClient.from('processed_timer_events').insert({
          event_id,
          user_id: user.id,
          event_type: `${entity_type}:${action}`,
          processed_at: new Date().toISOString(),
        });
      } catch {
        // Table check fallback
      }
    };

    // 2. Deduplication check via processed_timer_events table
    try {
      const { data: existingEvent } = await dbClient
        .from('processed_timer_events')
        .select('event_id')
        .eq('event_id', event_id)
        .maybeSingle();

      if (existingEvent) {
        return NextResponse.json({
          success: true,
          isDuplicate: true,
          message: 'Event was already processed.',
        });
      }
    } catch {
      // Table check fallback
    }

    // 3. Process entity writes with Last-Write-Wins (LWW) by updated_at
    if (entity_type === 'task') {
      const taskId = entity_id || payload.id;
      const validTaskUuid = isUuid(taskId) ? taskId.trim() : null;

      if (action === 'delete') {
        if (validTaskUuid) {
          const { error: delErr } = await dbClient
            .from('todos')
            .delete()
            .eq('id', validTaskUuid)
            .eq('user_id', user.id);
          if (delErr) {
            return NextResponse.json({ success: false, error: delErr.message }, { status: 500 });
          }
        }
        await markEventProcessed();
        return NextResponse.json({ success: true, action: 'deleted' });
      }

      // Check existing task for LWW conflict resolution
      if (validTaskUuid) {
        const { data: existingTask } = await dbClient
          .from('todos')
          .select('id, created_at')
          .eq('id', validTaskUuid)
          .eq('user_id', user.id)
          .maybeSingle();

        if (existingTask) {
          const existingTime = new Date(existingTask.created_at).getTime();
          if (existingTime > incomingUpdatedAt && action !== 'update') {
            await markEventProcessed();
            return NextResponse.json({
              success: true,
              rejected: true,
              reason: 'Superseded by newer server record',
            });
          }

          const updateFields: Record<string, any> = {};
          if (payload.task !== undefined) updateFields.task = payload.task;
          if (payload.is_completed !== undefined) updateFields.is_completed = payload.is_completed;
          if (payload.priority !== undefined) updateFields.priority = payload.priority;
          if (payload.due_date !== undefined) updateFields.due_date = payload.due_date;
          if (payload.estimated_minutes !== undefined) updateFields.estimated_minutes = payload.estimated_minutes;
          if (payload.subject_id !== undefined) updateFields.subject_id = isUuid(payload.subject_id) ? payload.subject_id : null;

          if (Object.keys(updateFields).length > 0) {
            const { error: updErr } = await dbClient
              .from('todos')
              .update(updateFields)
              .eq('id', validTaskUuid)
              .eq('user_id', user.id);
            if (updErr) {
              return NextResponse.json({ success: false, error: updErr.message }, { status: 500 });
            }
          }

          await markEventProcessed();
          return NextResponse.json({ success: true, action: 'updated', task: existingTask });
        }
      }

      // Insert new task (preserving client UUID when valid; idempotent on 23505)
      const insertTask: Record<string, any> = {
        ...(validTaskUuid ? { id: validTaskUuid } : {}),
        user_id: user.id,
        task: payload.task || 'Untitled Task',
        is_completed: Boolean(payload.is_completed),
        due_date: payload.due_date || new Date().toISOString().split('T')[0],
        priority: payload.priority || 'medium',
        estimated_minutes: payload.estimated_minutes || 30,
        subject_id: isUuid(payload.subject_id) ? payload.subject_id : null,
        created_at: payload.created_at || new Date(incomingUpdatedAt).toISOString(),
      };

      const { data: created, error } = await dbClient
        .from('todos')
        .insert([insertTask])
        .select()
        .single();

      if (error) {
        if (error.code === '23505' && validTaskUuid) {
          await markEventProcessed();
          return NextResponse.json({ success: true, isDuplicate: true, action: 'created' });
        }
        console.warn('[Sync API] Task insert error:', error);
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }
      await markEventProcessed();
      return NextResponse.json({ success: true, action: 'created', task: created });
    }

    if (entity_type === 'subject') {
      const subjectId = entity_id || payload.id;
      const validSubUuid = isUuid(subjectId) ? subjectId.trim() : null;

      if (action === 'delete') {
        if (validSubUuid) {
          const { error: delErr } = await dbClient
            .from('subjects')
            .update({ is_archived: true })
            .eq('id', validSubUuid)
            .eq('user_id', user.id);
          if (delErr && delErr.code !== '42703') {
            return NextResponse.json({ success: false, error: delErr.message }, { status: 500 });
          }
        }
        await markEventProcessed();
        return NextResponse.json({ success: true, action: 'deleted' });
      }

      let existingSub: any = null;
      if (validSubUuid) {
        const { data } = await dbClient
          .from('subjects')
          .select('id, updated_at, created_at')
          .eq('id', validSubUuid)
          .eq('user_id', user.id)
          .maybeSingle();
        existingSub = data;
      } else if (payload.name) {
        const { data } = await dbClient
          .from('subjects')
          .select('id, updated_at, created_at')
          .ilike('name', String(payload.name).trim())
          .eq('user_id', user.id)
          .maybeSingle();
        existingSub = data;
      }

      if (existingSub) {
        const existingTime = new Date(existingSub.updated_at || existingSub.created_at).getTime();
        if (existingTime > incomingUpdatedAt && action !== 'update') {
          await markEventProcessed();
          return NextResponse.json({
            success: true,
            rejected: true,
            reason: 'Superseded by newer server record',
          });
        }

        const updateFields: Record<string, any> = {};
        if (payload.name !== undefined) updateFields.name = String(payload.name).trim();
        if (payload.color !== undefined) updateFields.color = payload.color;
        if (payload.is_archived !== undefined) updateFields.is_archived = payload.is_archived;
        if (payload.daily_goal_minutes !== undefined) updateFields.daily_goal_minutes = payload.daily_goal_minutes;

        if (Object.keys(updateFields).length > 0) {
          const { error: updErr } = await dbClient
            .from('subjects')
            .update(updateFields)
            .eq('id', existingSub.id)
            .eq('user_id', user.id);
          if (updErr) {
            return NextResponse.json({ success: false, error: updErr.message }, { status: 500 });
          }
        }

        await markEventProcessed();
        return NextResponse.json({ success: true, action: 'updated', subject: existingSub });
      }

      // Insert subject (preserving valid UUID when available; idempotent on 23505)
      const insertSub: Record<string, any> = {
        ...(validSubUuid ? { id: validSubUuid } : {}),
        user_id: user.id,
        name: String(payload.name || 'General').trim(),
        color: payload.color || '#10b981',
        is_archived: Boolean(payload.is_archived),
        daily_goal_minutes: payload.daily_goal_minutes || 60,
      };

      let { data: created, error } = await dbClient
        .from('subjects')
        .insert([insertSub])
        .select()
        .single();

      if (error && error.code === '42703') {
        const { is_archived: _a, daily_goal_minutes: _g, ...minimalSub } = insertSub;
        const retry = await dbClient.from('subjects').insert([minimalSub]).select().single();
        created = retry.data;
        error = retry.error;
      }

      if (error) {
        if (error.code === '23505') {
          await markEventProcessed();
          return NextResponse.json({ success: true, isDuplicate: true, action: 'created' });
        }
        console.warn('[Sync API] Subject insert error:', error);
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }
      await markEventProcessed();
      return NextResponse.json({ success: true, action: 'created', subject: created });
    }

    if (entity_type === 'setting') {
      const settingKey = entity_id || payload.key;
      const settingVal = payload.value;

      if (settingKey && settingVal !== undefined) {
        // Persist to user's profile metadata or specific setting
        try {
          const updateObj: Record<string, any> = {};
          if (settingKey === 'study_mode') updateObj.study_mode = settingVal;
          if (settingKey === 'theme') updateObj.theme = settingVal;

          if (Object.keys(updateObj).length > 0) {
            await dbClient
              .from('profiles')
              .update(updateObj)
              .eq('id', user.id);
          }
        } catch {}
      }
      await markEventProcessed();
      return NextResponse.json({ success: true, action: 'setting_saved' });
    }

    if (entity_type === 'session') {
      // Validate and record session with full server validation & overlap protection
      const result = await validateAndSaveSession(dbClient, user, {
        ...payload,
        offline_synced: true,
      } as any);

      if (!result.success) {
        const errMsg = String(result.error || 'Failed to save session');
        const isPermanentInputError =
          /Invalid (started_at|ended_at)|started_at timestamp is required|ended_at cannot precede started_at|User ID is required/i.test(
            errMsg
          );
        return NextResponse.json(
          {
            success: false,
            error: errMsg,
            action: 'session_save_failed',
            result,
          },
          { status: isPermanentInputError ? 422 : 500 }
        );
      }

      await markEventProcessed();
      return NextResponse.json({
        success: result.success,
        action: 'session_saved',
        result,
        credited_seconds: result.credited_seconds,
        raw_seconds: result.raw_seconds,
        overlap_seconds_removed: result.overlap_seconds_removed,
        overlap_adjusted: result.overlap_adjusted,
      });
    }

    return NextResponse.json({ success: true, message: 'Processed' });
  } catch (err: any) {
    console.error('[Sync API] Server error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Server error' },
      { status: 500 }
    );
  }
}
