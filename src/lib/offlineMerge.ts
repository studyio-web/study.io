import type { SyncOutboxEvent } from './syncOutbox';

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuidString(value?: string | null): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function generateClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface MergeableSubject {
  id: string;
  name: string;
  color?: string;
  userId?: string;
  createdAt?: string;
  is_archived?: boolean;
  daily_goal_minutes?: number;
  targetMinutesPerDay?: number;
}

/**
 * Merges cloud subjects with local cached subjects and pending syncOutbox subject events
 * so offline-created, edited, or archived subjects are never overwritten by stale cloud fetches.
 */
export function mergeSubjectsWithOutbox<T extends MergeableSubject>(
  remoteSubjects: T[],
  localSubjects: T[],
  outboxEvents: SyncOutboxEvent[],
  userId?: string | null
): T[] {
  const byId = new Map<string, T>();
  for (const s of remoteSubjects) {
    if (s && s.id) byId.set(s.id, { ...s });
  }

  const subjectEvents = outboxEvents.filter(
    (ev) =>
      ev &&
      ev.entity_type === 'subject' &&
      (!userId || !ev.payload?.user_id || ev.payload.user_id === userId)
  );

  for (const ev of subjectEvents) {
    const targetId = String(ev.entity_id || ev.payload?.id || '');
    if (!targetId) continue;

    if (ev.action === 'delete') {
      const existing = byId.get(targetId);
      if (existing) {
        byId.set(targetId, { ...existing, is_archived: true });
      }
      continue;
    }

    const existing = byId.get(targetId);
    if (ev.action === 'create' && !existing) {
      byId.set(targetId, {
        id: targetId,
        name: ev.payload?.name || 'General',
        color: ev.payload?.color || '#10B981',
        userId: ev.payload?.user_id || userId || '',
        createdAt: ev.client_ts || new Date().toISOString(),
        is_archived: Boolean(ev.payload?.is_archived),
        daily_goal_minutes: ev.payload?.daily_goal_minutes ?? 60,
        targetMinutesPerDay: ev.payload?.daily_goal_minutes ?? 60,
      } as T);
      continue;
    }

    if (existing) {
      byId.set(targetId, {
        ...existing,
        ...(ev.payload?.name !== undefined ? { name: ev.payload.name } : {}),
        ...(ev.payload?.color !== undefined ? { color: ev.payload.color } : {}),
        ...(ev.payload?.is_archived !== undefined ? { is_archived: Boolean(ev.payload.is_archived) } : {}),
        ...(ev.payload?.daily_goal_minutes !== undefined
          ? {
              daily_goal_minutes: ev.payload.daily_goal_minutes,
              targetMinutesPerDay: ev.payload.daily_goal_minutes,
            }
          : {}),
      });
    }
  }

  const deletedIds = new Set<string>();
  for (const ev of subjectEvents) {
    const targetId = String(ev.entity_id || ev.payload?.id || '');
    if (ev.action === 'delete' && targetId) deletedIds.add(targetId);
  }

  // Keep any local cached/unsynced subjects not yet returned by cloud (e.g. offline, fetch error, or not yet synced)
  for (const localSub of localSubjects) {
    if (!localSub || !localSub.id) continue;
    if (!byId.has(localSub.id)) {
      const hasSameName = Array.from(byId.values()).some(
        (r) => (r.name || '').trim().toLowerCase() === (localSub.name || '').trim().toLowerCase()
      );
      if (!hasSameName) {
        byId.set(
          localSub.id,
          deletedIds.has(localSub.id) ? { ...localSub, is_archived: true } : localSub
        );
      }
    }
  }

  return Array.from(byId.values());
}

export interface MergeableTask {
  id: string;
  task?: string;
  title?: string;
  is_completed?: boolean;
  completed?: boolean;
  priority?: string;
  due_date?: string;
  date?: string;
  estimated_minutes?: number;
  estimatedMinutes?: number;
  subject_id?: string | null;
  subjectId?: string;
  user_id?: string;
  userId?: string;
  created_at?: string;
  createdAt?: string;
}

/**
 * Applies pending syncOutbox task events onto remote task rows and retains unsynced offline creations
 * so offline task toggles, edits, deletions, and additions are never lost on reconnect pull.
 */
