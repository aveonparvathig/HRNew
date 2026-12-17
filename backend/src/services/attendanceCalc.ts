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

// The date a punch counts towards. A shift that ends at or before its own start
// time runs past midnight, so the next morning's punches belong to the day it
// started. The line between the two days is halfway from that shift's end to
// the next day's start, which leaves room for overtime and early arrivals.
export function workDateOf(date: string, time: string, shiftOn: ShiftOn): string {
  const before = addDays(date, -1);
  const night = shiftOn(before);
  if (!night) return date;
  const start = toMin(night.startTime), end = toMin(night.endTime);
  if (end > start) return date;
  const nextStart = toMin((shiftOn(date) ?? night).startTime);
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
