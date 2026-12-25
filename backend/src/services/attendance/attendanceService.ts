import { prisma } from '../../config/database';
import { AppError } from '../../middleware/errorHandler';
import { settingsFor } from '../leave/leaveService';
import { addDays, daysBeforeJoining, daySummary, dayStatus, isRealDate, monthTotals, statusToKeep, workDateOf, type Punch } from '../attendanceCalc';
import { recomputeEntry } from '../payroll/arrears';
import { removeStored } from '../fileStore';
import { directionFor, isAttlogFile, localTime, parseAttlogFile } from './punchFormat';
import { readPunchRows, type PunchGrid } from './punchSheet';
import { buildMatcher } from './punchMatch';
import { buildWeekOffPredicate, sanitizeWeekOffRules, type WeekOffRule } from '../weekOff';

// A person's effective week-offs: their profile override (days and/or
// occurrence rules) if it sets anything, else the org's LeaveSettings default.
export function effectiveOff(
  profile: { weekOffDays?: number[]; weekOffRules?: unknown } | null | undefined,
  settings: { weekOffDays: number[]; weekOffRules?: unknown },
): { weekOffDays: number[]; weekOffRules: WeekOffRule[] } {
  const pDays = profile?.weekOffDays ?? [];
  const pRules = sanitizeWeekOffRules(profile?.weekOffRules);
  if (pDays.length || pRules.length) return { weekOffDays: pDays, weekOffRules: pRules };
  return { weekOffDays: settings.weekOffDays, weekOffRules: sanitizeWeekOffRules(settings.weekOffRules) };
}

const IST_MINUTES = 330; // punches are on Indian time throughout
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const r2 = (n: number) => Math.round(n * 100) / 100;

function monthRange(month: string) {
  const [y, m] = month.split('-').map(Number);
  const first = `${month}-01`;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = `${month}-${String(dim).padStart(2, '0')}`;
  const dates: string[] = [];
  for (let d = 1; d <= dim; d++) dates.push(`${month}-${String(d).padStart(2, '0')}`);
  return { first, last, dates };
}
const DEFAULT_SHIFTS = [
  { code: 'GEN', name: 'General', startTime: '09:00', endTime: '18:00', workHours: 8, sortOrder: 0 },
];

export async function ensureDefaultShifts(organizationId: string) {
  if (await prisma.shift.count({ where: { organizationId } }) > 0) return;
  await prisma.shift.createMany({ data: DEFAULT_SHIFTS.map(s => ({ organizationId, ...s })), skipDuplicates: true });
}

// The week-off days in force for a person: their profile override, else the org
// default from LeaveSettings.
export async function effectiveWeekOff(organizationId: string, personId: string): Promise<{ weekOffDays: number[]; weekOffRules: WeekOffRule[] }> {
  const p = await prisma.attendanceProfile.findUnique({ where: { personId } });
  return effectiveOff(p, await settingsFor(organizationId));
}

function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let t = Date.parse(start + 'T00:00:00Z');
  const e = Date.parse(end + 'T00:00:00Z');
  while (t <= e && out.length < 400) { out.push(new Date(t).toISOString().slice(0, 10)); t += 86400000; }
  return out;
}

// Roster for a month: every active employee with their default shift, week-offs,
// and any dated shift overrides.
export async function getRoster(organizationId: string, month: string) {
  const [y, m] = month.split('-').map(Number);
  const first = `${month}-01`;
  const last = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
  const [employees, assigns, shifts, settings] = await Promise.all([
    prisma.person.findMany({
      where: { organizationId, kind: 'CANDIDATE', isEmployee: true, employmentStatus: { notIn: ['RESIGNED', 'TERMINATED'] } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, employeeNo: true, attendanceProfile: { select: { defaultShiftId: true, weekOffDays: true, weekOffRules: true } } },
    }),
    prisma.shiftAssignment.findMany({ where: { organizationId, date: { gte: first, lte: last } }, include: { shift: { select: { code: true } } } }),
    prisma.shift.findMany({ where: { organizationId, active: true }, orderBy: { sortOrder: 'asc' } }),
    settingsFor(organizationId),
  ]);
  const codeById = new Map(shifts.map(s => [s.id, s.code]));
  const byPerson: Record<string, Record<string, string>> = {};
  for (const a of assigns) (byPerson[a.personId] = byPerson[a.personId] || {})[a.date] = a.shift.code;

  return {
    month, shifts,
    rows: employees.map(e => {
      const off = effectiveOff(e.attendanceProfile, settings);
      return {
        personId: e.id, name: e.name, employeeNo: e.employeeNo,
        defaultShiftId: e.attendanceProfile?.defaultShiftId || null,
        defaultShiftCode: e.attendanceProfile?.defaultShiftId ? (codeById.get(e.attendanceProfile.defaultShiftId) || null) : null,
        weekOffDays: off.weekOffDays,
        weekOffRules: off.weekOffRules,
        overrides: byPerson[e.id] || {},
      };
    }),
  };
}

