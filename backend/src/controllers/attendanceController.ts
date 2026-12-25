import { Response } from 'express';
import { prisma } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { readPunchSheet } from '../services/sheets';
import {
  ensureDefaultShifts, getRoster, assignShifts, clearAssignment, setProfile,
  getSwipeDays, addSwipe, deleteSwipe, importSwipes, importSwipeSheet, swipeExceptions,
  processMonth, getMuster, overrideDay, finalisePeriod, reopenPeriod, periodStatus,
} from '../services/attendance/attendanceService';
import { ATTENDANCE_STATUSES, isRealDate } from '../services/attendanceCalc';
import { sanitizeWeekOffRules, type WeekOffRule } from '../services/weekOff';
import { getMine, getToday, nowIST } from '../services/attendance/todayService';
import { mobilePunch, punchPlaceFor, punchProof } from '../services/attendance/mobilePunchService';
import { actorPerson, loadActor } from '../middleware/roles';

// Whose attendance a login may see: HR sees everyone (null); anyone else sees
// the people who report to them, and themself.
async function visiblePeople(req: any): Promise<{ self: string | null; reports: string[] } | null> {
  const actor = await loadActor(req);
  if (actor.role === 'SUPER_ADMIN' || actor.role === 'HR') return null;
  if (!actor.personId) return { self: null, reports: [] };
  const reports = await prisma.person.findMany({
    where: { organizationId: actor.organizationId, managerId: actor.personId }, select: { id: true },
  });
  return { self: actor.personId, reports: reports.map(r => r.id) };
}

