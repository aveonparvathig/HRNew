// Who is in today: each employee's live status for a day, worked out from the
// punches as they stand. Reads only; the muster and payroll are not touched.
import { prisma } from '../../config/database';
import { settingsFor } from '../leave/leaveService';
import { addDays, liveStatus, todayTotals, type LivePunch, type LiveResult } from '../attendanceCalc';
import { buildWeekOffPredicate } from '../weekOff';
import { effectiveOff, loadShiftLookup, loadWorkSwipes } from './attendanceService';

// Readers and punches are on Indian time throughout
const IST_MINUTES = 330;
const ONLINE_MINUTES = 5; // as the Devices page counts a reader online

export function nowIST(at = Date.now()): { date: string; minutes: number } {
  const d = new Date(at + IST_MINUTES * 60000);
  return { date: d.toISOString().slice(0, 10), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

// Minutes from midnight of `date` to now
const minutesSince = (date: string, now: { date: string; minutes: number }) =>
  Math.round((Date.parse(`${now.date}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 60000) + now.minutes;

export interface LiveFilter { personIds?: string[]; department?: string; workLocationId?: string }

export interface LiveDay extends LiveResult {
  personId: string; name: string; employeeNo: string; department: string; workLocation: string;
  date: string; shiftCode: string; deviceName: string;
}

// Every chosen employee's live status for each day first..last.
export async function liveDays(organizationId: string, first: string, last: string, filter: LiveFilter = {}, at = Date.now()): Promise<LiveDay[]> {
  const now = nowIST(at);
  const one = filter.personIds?.length === 1 ? filter.personIds[0] : undefined;
  const shiftFor = await loadShiftLookup(organizationId, first, last, one);
  const [employees, settings, holidays, swipes, leaves, devices] = await Promise.all([
    prisma.person.findMany({
      where: {
        organizationId, kind: 'CANDIDATE', isEmployee: true, employmentStatus: { notIn: ['RESIGNED', 'TERMINATED'] },
        ...(filter.personIds ? { id: { in: filter.personIds } } : {}),
        ...(filter.department ? { department: filter.department } : {}),
        ...(filter.workLocationId ? { workLocationId: filter.workLocationId } : {}),
      },
      orderBy: { name: 'asc' },
      select: {
        id: true, name: true, employeeNo: true, department: true, workLocationId: true, joinDate: true,
        workLocation: { select: { name: true } },
        attendanceProfile: { select: { weekOffDays: true, weekOffRules: true } },
      },
    }),
    settingsFor(organizationId),
    prisma.holiday.findMany({ where: { organizationId, date: { gte: first, lte: last } }, select: { date: true, workLocationId: true } }),
    loadWorkSwipes(organizationId, first, last, shiftFor, one),
    prisma.leaveRequest.findMany({
      where: { organizationId, status: 'APPROVED', startDate: { lte: last }, endDate: { gte: first }, leaveType: { is: {} } },
      select: { personId: true, startDate: true, endDate: true, leaveType: { select: { paid: true } } },
    }),
    prisma.attendanceDevice.findMany({ where: { organizationId }, select: { id: true, name: true } }),
  ]);

  const deviceName = new Map(devices.map(d => [d.id, d.name]));
  const punchesBy = new Map<string, LivePunch[]>();
  for (const s of swipes) {
    const key = `${s.personId}|${s.workDate}`;
    const list = punchesBy.get(key) ?? [];
    list.push({ id: s.id, time: s.time, direction: s.direction, nextDay: s.nextDay, source: s.source, deviceId: s.deviceId, hasProof: Boolean(s.proof) });
    punchesBy.set(key, list);
  }
  const dates: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) dates.push(d);

  const out: LiveDay[] = [];
  for (const e of employees) {
    const off = effectiveOff(e.attendanceProfile, settings);
    const isWeekOff = buildWeekOffPredicate(off.weekOffDays, off.weekOffRules);
    const joined = e.joinDate?.slice(0, 10) || '';
    for (const date of dates) {
      if (joined && date < joined) continue; // not yet an employee
      let onLeave: 'PAID' | 'UNPAID' | null = null;
      for (const lv of leaves) {
        if (lv.personId !== e.id || date < lv.startDate || date > lv.endDate) continue;
        if (!lv.leaveType?.paid) { onLeave = 'UNPAID'; break; }
        onLeave = 'PAID';
      }
      const shift = shiftFor(e.id)(date);
      const live = liveStatus({
        isWeekOff: isWeekOff(date),
        isHoliday: holidays.some(h => h.date === date && (!h.workLocationId || h.workLocationId === e.workLocationId)),
        onLeave,
        punches: punchesBy.get(`${e.id}|${date}`) ?? [],
        shift,
        graceMinutes: shift?.graceMinutes ?? 0,
        now: minutesSince(date, now),
      });
      out.push({
        personId: e.id, name: e.name, employeeNo: e.employeeNo || '', department: e.department, workLocation: e.workLocation?.name || '',
        date, shiftCode: shift?.code || '', deviceName: deviceName.get(live.deviceId) || '', ...live,
      });
    }
  }
  return out;
}

// The board for one day, with its counts and how many readers are reporting.
export async function getToday(organizationId: string, date: string, filter: LiveFilter = {}, at = Date.now()) {
  const [rows, readers] = await Promise.all([
    liveDays(organizationId, date, date, filter, at),
    prisma.attendanceDevice.findMany({ where: { organizationId, active: true }, select: { lastSeenAt: true } }),
  ]);
  return {
    date,
    today: nowIST(at).date,
    totals: todayTotals(rows),
    rows,
    readers: {
      total: readers.length,
      online: readers.filter(r => r.lastSeenAt && at - r.lastSeenAt.getTime() < ONLINE_MINUTES * 60000).length,
    },
  };
}

// One employee's own day, and their month so far.
export async function getMine(organizationId: string, personId: string, at = Date.now()) {
  const today = nowIST(at).date;
  const days = await liveDays(organizationId, `${today.slice(0, 7)}-01`, today, { personIds: [personId] }, at);
  const count = (...s: string[]) => days.filter(d => s.includes(d.status)).length;
  return {
    today: days.find(d => d.date === today) ?? null,
    month: {
      month: today.slice(0, 7),
      present: count('IN', 'OUT'),
      late: days.filter(d => d.late).length,
      absent: count('ABSENT'),
      onLeave: count('LEAVE', 'LOP'),
    },
    recent: days.filter(d => d.status === 'IN' || d.status === 'OUT').slice(-5).reverse()
      .map(d => ({ date: d.date, firstIn: d.firstIn, lastOut: d.lastOut, late: d.late, source: d.source })),
  };
}