// Bulk-assign a shift to people across a date range (the roster). Upserts, so
// re-assigning overwrites.
export async function assignShifts(organizationId: string, personIds: string[], startDate: string, endDate: string, shiftId: string) {
  const dates = datesBetween(startDate, endDate);
  let n = 0;
  for (const personId of personIds) {
    for (const date of dates) {
      await prisma.shiftAssignment.upsert({
        where: { organizationId_personId_date: { organizationId, personId, date } },
        create: { organizationId, personId, date, shiftId },
        update: { shiftId },
      });
      n++;
    }
  }
  return n;
}

export async function clearAssignment(organizationId: string, personId: string, date: string) {
  await prisma.shiftAssignment.deleteMany({ where: { organizationId, personId, date } });
}

// --- Swipes (phase 6) -----------------------------------------------------
// A swipe is stored on the calendar date it was made. Which day it counts
// towards depends on the shift, so that is worked out when swipes are read.

// The shift in force for a person on a date (roster, else their default). Covers
// the days either side of the range, which night shifts need.
export async function loadShiftLookup(organizationId: string, first: string, last: string, personId?: string) {
  const who = personId ? { personId } : {};
  const [shifts, assigns, profiles] = await Promise.all([
    prisma.shift.findMany({ where: { organizationId } }),
    prisma.shiftAssignment.findMany({ where: { organizationId, ...who, date: { gte: addDays(first, -1), lte: addDays(last, 1) } }, select: { personId: true, date: true, shiftId: true } }),
    prisma.attendanceProfile.findMany({ where: { organizationId, ...who }, select: { personId: true, defaultShiftId: true } }),
  ]);
  const shiftById = new Map(shifts.map(s => [s.id, s]));
  const assigned = new Map(assigns.map(a => [`${a.personId}|${a.date}`, a.shiftId]));
  const defaults = new Map(profiles.map(p => [p.personId, p.defaultShiftId]));
  return (pid: string) => (date: string) => {
    const id = assigned.get(`${pid}|${date}`) || defaults.get(pid);
    return (id && shiftById.get(id)) || null;
  };
}
type ShiftLookup = Awaited<ReturnType<typeof loadShiftLookup>>;

// Swipes counting towards the days first..last, each tagged with its work date.
export async function loadWorkSwipes(organizationId: string, first: string, last: string, shiftFor: ShiftLookup, personId?: string) {
  const swipes = await prisma.swipe.findMany({
    where: { organizationId, ...(personId ? { personId } : {}), date: { gte: first, lte: addDays(last, 1) } },
    orderBy: [{ date: 'asc' }, { time: 'asc' }],
    include: { person: { select: { name: true } }, proof: { select: { distanceMeters: true } } },
  });
  return swipes
    .map(s => {
      const workDate = workDateOf(s.date, s.time, shiftFor(s.personId));
      return { ...s, workDate, nextDay: workDate !== s.date };
    })
    .filter(s => s.workDate >= first && s.workDate <= last);
}

const toPunch = (s: { time: string; direction: string; nextDay: boolean }): Punch =>
  ({ time: s.time, direction: s.direction, nextDay: s.nextDay });

// Swipes can't change in a finalised month. The month that matters is the one
// the punch counts towards: a night shift's OUT on the 1st belongs to the last.
async function assertSwipeOpen(organizationId: string, personId: string, date: string, time: string) {
  const shiftFor = await loadShiftLookup(organizationId, date, date, personId);
  const month = workDateOf(date, time, shiftFor(personId)).slice(0, 7);
  if (await periodStatus(organizationId, month) === 'FINALISED') {
    throw new AppError(400, `Attendance for ${month} is finalised. Reopen it to make changes.`);
  }
}

