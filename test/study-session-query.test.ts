import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  queryStudySessionsWithCreditedFallback,
  queryUserStudySessionsDetailed,
  resetStudySessionQueryCapabilities,
} from '../src/lib/studySessionQuery';

describe('studySessionQuery capability memoization', () => {
  it('remembers missing credited_seconds column after first 42703 and skips redundant failing queries', async () => {
    resetStudySessionQueryCapabilities();
    const seenSelects: string[] = [];

    const builder = async (cols: string) => {
      seenSelects.push(cols);
      if (cols.includes('credited_seconds')) {
        return { data: null, error: { code: '42703', message: 'column study_sessions.credited_seconds does not exist' } };
      }
      return { data: [{ user_id: 'u1', duration_seconds: 120 }], error: null };
    };

    const first = await queryStudySessionsWithCreditedFallback(
      builder,
      'user_id, credited_seconds, duration_seconds',
      'user_id, duration_seconds'
    );
    assert.equal(first.error, null);
    assert.equal(first.data?.[0]?.credited_seconds, 120);
    assert.deepEqual(seenSelects, [
      'user_id, credited_seconds, duration_seconds',
      'user_id, duration_seconds',
    ]);

    seenSelects.length = 0;

    const second = await queryStudySessionsWithCreditedFallback(
      builder,
      'user_id, credited_seconds, duration_seconds',
      'user_id, duration_seconds'
    );
    assert.equal(second.error, null);
    assert.equal(second.data?.[0]?.credited_seconds, 120);
    assert.deepEqual(seenSelects, ['user_id, duration_seconds']);
  });

  it('memoizes missing subjects join and credited_seconds in queryUserStudySessionsDetailed', async () => {
    resetStudySessionQueryCapabilities();
    const seenSelects: string[] = [];

    const fakeSupabase = {
      from: () => ({
        select: (cols: string) => {
          seenSelects.push(cols);
          return {
            eq: () => ({
              order: async () => {
                if (cols.includes('credited_seconds')) {
                  return { data: null, error: { code: '42703', message: 'credited_seconds missing' } };
                }
                if (cols.includes('subjects(')) {
                  return { data: null, error: { code: 'PGRST200', message: 'relationship not found' } };
                }
                return { data: [{ id: 's1', duration_seconds: 300 }], error: null };
              },
            }),
          };
        },
      }),
    };

    const res1 = await queryUserStudySessionsDetailed(fakeSupabase, 'user-1');
    assert.equal(res1.error, null);
    assert.equal(res1.data?.[0]?.credited_seconds, 300);
    assert.equal(seenSelects.length, 3);

    seenSelects.length = 0;

    const res2 = await queryUserStudySessionsDetailed(fakeSupabase, 'user-1');
    assert.equal(res2.error, null);
    assert.equal(res2.data?.[0]?.credited_seconds, 300);
    assert.equal(seenSelects.length, 1);
  });
});
