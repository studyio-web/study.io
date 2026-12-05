/**
 * Shared helper for querying `study_sessions` without repeating guaranteed 400 (`42703`)
 * roundtrips when optional schema columns (e.g. `credited_seconds`) are absent.
 */

let creditedSecondsSupported: boolean | null = null;
let subjectsJoinSupported: boolean | null = null;

export function isCreditedSecondsError(error: any): boolean {
  if (!error) return false;
  const msg = String(error.message || '').toLowerCase();
  return error.code === '42703' || msg.includes('credited_seconds');
}

export function isSubjectsJoinError(error: any): boolean {
  if (!error) return false;
  const msg = String(error.message || '').toLowerCase();
  return (
    error.code === 'PGRST200' ||
    msg.includes('relationship') ||
    (msg.includes('subjects') && msg.includes('schema cache'))
  );
}

export function resetStudySessionQueryCapabilities(): void {
  creditedSecondsSupported = null;
  subjectsJoinSupported = null;
}

export async function queryStudySessionsWithCreditedFallback(
  builderFn: (cols: string) => any,
  withCreditedCols: string,
  withoutCreditedCols: string
): Promise<{ data: any[] | null; error: any }> {
  const tryWithCredited = creditedSecondsSupported !== false;
  const cols = tryWithCredited ? withCreditedCols : withoutCreditedCols;
  const { data, error } = await builderFn(cols);

  if (!error) {
    if (tryWithCredited) {
      creditedSecondsSupported = true;
    }
    return {
      data: tryWithCredited
        ? data
        : Array.isArray(data)
        ? data.map((r: any) => ({ ...r, credited_seconds: r.duration_seconds }))
        : data,
      error: null,
    };
  }

  if (tryWithCredited && isCreditedSecondsError(error)) {
    creditedSecondsSupported = false;
    const fallback = await builderFn(withoutCreditedCols);
    return {
      data: Array.isArray(fallback.data)
        ? fallback.data.map((r: any) => ({ ...r, credited_seconds: r.duration_seconds }))
        : fallback.data,
      error: fallback.error,
    };
  }

  return { data, error };
}

export async function queryUserStudySessionsDetailed(
  supabase: any,
  userId: string
): Promise<{ data: any[] | null; error: any }> {
  const tryJoin = subjectsJoinSupported !== false;
  const tryCredited = creditedSecondsSupported !== false;

  const buildCols = (credited: boolean, join: boolean) => {
    const base = credited
      ? 'id, user_id, subject_id, credited_seconds, duration_seconds, started_at, ended_at, notes, mode, client_session_id'
      : 'id, user_id, subject_id, duration_seconds, started_at, ended_at, notes, mode, client_session_id';
    return join ? `${base}, subjects(name, color)` : base;
  };

  const runQuery = (cols: string) => {
    const ordered = supabase
      .from('study_sessions')
      .select(cols)
      .eq('user_id', userId)
      .order('started_at', { ascending: false });
    return typeof ordered?.limit === 'function' ? ordered.limit(5000) : ordered;
  };

  let { data, error } = await runQuery(buildCols(tryCredited, tryJoin));

  if (error && tryCredited && isCreditedSecondsError(error)) {
    creditedSecondsSupported = false;
    const fb = await runQuery(buildCols(false, tryJoin));
    data = fb.data;
    error = fb.error;
  }

  if (error && tryJoin && (isSubjectsJoinError(error) || error.code === '42703')) {
    subjectsJoinSupported = false;
    const minimalCols = 'id, user_id, subject_id, duration_seconds, started_at, ended_at, notes, mode';
    const fb2 = await runQuery(minimalCols);
    data = fb2.data;
    error = fb2.error;
  }

  if (!error) {
    if (creditedSecondsSupported === null && tryCredited) creditedSecondsSupported = true;
    if (subjectsJoinSupported === null && tryJoin) subjectsJoinSupported = true;
    if (creditedSecondsSupported === false && Array.isArray(data)) {
      data = data.map((r: any) => ({ ...r, credited_seconds: r.duration_seconds }));
    }
  }

  return { data, error };
}