// One person's swipes for a month, grouped by work date with a worked-time summary.
export async function getSwipeDays(organizationId: string, personId: string, month: string) {
  const { first, last } = monthRange(month);
  const shiftFor = await loadShiftLookup(organizationId, first, last, personId);
  const swipes = await loadWorkSwipes(organizationId, first, last, shiftFor, personId);
  const byDate: Record<string, typeof swipes> = {};
  for (const s of swipes) (byDate[s.workDate] = byDate[s.workDate] || []).push(s);
  const days = Object.entries(byDate).sort(([a], [b]) => a.localeCompare(b)).map(([date, list]) => ({
    date,
    swipes: list.map(s => ({ id: s.id, time: s.time, direction: s.direction, source: s.source, nextDay: s.nextDay, hasProof: Boolean(s.proof) })),
    summary: daySummary(list.map(toPunch)),
  }));
  return { month, days };
}

export async function addSwipe(
  organizationId: string, personId: string, date: string, time: string, direction: string, source = 'MANUAL', note = '',
  db: Pick<typeof prisma, 'swipe'> = prisma,
) {
  await assertSwipeOpen(organizationId, personId, date, time);
  try {
    return await db.swipe.create({ data: { organizationId, personId, date, time, direction, source, note } });
  } catch (err: any) {
    if (err?.code === 'P2002') throw new AppError(409, 'This swipe is already recorded');
    throw err;
  }
}

export async function deleteSwipe(organizationId: string, swipeId: string) {
  const s = await prisma.swipe.findFirst({ where: { id: swipeId, organizationId } });
  if (!s) return false;
  await assertSwipeOpen(organizationId, s.personId, s.date, s.time);
  // A phone punch's photo may sit in object storage; its row goes with the swipe
  const proof = await prisma.punchProof.findUnique({ where: { swipeId: s.id }, select: { storage: true, storageKey: true } });
  if (proof) await removeStored(organizationId, [proof]);
  await prisma.swipe.delete({ where: { id: s.id } });
  return true;
}

// Employees by the IDs punches carry.
export async function loadMatcher(organizationId: string) {
  return buildMatcher(await prisma.person.findMany({
    where: { organizationId, kind: 'CANDIDATE', isEmployee: true },
    select: { id: true, biometricId: true, employeeNo: true, employmentStatus: true },
  }));
}

export interface NewPunch { personId: string; date: string; time: string; direction: string }

// The punches with nothing recorded for that person at that minute, whatever its
// direction. A locked month only matters for these: a reader that sends
// everything again must not fill HR's list with recorded punches.
export async function notYetRecorded<T extends NewPunch>(organizationId: string, punches: T[]): Promise<T[]> {
  if (!punches.length) return [];
  const dates = punches.map(p => p.date).sort();
  const have = await prisma.swipe.findMany({
    where: { organizationId, personId: { in: [...new Set(punches.map(p => p.personId))] }, date: { gte: dates[0], lte: dates[dates.length - 1] } },
    select: { personId: true, date: true, time: true },
  });
  const keys = new Set(have.map(s => `${s.personId}|${s.date}|${s.time}`));
  return punches.filter(p => !keys.has(`${p.personId}|${p.date}|${p.time}`));
}

// Which punches count towards a finalised month, and so can't be saved.
async function splitLocked<T extends NewPunch>(organizationId: string, punches: T[]) {
  const open: T[] = [], locked: { punch: T; month: string }[] = [];
  if (!punches.length) return { open, locked };
  let first = punches[0].date, last = first;
  for (const { date } of punches) { if (date < first) first = date; if (date > last) last = date; }
  const [shiftFor, periods] = await Promise.all([
    loadShiftLookup(organizationId, first, last),
    prisma.attendancePeriod.findMany({ where: { organizationId, status: 'FINALISED' }, select: { month: true } }),
  ]);
  const lockedMonths = new Set(periods.map(p => p.month));
  for (const punch of punches) {
    const month = workDateOf(punch.date, punch.time, shiftFor(punch.personId)).slice(0, 7);
    if (lockedMonths.has(month)) locked.push({ punch, month });
    else open.push(punch);
  }
  return { open, locked };
}