const str = (v: any) => String(v ?? '');
const num = (v: any) => { const n = Number(v); return isNaN(n) ? 0 : n; };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const attendanceController = {
  async getMeta(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    await ensureDefaultShifts(orgId);
    const [shifts, employees] = await Promise.all([
      prisma.shift.findMany({ where: { organizationId: orgId }, orderBy: { sortOrder: 'asc' } }),
      prisma.person.findMany({ where: { organizationId: orgId, kind: 'CANDIDATE', isEmployee: true, employmentStatus: { notIn: ['RESIGNED', 'TERMINATED'] } }, orderBy: [{ joinDate: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }], select: { id: true, name: true, employeeNo: true } }),
    ]);
    res.json({ shifts, employees });
  },

  async saveShift(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const b = req.body;
    const name = str(b.name).trim();
    if (!name) throw new AppError(400, 'Enter the shift name');
    const startTime = str(b.startTime), endTime = str(b.endTime);
    if (!TIME.test(startTime) || !TIME.test(endTime)) throw new AppError(400, 'Enter valid start/end times (HH:MM)');
    const data = {
      name, startTime, endTime,
      workHours: Math.max(0, num(b.workHours)),
      ...(b.graceMinutes === undefined ? {} : { graceMinutes: Math.min(240, Math.max(0, Math.round(num(b.graceMinutes)))) }),
      isNight: Boolean(b.isNight),
      active: b.active === undefined ? true : Boolean(b.active),
      sortOrder: num(b.sortOrder),
    };
    if (b.id) {
      const shift = await prisma.shift.findFirst({ where: { id: str(b.id), organizationId: orgId } });
      if (!shift) throw new AppError(404, 'Shift not found');
      const updated = await prisma.shift.update({ where: { id: shift.id }, data });
      return res.json(updated);
    }
    const code = str(b.code).trim().toUpperCase();
    if (!code || code.length > 10) throw new AppError(400, 'Enter a short shift code');
    if (await prisma.shift.findUnique({ where: { organizationId_code: { organizationId: orgId, code } } })) {
      throw new AppError(409, 'A shift with this code already exists');
    }
    const created = await prisma.shift.create({ data: { organizationId: orgId, code, ...data } });
    res.status(201).json(created);
  },

  async deleteShift(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const shift = await prisma.shift.findFirst({ where: { id: req.params.shiftId, organizationId: orgId } });
    if (!shift) throw new AppError(404, 'Shift not found');
    const used = await prisma.shiftAssignment.count({ where: { shiftId: shift.id } });
    if (used > 0) throw new AppError(400, 'This shift is used in the roster. Mark it inactive instead of deleting.');
    await prisma.attendanceProfile.updateMany({ where: { defaultShiftId: shift.id }, data: { defaultShiftId: null } });
    await prisma.shift.delete({ where: { id: shift.id } });
    res.json({ message: `Deleted ${shift.code}` });
  },

  async getRoster(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const month = MONTH.test(str(req.query.month)) ? str(req.query.month) : new Date().toISOString().slice(0, 7);
    res.json(await getRoster(orgId, month));
  },

  async assignShifts(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const b = req.body;
    const personIds = Array.isArray(b.personIds) ? b.personIds.map(str).filter(Boolean) : [];
    if (!personIds.length) throw new AppError(400, 'Pick at least one employee');
    const startDate = str(b.startDate), endDate = str(b.endDate);
    if (!DATE.test(startDate) || !DATE.test(endDate)) throw new AppError(400, 'Pick valid dates');
    if (endDate < startDate) throw new AppError(400, 'The end date is before the start date');
    const shift = await prisma.shift.findFirst({ where: { id: str(b.shiftId), organizationId: orgId } });
    if (!shift) throw new AppError(400, 'Pick a valid shift');
    const n = await assignShifts(orgId, personIds, startDate, endDate, shift.id);
    res.json({ message: `Assigned ${shift.code} to ${personIds.length} employee(s) across ${n / personIds.length} day(s)`, count: n });
  },

  async clearAssignment(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const { personId, date } = req.body;
    if (!DATE.test(str(date))) throw new AppError(400, 'Pick a valid date');
    await clearAssignment(orgId, str(personId), str(date));
    res.json({ message: 'Cleared' });
  },

  // --- Processing / muster / finalisation ---
  async process(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const month = MONTH.test(str(req.body.month)) ? str(req.body.month) : new Date().toISOString().slice(0, 7);
    if (await periodStatus(orgId, month) === 'FINALISED') throw new AppError(400, 'This month is finalised. Reopen it to reprocess.');
    res.json(await processMonth(orgId, month));
  },

  async getMuster(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const month = MONTH.test(str(req.query.month)) ? str(req.query.month) : new Date().toISOString().slice(0, 7);
    res.json(await getMuster(orgId, month));
  },

  async override(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const b = req.body;
    if (!DATE.test(str(b.date))) throw new AppError(400, 'Pick a valid date');
    const status = str(b.status).toUpperCase();
    if (!ATTENDANCE_STATUSES.includes(status as any)) throw new AppError(400, 'Invalid status');
    const person = await prisma.person.findFirst({ where: { id: str(b.personId), organizationId: orgId, isEmployee: true } });
    if (!person) throw new AppError(400, 'Pick a valid employee');
    res.json(await overrideDay(orgId, person.id, str(b.date), status, str(b.note)));
  },

  async finalise(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const month = MONTH.test(str(req.body.month)) ? str(req.body.month) : new Date().toISOString().slice(0, 7);
    res.json(await finalisePeriod(orgId, month));
  },

  async reopen(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const month = MONTH.test(str(req.body.month)) ? str(req.body.month) : new Date().toISOString().slice(0, 7);
    res.json(await reopenPeriod(orgId, month));
  },

  // --- Who is in today ---
  // HR: the whole organisation. A manager: the people who report to them.
  async today(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const seen = await visiblePeople(req);
    if (seen && !seen.reports.length) throw new AppError(403, 'You do not have access to this section');
    const date = isRealDate(str(req.query.date)) ? str(req.query.date) : nowIST().date;
    res.json({
      ...await getToday(orgId, date, {
        personIds: seen?.reports,
        department: str(req.query.department) || undefined,
        workLocationId: str(req.query.workLocationId) || undefined,
      }),
      scope: seen ? 'TEAM' : 'ALL',
    });
  },

  // The caller's own day and month so far
  async mine(req: any, res: Response) {
    const person = await actorPerson(req);
    const [mine, place] = await Promise.all([getMine(req.user?.organizationId, person.id), punchPlaceFor(person)]);
    // place: where this person may punch from on a phone; null when HR has not set it up
    res.json({ ...mine, place });
  },

  // A punch from the caller's own phone, with where it was and a photo
  async punch(req: any, res: Response) {
    const person = await actorPerson(req);
    const b = req.body || {};
    const done = await mobilePunch(req.user?.organizationId, person, {
      direction: b.direction, latitude: b.latitude, longitude: b.longitude, accuracy: b.accuracy, photo: b.photo,
    });
    res.status(201).json(done);
  },

  // Where a phone punch was made, and its photo
  async proof(req: any, res: Response) {
    const found = await punchProof(req.user?.organizationId, req.params.swipeId);
    if (!found) throw new AppError(404, 'Swipe not found');
    const seen = await visiblePeople(req);
    if (seen && found.personId !== seen.self && !seen.reports.includes(found.personId)) {
      throw new AppError(403, 'You can see only your own swipes and your team\'s');
    }
    if (!found.proof) throw new AppError(404, 'This punch has no location or photo');
    res.json(found);
  },

  // --- Swipes ---
  async getSwipes(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const personId = str(req.query.personId);
    if (!personId) throw new AppError(400, 'Pick an employee');
    const seen = await visiblePeople(req);
    if (seen && personId !== seen.self && !seen.reports.includes(personId)) {
      throw new AppError(403, 'You can see only your own swipes and your team\'s');
    }
    const month = MONTH.test(str(req.query.month)) ? str(req.query.month) : new Date().toISOString().slice(0, 7);
    res.json(await getSwipeDays(orgId, personId, month));
  },

  async addSwipe(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const b = req.body;
    const person = await prisma.person.findFirst({ where: { id: str(b.personId), organizationId: orgId, isEmployee: true } });
    if (!person) throw new AppError(400, 'Pick a valid employee');
    if (!isRealDate(str(b.date))) throw new AppError(400, 'Pick a valid date');
    if (!TIME.test(str(b.time))) throw new AppError(400, 'Enter a valid time (HH:MM)');
    const direction = str(b.direction).toUpperCase();
    if (!['IN', 'OUT', 'AUTO'].includes(direction)) throw new AppError(400, 'Direction must be IN, OUT or AUTO');
    const swipe = await addSwipe(orgId, person.id, str(b.date), str(b.time), direction, 'MANUAL', str(b.note));
    res.status(201).json(swipe);
  },

  async deleteSwipe(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const ok = await deleteSwipe(orgId, req.params.swipeId);
    if (!ok) throw new AppError(404, 'Swipe not found');
    res.json({ message: 'Swipe removed' });
  },

  async importSwipes(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const text = str(req.body.text);
    if (!text.trim()) throw new AppError(400, 'Paste the swipe data or pick a file');
    const result = await importSwipes(orgId, text, Boolean(req.body.useKeys));
    res.json(result);
  },

  async importSwipeSheet(req: any, res: Response) {
    const grid = await readPunchSheet(req.body.file);
    res.json(await importSwipeSheet(req.user?.organizationId, grid, { useKeys: Boolean(req.body.useKeys), commit: req.body.commit === true }));
  },

  async exceptions(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const month = MONTH.test(str(req.query.month)) ? str(req.query.month) : new Date().toISOString().slice(0, 7);
    res.json(await swipeExceptions(orgId, month));
  },

  async setProfile(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const b = req.body;
    const person = await prisma.person.findFirst({ where: { id: str(b.personId), organizationId: orgId, isEmployee: true } });
    if (!person) throw new AppError(400, 'Pick a valid employee');
    let defaultShiftId: string | null | undefined;
    if (b.defaultShiftId !== undefined) {
      defaultShiftId = b.defaultShiftId || null;
      if (defaultShiftId && !(await prisma.shift.findFirst({ where: { id: defaultShiftId, organizationId: orgId } }))) {
        throw new AppError(400, 'Pick a valid shift');
      }
    }
    let weekOffDays: number[] | undefined;
    if (b.weekOffDays !== undefined) {
      if (!Array.isArray(b.weekOffDays)) throw new AppError(400, 'weekOffDays must be a list');
      const parsed = (b.weekOffDays as any[]).map((d: any) => parseInt(d)).filter((d: number) => d >= 0 && d <= 6);
      weekOffDays = [...new Set<number>(parsed)];
    }
    let weekOffRules: WeekOffRule[] | undefined;
    if (b.weekOffRules !== undefined) weekOffRules = sanitizeWeekOffRules(b.weekOffRules);
    const profile = await setProfile(orgId, person.id, defaultShiftId as any, weekOffDays, weekOffRules);
    res.json(profile);
  },
};