export function mergeTasksWithOutbox<T extends MergeableTask>(
  remoteTasks: T[],
  localTasks: T[],
  outboxEvents: SyncOutboxEvent[],
  userId?: string | null,
  buildTaskFromOutbox?: (ev: SyncOutboxEvent) => T
): T[] {
  const byId = new Map<string, T>();
  for (const t of remoteTasks) {
    if (t && t.id) byId.set(t.id, { ...t });
  }

  const taskEvents = outboxEvents.filter(
    (ev) =>
      ev &&
      ev.entity_type === 'task' &&
      (!userId || !ev.payload?.user_id || ev.payload.user_id === userId)
  );

  for (const ev of taskEvents) {
    const targetId = String(ev.entity_id || ev.payload?.id || '');
    if (!targetId) continue;

    if (ev.action === 'delete') {
      byId.delete(targetId);
      continue;
    }

    const existing = byId.get(targetId);
    if (ev.action === 'create' && !existing) {
      const localMatch = localTasks.find((t) => t && t.id === targetId);
      if (localMatch) {
        byId.set(targetId, { ...localMatch });
      } else if (buildTaskFromOutbox) {
        byId.set(targetId, buildTaskFromOutbox(ev));
      } else {
        byId.set(targetId, {
          id: targetId,
          user_id: ev.payload?.user_id || userId || undefined,
          userId: ev.payload?.user_id || userId || undefined,
          task: ev.payload?.task || ev.payload?.title || 'Untitled Task',
          title: ev.payload?.task || ev.payload?.title || 'Untitled Task',
          is_completed: Boolean(ev.payload?.is_completed ?? ev.payload?.completed),
          completed: Boolean(ev.payload?.is_completed ?? ev.payload?.completed),
          priority: ev.payload?.priority || 'medium',
          due_date: ev.payload?.due_date || ev.payload?.date,
          date: ev.payload?.due_date || ev.payload?.date,
          estimated_minutes: ev.payload?.estimated_minutes ?? ev.payload?.estimatedMinutes,
          estimatedMinutes: ev.payload?.estimated_minutes ?? ev.payload?.estimatedMinutes,
          subject_id: ev.payload?.subject_id ?? ev.payload?.subjectId ?? null,
          subjectId: ev.payload?.subject_id ?? ev.payload?.subjectId,
          created_at: ev.payload?.created_at || ev.client_ts || new Date().toISOString(),
          createdAt: ev.payload?.created_at || ev.client_ts || new Date().toISOString(),
        } as T);
      }
      continue;
    }

    if (existing) {
      const nextText = ev.payload?.task ?? ev.payload?.title;
      const nextDone = ev.payload?.is_completed ?? ev.payload?.completed;
      byId.set(targetId, {
        ...existing,
        ...(nextText !== undefined ? { task: nextText, title: nextText } : {}),
        ...(nextDone !== undefined ? { is_completed: Boolean(nextDone), completed: Boolean(nextDone) } : {}),
        ...(ev.payload?.priority !== undefined ? { priority: ev.payload.priority } : {}),
        ...(ev.payload?.due_date !== undefined ? { due_date: ev.payload.due_date, date: ev.payload.due_date } : {}),
        ...(ev.payload?.estimated_minutes !== undefined
          ? { estimated_minutes: ev.payload.estimated_minutes, estimatedMinutes: ev.payload.estimated_minutes }
          : {}),
        ...(ev.payload?.subject_id !== undefined ? { subject_id: ev.payload.subject_id, subjectId: ev.payload.subject_id } : {}),
      });
    }
  }

  // Also preserve legacy temp-/local-/todo- local items not yet matched in remoteTasks
  for (const localTask of localTasks) {
    if (!localTask || !localTask.id) continue;
    const isTemp =
      localTask.id.startsWith('temp-') ||
      localTask.id.startsWith('local-') ||
      localTask.id.startsWith('todo-');
    if (isTemp && !byId.has(localTask.id)) {
      const text = (localTask.task ?? localTask.title ?? '').trim();
      const createdAt = localTask.created_at ?? localTask.createdAt;
      const matched = Array.from(byId.values()).some(
        (r) => (r.task ?? r.title ?? '').trim() === text && (r.created_at ?? r.createdAt) === createdAt
      );
      if (!matched) {
        byId.set(localTask.id, localTask);
      }
    }
  }

  return Array.from(byId.values());
}