// Save many punches, from a file or a reader. Ones already on record are
// counted, not repeated; ones in a finalised month are handed back.
export async function savePunches<T extends NewPunch>(organizationId: string, punches: T[], source: 'IMPORT' | 'DEVICE' | 'MOBILE', deviceId = '') {
  const { open, locked } = await splitLocked(organizationId, punches);
  const rows = open.map(({ personId, date, time, direction }) => ({ organizationId, personId, date, time, direction, source, deviceId }));
  let created = 0;
  for (let i = 0; i < rows.length; i += 2000) {
    created += (await prisma.swipe.createMany({ data: rows.slice(i, i + 2000), skipDuplicates: true })).count;
  }
  return { created, duplicates: rows.length - created, locked };
}

// Import swipes from CSV text: "ID, date (YYYY-MM-DD), time (HH:MM), direction (IN/OUT)",
// where the ID is a Biometric ID or employee code. A header line and blank lines
// are skipped; direction accepts IN/OUT/I/O, or blank/AUTO to work it out.
// An attlog.dat file from a reader's USB export is recognised and read too; its
// in/out codes are used only when `useKeys` is set.
export async function importSwipes(organizationId: string, text: string, useKeys = false) {
  const matcher = await loadMatcher(organizationId);
  const parsed: (NewPunch & { line: number })[] = [];
  const skipped: { line: number; reason: string }[] = [];
  const why = (id: string, reason: 'UNKNOWN' | 'AMBIGUOUS') =>
    reason === 'UNKNOWN' ? `unknown employee "${id}"` : `"${id}" matches more than one employee`;

  if (isAttlogFile(text)) {
    const { punches, badLines } = parseAttlogFile(text);
    for (const line of badLines) skipped.push({ line, reason: 'not a punch line' });
    for (const p of punches) {
      const m = matcher.forDevice(p.userId);
      if ('reason' in m) { skipped.push({ line: p.line, reason: why(p.userId, m.reason) }); continue; }
      parsed.push({ line: p.line, personId: m.personId, date: p.date, time: p.time, direction: directionFor(useKeys ? 'KEYS' : 'AUTO', p.code) });
    }
  } else {
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    lines.forEach((line, i) => {
      const c = line.split(/[,\t;]/).map(x => x.trim());
      if (i === 0 && /emp|code|date|time|direction|punch/i.test(line) && !/^\d{4}-\d{2}-\d{2}$/.test(c[1] || '')) return; // header
      const [code, date, time, dirRaw] = c;
      const m = matcher.forImport(code || '');
      if ('reason' in m) { skipped.push({ line: i + 1, reason: why(code, m.reason) }); return; }
      if (!isRealDate(date || '')) { skipped.push({ line: i + 1, reason: 'bad date (need YYYY-MM-DD)' }); return; }
      if (!TIME.test(time || '')) { skipped.push({ line: i + 1, reason: 'bad time (need HH:MM)' }); return; }
      const d = (dirRaw || '').toUpperCase();
      const direction = d === 'IN' || d === 'I' ? 'IN' : d === 'OUT' || d === 'O' ? 'OUT' : d === '' || d === 'AUTO' ? 'AUTO' : '';
      if (!direction) { skipped.push({ line: i + 1, reason: 'direction must be IN, OUT or blank' }); return; }
      parsed.push({ line: i + 1, personId: m.personId, date, time, direction });
    });
  }

  const { created, duplicates, locked } = await savePunches(organizationId, parsed, 'IMPORT');
  for (const { punch, month } of locked) skipped.push({ line: punch.line, reason: `attendance for ${month} is finalised` });
  skipped.sort((a, b) => a.line - b.line);
  return { created, duplicates, skipped };
}

