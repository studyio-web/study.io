import { StudySession, Subject } from '../types';
import { getLocalDateString } from './dateUtils';
import {
  calculateNonOverlappingSeconds,
  expandSessionsWithLateNightGrace,
  LocalDaySessionSegment,
} from './nonOverlappingTime';

export interface WeeklyReportSummaryData {
  this_week_seconds: number;
  last_week_seconds: number;
  this_week_by_day: number[];
  last_week_by_day: number[];
  this_week_active_days: number;
  last_week_active_days: number;
  longest_session_seconds: number;
  top_subject: {
    subject_id: string | null;
    name: string;
    this_week_seconds: number;
    last_week_seconds: number;
    change_seconds: number;
  } | null;
  best_day: {
    day_index: number;
    day_name: string;
    seconds: number;
  } | null;
}

const WEEKDAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

function resolveMonday(date: Date): Date {
  const day = date.getDay();
  const diffToMon = day === 0 ? -6 : 1 - day;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + diffToMon, 12, 0, 0, 0);
}

/**
 * Builds Monday-to-Sunday week-over-week metrics directly from session history
 * using non-overlapping time merging and 4:00 AM late-night grace attribution so
 * the Weekly Report matches the rest of AnalyticsDashboard.
 */
export function buildClientWeeklyReport(
  sessions: StudySession[],
  subjects: Subject[] = [],
  now: Date = new Date()
): WeeklyReportSummaryData {
  const validSessions = (Array.isArray(sessions) ? sessions : []).filter((s) => {
    if (!s) return false;
    const mode = String((s as any).mode || '').toLowerCase();
    if (mode === 'pomodoro_break' || mode === 'break') return false;
    const rawName = (
      (s as any).subject_name ||
      s.subjectName ||
      (s as any).subject?.name ||
      (typeof (s as any).subject === 'string' ? (s as any).subject : '') ||
      ''
    )
      .trim()
      .toLowerCase();
    if (rawName === 'unassigned') return false;
    const duration = Number(
      (s as any).credited_seconds ??
        (s as any).creditedSeconds ??
        s.durationSeconds ??
        (s as any).duration_seconds ??
        (s as any).duration ??
        (s as any).seconds ??
        0
    );
    return duration > 0;
  });

  const graceSegments = expandSessionsWithLateNightGrace(validSessions);
  const segsByDate = new Map<string, typeof graceSegments>();
  for (const seg of graceSegments) {
    if (!seg.dateKey || seg.segmentSeconds <= 0) continue;
    const arr = segsByDate.get(seg.dateKey) || [];
    arr.push(seg);
    segsByDate.set(seg.dateKey, arr);
  }

  const thisWeekMon = resolveMonday(now);
  const lastWeekMon = new Date(
    thisWeekMon.getFullYear(),
    thisWeekMon.getMonth(),
    thisWeekMon.getDate() - 7,
    12,
    0,
    0,
    0
  );

  const thisWeekKeys: string[] = [];
  const lastWeekKeys: string[] = [];
  for (let i = 0; i < 7; i++) {
    thisWeekKeys.push(getLocalDateString(thisWeekMon, i));
    lastWeekKeys.push(getLocalDateString(lastWeekMon, i));
  }

  const this_week_by_day = thisWeekKeys.map((k) =>
    calculateNonOverlappingSeconds(segsByDate.get(k) || [])
  );
  const last_week_by_day = lastWeekKeys.map((k) =>
    calculateNonOverlappingSeconds(segsByDate.get(k) || [])
  );

  const thisWeekKeySet = new Set(thisWeekKeys);
  const lastWeekKeySet = new Set(lastWeekKeys);
  const thisWeekSegs = graceSegments.filter((seg) => thisWeekKeySet.has(seg.dateKey));
  const lastWeekSegs = graceSegments.filter((seg) => lastWeekKeySet.has(seg.dateKey));

  const this_week_seconds = this_week_by_day.reduce((acc, s) => acc + s, 0);
  const last_week_seconds = last_week_by_day.reduce((acc, s) => acc + s, 0);
  const this_week_active_days = this_week_by_day.filter((s) => s > 0).length;
  const last_week_active_days = last_week_by_day.filter((s) => s > 0).length;

  let longest_session_seconds = 0;
  for (const seg of thisWeekSegs) {
    const dur = Math.floor(
      Math.max(
        0,
        Number(
          (seg as any).credited_seconds ??
            seg.durationSeconds ??
            (seg as any).duration_seconds ??
            seg.segmentSeconds ??
            0
        )
      )
    );
    if (dur > longest_session_seconds) {
      longest_session_seconds = dur;
    }
  }

  let best_day: WeeklyReportSummaryData['best_day'] = null;
  let maxDaySec = 0;
  this_week_by_day.forEach((sec, idx) => {
    if (sec > maxDaySec) {
      maxDaySec = sec;
      best_day = {
        day_index: idx + 1,
        day_name: WEEKDAY_NAMES[idx],
        seconds: sec,
      };
    }
  });

  // Resolve top subject across this week and compare with last week
  const subjectList = Array.isArray(subjects) ? subjects : [];
  const resolveSubjectMeta = (seg: any) => {
    const subId = (seg.subjectId || seg.subject_id || '').trim();
    const rawSubName = (
      seg.subject_name ||
      seg.subjectName ||
      seg.subject?.name ||
      (typeof seg.subject === 'string' ? seg.subject : '') ||
      ''
    ).trim();
    const matched = subjectList.find(
      (s) =>
        s &&
        ((subId && s.id === subId) ||
          (rawSubName && s.name && s.name.trim().toLowerCase() === rawSubName.toLowerCase()))
    );
    const name = matched?.name || (rawSubName && rawSubName.toLowerCase() !== 'general study' ? rawSubName : 'General Focus');
    const subjectId = matched?.id || subId || null;
    const key = (subjectId || name).toLowerCase();
    return { key, subjectId, name };
  };

  const thisBySubject = new Map<
    string,
    { subject_id: string | null; name: string; segs: LocalDaySessionSegment<StudySession>[] }
  >();
  for (const seg of thisWeekSegs) {
    const meta = resolveSubjectMeta(seg);
    const existing = thisBySubject.get(meta.key) ?? {
      subject_id: meta.subjectId,
      name: meta.name,
      segs: [] as LocalDaySessionSegment<StudySession>[],
    };
    existing.segs.push(seg);
    thisBySubject.set(meta.key, existing);
  }

  const lastBySubject = new Map<string, LocalDaySessionSegment<StudySession>[]>();
  for (const seg of lastWeekSegs) {
    const meta = resolveSubjectMeta(seg);
    const list = lastBySubject.get(meta.key) ?? ([] as LocalDaySessionSegment<StudySession>[]);
    list.push(seg);
    lastBySubject.set(meta.key, list);
  }

  let top_subject: WeeklyReportSummaryData['top_subject'] = null;
  let maxSubSec = 0;
  for (const [key, entry] of thisBySubject.entries()) {
    const sec = calculateNonOverlappingSeconds(entry.segs);
    if (sec > maxSubSec) {
      maxSubSec = sec;
      const lastSec = calculateNonOverlappingSeconds(lastBySubject.get(key) || []);
      top_subject = {
        subject_id: entry.subject_id,
        name: entry.name,
        this_week_seconds: sec,
        last_week_seconds: lastSec,
        change_seconds: sec - lastSec,
      };
    }
  }

  return {
    this_week_seconds,
    last_week_seconds,
    this_week_by_day,
    last_week_by_day,
    this_week_active_days,
    last_week_active_days,
    longest_session_seconds,
    top_subject,
    best_day,
  };
}
