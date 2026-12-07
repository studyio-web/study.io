import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  generateClientUuid,
  isUuidString,
  mergeSubjectsWithOutbox,
  mergeTasksWithOutbox,
} from '../src/lib/offlineMerge';
import type { SyncOutboxEvent } from '../src/lib/syncOutbox';

describe('Offline UI Cache & Non-Overwriting Reconnect Merge', () => {
  it('generates valid UUIDs for offline records and validates UUID strings cleanly', () => {
    const id = generateClientUuid();
    assert.equal(isUuidString(id), true);
    assert.equal(isUuidString('temp-1234'), false);
    assert.equal(isUuidString('sub-1234'), false);
  });

  it('merges remote subjects with queued offline creates, renames, and archives without overwriting', () => {
    const uid = 'user-1111';
    const existingUuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const archiveUuid = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const createdOfflineUuid = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

    const remoteSubjects = [
      { id: existingUuid, name: 'Math', color: '#10b981', userId: uid, is_archived: false },
      { id: archiveUuid, name: 'Old Sub', color: '#64748b', userId: uid, is_archived: false },
    ];

    const outboxEvents: SyncOutboxEvent[] = [
      {
        event_id: 'ev-1',
        entity_type: 'subject',
        action: 'update',
        entity_id: existingUuid,
        client_ts: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        payload: { id: existingUuid, user_id: uid, name: 'Advanced Calculus', color: '#3b82f6' },
        attempts: 0,
        last_attempt: 0,
      },
      {
        event_id: 'ev-2',
        entity_type: 'subject',
        action: 'delete',
        entity_id: archiveUuid,
        client_ts: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        payload: { id: archiveUuid, user_id: uid },
        attempts: 0,
        last_attempt: 0,
      },
      {
        event_id: 'ev-3',
        entity_type: 'subject',
        action: 'create',
        entity_id: createdOfflineUuid,
        client_ts: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        payload: { id: createdOfflineUuid, user_id: uid, name: 'Organic Chem', color: '#f59e0b' },
        attempts: 0,
        last_attempt: 0,
      },
    ];

    const merged = mergeSubjectsWithOutbox(
      remoteSubjects,
      [{ id: 'sub-legacy-local', name: 'Local Physics', color: '#ec4899', userId: uid, is_archived: false }],
      outboxEvents,
      uid
    );

    const edited = merged.find((s) => s.id === existingUuid);
    assert.equal(edited?.name, 'Advanced Calculus');
    assert.equal(edited?.color, '#3b82f6');

    const archived = merged.find((s) => s.id === archiveUuid);
    assert.equal(archived?.is_archived, true);

    const created = merged.find((s) => s.id === createdOfflineUuid);
    assert.equal(created?.name, 'Organic Chem');

    const legacyLocal = merged.find((s) => s.id === 'sub-legacy-local');
    assert.equal(legacyLocal?.name, 'Local Physics');
  });

  it('preserves cached UUID subjects when remoteSubjects is empty (offline or fetch error)', () => {
    const uid = 'user-1111';
    const uuidA = '11111111-1111-4111-8111-111111111111';
    const uuidB = '22222222-2222-4222-8222-222222222222';
    const localCached = [
      { id: uuidA, name: 'Mathematics', color: '#10b981', userId: uid, is_archived: false },
      { id: uuidB, name: 'Physics', color: '#3b82f6', userId: uid, is_archived: false },
    ];

    const merged = mergeSubjectsWithOutbox([], localCached, [], uid);
    assert.equal(merged.length, 2);
    assert.equal(merged.some((s) => s.id === uuidA && s.name === 'Mathematics'), true);
    assert.equal(merged.some((s) => s.id === uuidB && s.name === 'Physics'), true);
  });

  it('merges remote tasks with queued offline toggles, edits, deletes, and creations without overwriting', () => {
    const uid = 'user-1111';
    const toggleUuid = '11111111-1111-4111-8111-111111111111';
    const deleteUuid = '22222222-2222-4222-8222-222222222222';
    const createdUuid = '33333333-3333-4333-8333-333333333333';

    const remoteTasks = [
      { id: toggleUuid, user_id: uid, task: 'Read Ch 4', is_completed: false, created_at: '2026-12-06T10:00:00Z' },
      { id: deleteUuid, user_id: uid, task: 'Obsolete task', is_completed: false, created_at: '2026-12-06T11:00:00Z' },
    ];

    const outboxEvents: SyncOutboxEvent[] = [
      {
        event_id: 'ev-t1',
        entity_type: 'task',
        action: 'update',
        entity_id: toggleUuid,
        client_ts: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        payload: { id: toggleUuid, user_id: uid, is_completed: true, task: 'Read Ch 4 & 5' },
        attempts: 0,
        last_attempt: 0,
      },
      {
        event_id: 'ev-t2',
        entity_type: 'task',
        action: 'delete',
        entity_id: deleteUuid,
        client_ts: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        payload: { id: deleteUuid, user_id: uid },
        attempts: 0,
        last_attempt: 0,
      },
      {
        event_id: 'ev-t3',
        entity_type: 'task',
        action: 'create',
        entity_id: createdUuid,
        client_ts: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        payload: { id: createdUuid, user_id: uid, task: 'Offline created task', is_completed: false },
        attempts: 0,
        last_attempt: 0,
      },
    ];

    const merged = mergeTasksWithOutbox(remoteTasks, [], outboxEvents, uid);

    const toggled = merged.find((t) => t.id === toggleUuid);
    assert.equal(toggled?.is_completed, true);
    assert.equal(toggled?.task, 'Read Ch 4 & 5');

    assert.equal(merged.some((t) => t.id === deleteUuid), false, 'Deleted offline task must remain removed');

    const added = merged.find((t) => t.id === createdUuid);
    assert.equal(added?.task, 'Offline created task');
  });

  it('removes legacy offline_app.html and SW offline error UI completely', () => {
    const offlineAssetPath = path.join(process.cwd(), 'android', 'app', 'src', 'main', 'assets', 'offline_app.html');
    assert.equal(fs.existsSync(offlineAssetPath), false, 'offline_app.html asset must be deleted');

    const swSrc = fs.readFileSync(path.join(process.cwd(), 'public', 'sw.js'), 'utf8');
    assert.equal(swSrc.includes('buildOfflineFallbackResponse'), false);
    assert.equal(swSrc.includes('You are offline'), false);
  });
});