// Import an Excel log with one row per punch. Without `commit` nothing is saved
// and the reply says what would be. A punch already on record at that minute is
// left alone whatever its direction, so a log from a reader that also sends its
// punches here is not doubled.
export async function importSwipeSheet(organizationId: string, grid: PunchGrid, opts: { useKeys: boolean; commit: boolean }, now = new Date()) {
  const sheet = readPunchRows(grid, opts.useKeys, now);
  if ('problem' in sheet) throw new AppError(400, sheet.problem);

  const matcher = await loadMatcher(organizationId);
  const unmatched = new Map<string, { id: string; reason: 'UNKNOWN' | 'AMBIGUOUS'; count: number }>();
  const skipped = new Map<string, { reason: string; count: number; rows: number[] }>();
  const skip = (row: number, reason: string) => {
    const s = skipped.get(reason) ?? { reason, count: 0, rows: [] };
    s.count++;
    if (s.rows.length < 5) s.rows.push(row);
    skipped.set(reason, s);
  };
  for (const s of sheet.skipped) skip(s.row, s.reason);

  const matched = new Map<string, NewPunch & { row: number }>();
  let known = 0, firstDate = '', lastDate = '';
  for (const { row, userId, date, time, direction } of sheet.punches) {
    if (!firstDate || date < firstDate) firstDate = date;
    if (date > lastDate) lastDate = date;
    const m = sheet.byEmployeeCode ? matcher.forImport(userId) : matcher.forDevice(userId);
    if ('reason' in m) {
      const u = unmatched.get(userId) ?? { id: userId, reason: m.reason, count: 0 };
      u.count++;
      unmatched.set(userId, u);
      continue;
    }
    known++;
    const at = `${m.personId}|${date}|${time}`;
    if (!matched.has(at)) matched.set(at, { row, personId: m.personId, date, time, direction });
  }

  const fresh = await notYetRecorded(organizationId, [...matched.values()]);
  const { open, locked } = await splitLocked(organizationId, fresh);
  for (const { punch, month } of locked) skip(punch.row, `attendance for ${month} is finalised`);
  const created = opts.commit ? (await savePunches(organizationId, open, 'IMPORT')).created : open.length;
  return {
    saved: opts.commit, columns: sheet.columns, firstDate, lastDate,
    created, duplicates: known - locked.length - created,
    unmatched: [...unmatched.values()].sort((a, b) => b.count - a.count),
    skipped: [...skipped.values()],
  };
}

// Days this month with punches that don't pair up cleanly (attendance exceptions).
export async function swipeExceptions(organizationId: string, month: string) {
  const { first, last } = monthRange(month);
  const shiftFor = await loadShiftLookup(organizationId, first, last);
  const swipes = await loadWorkSwipes(organizationId, first, last, shiftFor);
  const byKey: Record<string, { personId: string; name: string; date: string; list: Punch[] }> = {};
  for (const s of swipes) {
    const key = `${s.personId}|${s.workDate}`;
    if (!byKey[key]) byKey[key] = { personId: s.personId, name: s.person.name, date: s.workDate, list: [] };
    byKey[key].list.push(toPunch(s));
  }
  const exceptions = Object.values(byKey)
    .map(e => ({ ...e, summary: daySummary(e.list) }))
    .filter(e => !e.summary.complete)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(e => ({ personId: e.personId, name: e.name, date: e.date, punches: e.list.length, firstIn: e.summary.firstIn, lastOut: e.summary.lastOut }));
  return { month, exceptions };
}

// --- Processing, muster & finalisation (phase 7) --------------------------

export async function periodStatus(organizationId: string, month: string): Promise<string> {
  const p = await prisma.attendancePeriod.findUnique({ where: { organizationId_month: { organizationId, month } } });
  return p?.status || 'OPEN';
}

