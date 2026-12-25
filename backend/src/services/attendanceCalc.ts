// Pure attendance calculations — no DB. Times are "HH:MM" (24h).

// IN | OUT, or AUTO when the source didn't say which. `nextDay` marks a punch
// made after midnight that belongs to a night shift started the day before.
export interface Punch { time: string; direction: string; nextDay?: boolean }

const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
export const minToHHMM = (mins: number) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(Math.round(mins % 60)).padStart(2, '0')}`;

const punchMin = (p: Punch) => toMin(p.time) + (p.nextDay ? 1440 : 0);

export function isRealDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const t = Date.parse(`${date}T00:00:00Z`);
  return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === date;
}

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

export interface ShiftTimes { startTime: string; endTime: string }
export type ShiftOn = (date: string) => ShiftTimes | null;

// On a day shift, or with no shift, a punch before this is a late finish from
// the day before, not an early start.
const LATE_FINISH = 4 * 60;
// ...unless that day's shift starts early: nobody is this much ahead of it.
const EARLY_ARRIVAL = 2 * 60;

// The date a punch counts towards. A shift that ends at or before its own start
// time runs past midnight, so the next morning's punches belong to the day it
// started. The line between the two days is halfway from that shift's end to
// the next day's start, which leaves room for overtime and early arrivals.
export function workDateOf(date: string, time: string, shiftOn: ShiftOn): string {
  const before = addDays(date, -1);
  const night = shiftOn(before), today = shiftOn(date);
  const start = night ? toMin(night.startTime) : 0, end = night ? toMin(night.endTime) : 0;
  if (!night || end > start) {
    const latest = today ? Math.min(LATE_FINISH, toMin(today.startTime) - EARLY_ARRIVAL) : LATE_FINISH;
    return toMin(time) < latest ? before : date;
  }
  const nextStart = toMin((today ?? night).startTime);
  const cutoff = nextStart > end ? (end + nextStart) / 2 : end;
  return toMin(time) <= cutoff ? before : date;
}

// Repeat taps within this many minutes count as one.
const REPEAT_MINUTES = 5;

// Give AUTO punches a direction: the day's first is IN, its last is OUT, and
// any between are ignored. Punches with a stated direction are never changed.
export function resolveDirections(punches: Punch[]): Punch[] {
  const sorted = [...punches].sort((a, b) => punchMin(a) - punchMin(b));
  const stated = sorted.filter(p => p.direction !== 'AUTO');
  if (stated.length === sorted.length) return sorted;
  const kept: Punch[] = [];
  for (const p of sorted) {
    if (p.direction === 'AUTO') {
      const near = (o: Punch) => Math.abs(punchMin(p) - punchMin(o)) < REPEAT_MINUTES;
      if (stated.some(near) || (kept.length && near(kept[kept.length - 1]))) continue;
    }
    kept.push(p);
  }
  const last = kept.length - 1;
  return kept
    .map((p, i) => p.direction !== 'AUTO' ? p : { ...p, direction: i === 0 ? 'IN' : i === last ? 'OUT' : 'AUTO' })
    .filter(p => p.direction !== 'AUTO');
}

export interface DaySummary {
  firstIn: string | null;
  lastOut: string | null;
  workedMinutes: number;
  punches: number;
  complete: boolean; // all IN/OUT paired
}

// Summarise one day's punches: first in, last out, total worked minutes (sum of
// IN→OUT spans), and whether every punch is paired.
export function daySummary(punches: Punch[]): DaySummary {
  const sorted = resolveDirections(punches);
  const ins = sorted.filter(p => p.direction === 'IN');
  const outs = sorted.filter(p => p.direction === 'OUT');
  let worked = 0;
  let open: number | null = null;
  let unpaired = false;
  for (const p of sorted) {
    if (p.direction === 'IN') {
      if (open !== null) unpaired = true; // two INs without an OUT between
      open = punchMin(p);
    } else if (p.direction === 'OUT') {
      if (open === null) { unpaired = true; continue; } // OUT with no open IN
      worked += Math.max(0, punchMin(p) - open);
      open = null;
    }
  }
  const complete = punches.length > 0 && !unpaired && open === null && ins.length === outs.length;
  return {
    firstIn: ins[0]?.time ?? null,
    lastOut: outs.length ? outs[outs.length - 1].time : null,
    workedMinutes: worked,
    punches: punches.length,
    complete,
  };
}

// An exception is a day that has punches but they don't pair up cleanly.
export function isException(punches: Punch[]): boolean {
  return punches.length > 0 && !daySummary(punches).complete;
}

export const ATTENDANCE_STATUSES = ['PRESENT', 'HALF_DAY', 'ABSENT', 'WEEKOFF', 'HOLIDAY', 'LEAVE', 'LOP'] as const;
export type AttendanceStatus = typeof ATTENDANCE_STATUSES[number];

export interface DayStatusInput {
  isWeekOff: boolean;
  isHoliday: boolean;
  onLeave: 'PAID' | 'UNPAID' | null; // approved leave on the day
  workedMinutes: number;
  shiftMinutes: number; // expected work minutes (0 → treated as 8h)
}

// Derive a day's attendance status. Holiday/week-off/leave take precedence over
// swipes; otherwise worked time against the shift decides present/half/absent.
export function dayStatus(i: DayStatusInput): AttendanceStatus {
  if (i.isHoliday) return 'HOLIDAY';
  if (i.isWeekOff) return 'WEEKOFF';
  if (i.onLeave === 'PAID') return 'LEAVE';
  if (i.onLeave === 'UNPAID') return 'LOP';
  const need = i.shiftMinutes > 0 ? i.shiftMinutes : 480;
  if (i.workedMinutes >= need * 0.75) return 'PRESENT';
  if (i.workedMinutes >= need * 0.25) return 'HALF_DAY';
  return 'ABSENT';
}

// The status to keep for a day, or null to leave it blank: before the person
// joined, or an absence on a day still to come. Holidays, week-offs and approved
// leave ahead are already known, so they stay.
export function statusToKeep(status: AttendanceStatus, date: string, joinDate: string | null | undefined, today: string): AttendanceStatus | null {
  if (beforeJoining(date, joinDate)) return null;
  return status === 'ABSENT' && date > today ? null : status;
}

export function beforeJoining(date: string, joinDate: string | null | undefined): boolean {
  const joined = joinDate?.slice(0, 10) ?? '';
  return isRealDate(joined) && date < joined;
}

// Days of the month before the person joined, less any HR set by hand. Payroll
// pays the whole month less LOP, so these must reach it as LOP.
export function daysBeforeJoining(dates: string[], joinDate: string | null | undefined, hasStatus: (date: string) => boolean): number {
  return dates.filter(d => beforeJoining(d, joinDate) && !hasStatus(d)).length;
}

// Roll month statuses into totals. attendanceLop counts unauthorised absence
// only (unpaid-leave LOP is owned by the Leave module, so it is NOT added here —
// leave and attendance never cover the same day).
export function monthTotals(statuses: string[]) {
  const c = (s: string) => statuses.filter(x => x === s).length;
  const present = c('PRESENT'), half = c('HALF_DAY'), absent = c('ABSENT');
  const weekoff = c('WEEKOFF'), holiday = c('HOLIDAY'), leave = c('LEAVE'), lop = c('LOP');
  return {
    present, half, absent, weekoff, holiday, leave, lop,
    attendanceLop: absent + half * 0.5,
    presentDays: present + half * 0.5 + leave + weekoff + holiday,
    workingDays: present + half + absent + leave + lop,
  };
}

// --- Live status: who is in right now -------------------------------------
// The month's dayStatus needs a finished day (worked hours). A dashboard asks a
// different question while the day is still running: has this person turned up?

export const LIVE_STATUSES = ['IN', 'OUT', 'NOT_IN', 'ABSENT', 'LEAVE', 'LOP', 'HOLIDAY', 'WEEKOFF'] as const;
export type LiveStatus = typeof LIVE_STATUSES[number];

export interface LivePunch extends Punch { id?: string; source?: string; deviceId?: string; hasProof?: boolean }

export interface LiveInput {
  isWeekOff: boolean;
  isHoliday: boolean;
  onLeave: 'PAID' | 'UNPAID' | null;
  punches: LivePunch[];
  shift: ShiftTimes | null;
  graceMinutes: number;
  // Minutes from midnight of the day being looked at to now: negative for a
  // day that has not begun, over 1440 for one that has passed.
  now: number;
}

export interface LiveResult {
  status: LiveStatus;
  late: boolean;
  lateByMinutes: number;
  firstIn: string | null;
  lastOut: string | null;
  source: string;   // where the first punch came from: DEVICE | MOBILE | MANUAL | IMPORT
  deviceId: string;
  proofOf: string;  // that punch's id, when it came with a location and photo
}

// With no shift to go by, someone who has not punched by this time is absent.
const NO_SHIFT_CUTOFF = 10 * 60;
// An IN with no OUT after this long is a missed punch, not someone still at work.
const STILL_IN_MINUTES = 16 * 60;

// A punch always wins: someone who came in on a week-off, a holiday or a leave
// day is in. With no punch, the day's reason for being away is given, and
// otherwise the person is awaited until the shift's start and grace have passed.
export function liveStatus(i: LiveInput): LiveResult {
  const none = { late: false, lateByMinutes: 0, firstIn: null, lastOut: null, source: '', deviceId: '', proofOf: '' };
  const sorted = resolveDirections(i.punches) as LivePunch[];
  if (!sorted.length) {
    if (i.isHoliday) return { status: 'HOLIDAY', ...none };
    if (i.isWeekOff) return { status: 'WEEKOFF', ...none };
    if (i.onLeave === 'PAID') return { status: 'LEAVE', ...none };
    if (i.onLeave === 'UNPAID') return { status: 'LOP', ...none };
    const cutoff = i.shift ? toMin(i.shift.startTime) + i.graceMinutes : NO_SHIFT_CUTOFF;
    return { status: i.now >= cutoff ? 'ABSENT' : 'NOT_IN', ...none };
  }
  const last = sorted[sorted.length - 1];
  const stillIn = last.direction === 'IN' && i.now - punchMin(last) < STILL_IN_MINUTES;
  const firstIn = sorted.find(p => p.direction === 'IN') ?? null;
  const outs = sorted.filter(p => p.direction === 'OUT');
  // Late is measured against a working day only
  const expected = i.shift && !i.isHoliday && !i.isWeekOff && !i.onLeave;
  const lateBy = expected && firstIn ? punchMin(firstIn) - toMin(i.shift!.startTime) - i.graceMinutes : 0;
  return {
    status: stillIn ? 'IN' : 'OUT',
    late: lateBy > 0,
    lateByMinutes: lateBy > 0 ? lateBy + i.graceMinutes : 0,
    firstIn: firstIn?.time ?? null,
    lastOut: outs.length ? outs[outs.length - 1].time : null,
    source: sorted[0].source || '',
    deviceId: sorted[0].deviceId || '',
    proofOf: (sorted[0].hasProof && sorted[0].id) || '',
  };
}

// Counts for the dashboard. Present is everyone who punched, in or already out,
// split by where their first punch came from.
export function todayTotals(rows: { status: string; late: boolean; source: string }[]) {
  const c = (...s: string[]) => rows.filter(r => s.includes(r.status)).length;
  const present = rows.filter(r => r.status === 'IN' || r.status === 'OUT');
  const from = (s: string) => present.filter(r => r.source === s).length;
  const device = from('DEVICE'), mobile = from('MOBILE');
  return {
    total: rows.length,
    present: present.length,
    in: c('IN'),
    out: c('OUT'),
    late: rows.filter(r => r.late).length,
    absent: c('ABSENT'),
    notIn: c('NOT_IN'),
    onLeave: c('LEAVE', 'LOP'),
    off: c('HOLIDAY', 'WEEKOFF'),
    bySource: { DEVICE: device, MOBILE: mobile, OTHER: present.length - device - mobile },
  };
}