// Compute each employee's status for every day of the month and store it,
// preserving manual overrides. Idempotent.
export async function processMonth(organizationId: string, month: string) {
  const { first, last, dates } = monthRange(month);
  const today = localTime(new Date(), IST_MINUTES).date;
  const shiftFor = await loadShiftLookup(organizationId, first, last);
  const [employees, settings, holidays, swipes, leaves, overrides] = await Promise.all([
    prisma.person.findMany({
      where: { organizationId, kind: 'CANDIDATE', isEmployee: true, employmentStatus: { notIn: ['RESIGNED', 'TERMINATED'] } },
      select: { id: true, joinDate: true, workLocationId: true, attendanceProfile: { select: { weekOffDays: true, weekOffRules: true } } },
    }),
    settingsFor(organizationId),
    prisma.holiday.findMany({ where: { organizationId, date: { gte: first, lte: last } }, select: { date: true, workLocationId: true } }),
    loadWorkSwipes(organizationId, first, last, shiftFor),
    prisma.leaveRequest.findMany({ where: { organizationId, status: 'APPROVED', startDate: { lte: last }, endDate: { gte: first }, leaveType: { is: {} } }, select: { personId: true, startDate: true, endDate: true, leaveType: { select: { paid: true } } } }),
    prisma.attendanceDay.findMany({ where: { organizationId, date: { gte: first, lte: last }, source: 'OVERRIDE' }, select: { personId: true, date: true } }),
  ]);

  const allHol = new Set(holidays.filter(h => !h.workLocationId).map(h => h.date));
  const locHol = new Map<string, Set<string>>();
  for (const h of holidays) if (h.workLocationId) (locHol.get(h.workLocationId) || locHol.set(h.workLocationId, new Set()).get(h.workLocationId)!).add(h.date);
  const punchesBy: Record<string, Punch[]> = {};
  for (const s of swipes) (punchesBy[`${s.personId}|${s.workDate}`] = punchesBy[`${s.personId}|${s.workDate}`] || []).push(toPunch(s));
  const leaveBy: Record<string, 'PAID' | 'UNPAID'> = {};
  for (const lv of leaves) for (const d of dates) if (d >= lv.startDate && d <= lv.endDate) {
    const kind = lv.leaveType?.paid ? 'PAID' : 'UNPAID';
    if (kind === 'UNPAID' || !leaveBy[`${lv.personId}|${d}`]) leaveBy[`${lv.personId}|${d}`] = kind;
  }
  const overridden = new Set(overrides.map(o => `${o.personId}|${o.date}`));

  const rows: any[] = [];
  for (const e of employees) {
    const off = effectiveOff(e.attendanceProfile, settings);
    const isWeekOff = buildWeekOffPredicate(off.weekOffDays, off.weekOffRules);
    for (const date of dates) {
      if (overridden.has(`${e.id}|${date}`)) continue;
      const shift = shiftFor(e.id)(date);
      const punches = punchesBy[`${e.id}|${date}`] || [];
      const worked = daySummary(punches).workedMinutes;
      const status = dayStatus({
        isWeekOff: isWeekOff(date),
        isHoliday: allHol.has(date) || (e.workLocationId ? locHol.get(e.workLocationId)?.has(date) ?? false : false),
        onLeave: leaveBy[`${e.id}|${date}`] || null,
        workedMinutes: worked,
        shiftMinutes: shift ? shift.workHours * 60 : 0,
      });
      const kept = statusToKeep(status, date, e.joinDate, today);
      if (kept) rows.push({ organizationId, personId: e.id, date, status: kept, workedMinutes: worked, shiftCode: shift?.code || '', source: 'COMPUTED' });
    }
  }
  await prisma.attendanceDay.deleteMany({ where: { organizationId, date: { gte: first, lte: last }, source: 'COMPUTED' } });
  if (rows.length) await prisma.attendanceDay.createMany({ data: rows });
  return { month, days: rows.length, employees: employees.length };
}

// The muster grid: each employee's daily status + monthly totals.
export async function getMuster(organizationId: string, month: string) {
  const { first, last, dates } = monthRange(month);
  const [employees, days, status] = await Promise.all([
    prisma.person.findMany({
      where: { organizationId, kind: 'CANDIDATE', isEmployee: true, employmentStatus: { notIn: ['RESIGNED', 'TERMINATED'] } },
      orderBy: { name: 'asc' }, select: { id: true, name: true, employeeNo: true, joinDate: true },
    }),
    prisma.attendanceDay.findMany({ where: { organizationId, date: { gte: first, lte: last } }, select: { personId: true, date: true, status: true, source: true } }),
    periodStatus(organizationId, month),
  ]);
  const byPerson: Record<string, Record<string, { status: string; source: string }>> = {};
  for (const d of days) (byPerson[d.personId] = byPerson[d.personId] || {})[d.date] = { status: d.status, source: d.source };
  return {
    month, status, processed: days.length > 0,
    rows: employees.map(e => {
      const cells = byPerson[e.id] || {};
      const totals = monthTotals(Object.values(cells).map(c => c.status));
      if (days.length) totals.attendanceLop += daysBeforeJoining(dates, e.joinDate, d => d in cells);
      return { personId: e.id, name: e.name, employeeNo: e.employeeNo, joinDate: e.joinDate, cells, totals };
    }),
  };
}

export async function overrideDay(organizationId: string, personId: string, date: string, status: string, note: string) {
  if (await periodStatus(organizationId, date.slice(0, 7)) === 'FINALISED') {
    throw new AppError(400, 'This month is finalised. Reopen it to make changes.');
  }
  return prisma.attendanceDay.upsert({
    where: { organizationId_personId_date: { organizationId, personId, date } },
    create: { organizationId, personId, date, status, source: 'OVERRIDE', note },
    update: { status, source: 'OVERRIDE', note },
  });
}

// Finalise the month: lock it and push present/LOP days into its DRAFT payroll
// run. attendanceLopDays stays apart from leaveLopDays so neither double-counts.
export async function finalisePeriod(organizationId: string, month: string) {
  // Already finalised: send the locked days to payroll again, don't recompute them.
  if (await periodStatus(organizationId, month) !== 'FINALISED') await processMonth(organizationId, month);
  await prisma.attendancePeriod.upsert({
    where: { organizationId_month: { organizationId, month } },
    create: { organizationId, month, status: 'FINALISED', finalisedAt: new Date() },
    update: { status: 'FINALISED', finalisedAt: new Date() },
  });

  const run = await prisma.payrollRun.findFirst({ where: { organizationId, period: month, status: 'DRAFT' } });
  let pushed = 0;
  if (run) {
    const { first, last, dates } = monthRange(month);
    const days = await prisma.attendanceDay.findMany({ where: { organizationId, date: { gte: first, lte: last } }, select: { personId: true, date: true, status: true } });
    const byPerson: Record<string, Record<string, string>> = {};
    for (const d of days) (byPerson[d.personId] = byPerson[d.personId] || {})[d.date] = d.status;
    const entries = await prisma.payslipEntry.findMany({ where: { organizationId, runId: run.id }, select: { id: true, personId: true, lopDays: true, attendanceLopDays: true, person: { select: { joinDate: true } } } });
    for (const e of entries) {
      const statuses = byPerson[e.personId] || {};
      const t = monthTotals(Object.values(statuses));
      t.attendanceLop += daysBeforeJoining(dates, e.person.joinDate, d => d in statuses);
      const newLop = r2(Math.max(0, e.lopDays - e.attendanceLopDays + t.attendanceLop));
      await recomputeEntry(organizationId, e.id, {
        lopDays: newLop, attendanceLopDays: r2(t.attendanceLop), attendancePresentDays: r2(t.presentDays),
        presentDays: r2(t.presentDays), empLeaveDays: r2(t.leave),
      });
      pushed++;
    }
  }
  return { month, finalised: true, payrollEntriesUpdated: pushed, hasDraftRun: !!run };
}

export async function reopenPeriod(organizationId: string, month: string) {
  await prisma.attendancePeriod.upsert({
    where: { organizationId_month: { organizationId, month } },
    create: { organizationId, month, status: 'OPEN' },
    update: { status: 'OPEN', finalisedAt: null },
  });
  return { month, status: 'OPEN' };
}

export async function setProfile(organizationId: string, personId: string, defaultShiftId: string | null, weekOffDays: number[] | undefined, weekOffRules?: WeekOffRule[]) {
  const data: any = {};
  if (defaultShiftId !== undefined) data.defaultShiftId = defaultShiftId || null;
  if (weekOffDays !== undefined) data.weekOffDays = weekOffDays;
  if (weekOffRules !== undefined) {
    const everyWeek = new Set<number>(weekOffDays ?? []);
    data.weekOffRules = weekOffRules.filter(r => !everyWeek.has(r.day));
  }
  return prisma.attendanceProfile.upsert({
    where: { personId },
    create: { organizationId, personId, defaultShiftId: data.defaultShiftId ?? null, weekOffDays: data.weekOffDays ?? [], weekOffRules: data.weekOffRules ?? [] },
    update: data,
  });
}
