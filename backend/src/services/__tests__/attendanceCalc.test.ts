import { describe, it, expect } from 'vitest';
import { daySummary, isException, isRealDate, minToHHMM, dayStatus, monthTotals, workDateOf, statusToKeep, daysBeforeJoining, liveStatus, todayTotals, type Punch, type ShiftTimes } from '../attendanceCalc';

const P = (time: string, direction: string): Punch => ({ time, direction });

describe('attendanceCalc.daySummary', () => {
  it('a clean in/out day', () => {
    const s = daySummary([P('09:00', 'IN'), P('18:00', 'OUT')]);
    expect(s.firstIn).toBe('09:00');
    expect(s.lastOut).toBe('18:00');
    expect(s.workedMinutes).toBe(540);
    expect(s.complete).toBe(true);
  });
  it('sums multiple in/out pairs (lunch break)', () => {
    const s = daySummary([P('09:00', 'IN'), P('13:00', 'OUT'), P('14:00', 'IN'), P('18:00', 'OUT')]);
    expect(s.workedMinutes).toBe(480); // 240 + 240
    expect(s.complete).toBe(true);
  });
  it('sorts unordered punches', () => {
    const s = daySummary([P('18:00', 'OUT'), P('09:00', 'IN')]);
    expect(s.workedMinutes).toBe(540);
    expect(s.complete).toBe(true);
  });
  it('a missing OUT is incomplete', () => {
    const s = daySummary([P('09:00', 'IN')]);
    expect(s.workedMinutes).toBe(0);
    expect(s.complete).toBe(false);
    expect(s.lastOut).toBeNull();
  });
  it('two INs without an OUT between is incomplete', () => {
    const s = daySummary([P('09:00', 'IN'), P('10:00', 'IN'), P('18:00', 'OUT')]);
    expect(s.complete).toBe(false);
  });
  it('empty day', () => {
    expect(daySummary([]).complete).toBe(false);
  });
});

describe('attendanceCalc.isException', () => {
  it('flags unpaired days, not clean ones', () => {
    expect(isException([P('09:00', 'IN')])).toBe(true);
    expect(isException([P('09:00', 'IN'), P('18:00', 'OUT')])).toBe(false);
    expect(isException([])).toBe(false); // no punches ≠ exception
  });
});

describe('attendanceCalc.minToHHMM', () => {
  it('formats minutes', () => {
    expect(minToHHMM(540)).toBe('09:00');
    expect(minToHHMM(485)).toBe('08:05');
  });
});

describe('attendanceCalc.dayStatus', () => {
  const base = { isWeekOff: false, isHoliday: false, onLeave: null as any, workedMinutes: 0, shiftMinutes: 480 };
  it('holiday/week-off/leave take precedence', () => {
    expect(dayStatus({ ...base, isHoliday: true, workedMinutes: 500 })).toBe('HOLIDAY');
    expect(dayStatus({ ...base, isWeekOff: true })).toBe('WEEKOFF');
    expect(dayStatus({ ...base, onLeave: 'PAID' })).toBe('LEAVE');
    expect(dayStatus({ ...base, onLeave: 'UNPAID' })).toBe('LOP');
  });
  it('worked time decides present / half / absent', () => {
    expect(dayStatus({ ...base, workedMinutes: 480 })).toBe('PRESENT');  // full
    expect(dayStatus({ ...base, workedMinutes: 360 })).toBe('PRESENT');  // 75%
    expect(dayStatus({ ...base, workedMinutes: 240 })).toBe('HALF_DAY'); // 50%
    expect(dayStatus({ ...base, workedMinutes: 0 })).toBe('ABSENT');
  });
});

describe('attendanceCalc.monthTotals', () => {
  it('counts statuses; attendanceLop = absent + half/2, excludes leave-LOP', () => {
    const t = monthTotals(['PRESENT', 'PRESENT', 'HALF_DAY', 'ABSENT', 'WEEKOFF', 'HOLIDAY', 'LEAVE', 'LOP']);
    expect(t.present).toBe(2);
    expect(t.attendanceLop).toBe(1.5); // 1 absent + 0.5 half (LOP-leave not counted)
    expect(t.presentDays).toBe(2 + 0.5 + 1 + 1 + 1); // present + half/2 + leave + weekoff + holiday
  });
});

describe('attendanceCalc.daySummary across midnight', () => {
  it('pairs a night shift that ends the next day', () => {
    const s = daySummary([{ ...P('06:00', 'OUT'), nextDay: true }, P('22:00', 'IN')]);
    expect(s).toMatchObject({ firstIn: '22:00', lastOut: '06:00', workedMinutes: 480, complete: true });
  });
  it('handles a break after midnight', () => {
    const s = daySummary([P('22:00', 'IN'), { ...P('01:00', 'OUT'), nextDay: true }, { ...P('02:00', 'IN'), nextDay: true }, { ...P('06:00', 'OUT'), nextDay: true }]);
    expect(s.workedMinutes).toBe(420);
    expect(s.complete).toBe(true);
  });
});

describe('attendanceCalc.daySummary with AUTO punches', () => {
  it('first is IN, last is OUT, the rest are ignored', () => {
    const s = daySummary([P('13:00', 'AUTO'), P('09:00', 'AUTO'), P('18:00', 'AUTO')]);
    expect(s).toMatchObject({ firstIn: '09:00', lastOut: '18:00', workedMinutes: 540, complete: true });
  });
  it('a repeat tap is not a clock-out', () => {
    const s = daySummary([P('09:00', 'AUTO'), P('09:02', 'AUTO')]);
    expect(s).toMatchObject({ firstIn: '09:00', lastOut: null, complete: false });
  });
  it('works beside a manual correction', () => {
    expect(daySummary([P('09:00', 'AUTO'), P('13:00', 'AUTO'), P('18:00', 'OUT')])).toMatchObject({ workedMinutes: 540, complete: true });
    expect(daySummary([P('09:00', 'IN'), P('09:01', 'AUTO'), P('18:00', 'AUTO')])).toMatchObject({ workedMinutes: 540, complete: true });
  });
});

describe('attendanceCalc.workDateOf', () => {
  const day: ShiftTimes = { startTime: '09:00', endTime: '18:00' };
  const night: ShiftTimes = { startTime: '22:00', endTime: '06:00' };
  const roster = (m: Record<string, ShiftTimes>, dflt: ShiftTimes | null = null) => (d: string) => m[d] ?? dflt;

  it('leaves day shifts and people without a shift alone', () => {
    expect(workDateOf('2026-12-02', '04:00', roster({}, day))).toBe('2026-12-02');
    expect(workDateOf('2026-12-02', '08:50', roster({}))).toBe('2026-12-02');
  });
  it('counts a finish after midnight towards the day before', () => {
    expect(workDateOf('2026-11-13', '00:34', roster({}, day))).toBe('2026-11-12');
    expect(workDateOf('2026-11-13', '00:34', roster({}))).toBe('2026-11-12');
    expect(daySummary([P('08:44', 'AUTO'), { ...P('00:34', 'AUTO'), nextDay: true }])).toMatchObject({ firstIn: '08:44', lastOut: '00:34', workedMinutes: 950, complete: true });
  });
  it('but not someone arriving for an early shift', () => {
    const early: ShiftTimes = { startTime: '04:00', endTime: '12:00' };
    expect(workDateOf('2026-12-02', '03:45', roster({}, early))).toBe('2026-12-02');
    expect(workDateOf('2026-12-02', '00:20', roster({}, { startTime: '00:30', endTime: '08:00' }))).toBe('2026-12-02');
  });
  it('counts the morning after a night shift towards the day it started', () => {
    const on = roster({}, night);
    expect(workDateOf('2026-12-02', '06:00', on)).toBe('2026-12-01');
    expect(workDateOf('2026-12-02', '09:30', on)).toBe('2026-12-01'); // overtime
    expect(workDateOf('2026-12-02', '21:50', on)).toBe('2026-12-02'); // next shift
    expect(workDateOf('2027-01-01', '06:00', on)).toBe('2026-12-31'); // across a year
  });
  it('splits a night shift from a day shift that follows it', () => {
    const on = roster({ '2026-12-01': night, '2026-12-02': day });
    expect(workDateOf('2026-12-02', '06:20', on)).toBe('2026-12-01');
    expect(workDateOf('2026-12-02', '08:50', on)).toBe('2026-12-02');
  });
  it('treats a shift ending at midnight as ending that day', () => {
    expect(workDateOf('2026-12-02', '00:05', roster({}, { startTime: '15:00', endTime: '00:00' }))).toBe('2026-12-01');
  });
});

describe('days left blank', () => {
  it('leaves absences still to come blank, but not today or what is already known', () => {
    expect(statusToKeep('ABSENT', '2026-12-26', null, '2026-12-25')).toBeNull();
    expect(statusToKeep('ABSENT', '2026-12-25', null, '2026-12-25')).toBe('ABSENT');
    expect(statusToKeep('WEEKOFF', '2026-12-27', null, '2026-12-25')).toBe('WEEKOFF');
  });
  it('leaves everything before joining blank, and counts it as unpaid', () => {
    expect(statusToKeep('WEEKOFF', '2026-12-06', '2026-12-10', '2026-12-25')).toBeNull();
    expect(statusToKeep('ABSENT', '2026-12-10', '2026-12-10', '2026-12-25')).toBe('ABSENT');
    const dates = ['2026-12-08', '2026-12-09', '2026-12-10'];
    expect(daysBeforeJoining(dates, '2026-12-10', () => false)).toBe(2);
    expect(daysBeforeJoining(dates, '2026-12-10', d => d === '2026-12-09')).toBe(1); // set by HR
    expect(daysBeforeJoining(dates, null, () => false)).toBe(0);
    expect(daysBeforeJoining(dates, 'soon', () => false)).toBe(0);
  });
});

describe('attendanceCalc.isRealDate', () => {
  it('rejects dates that do not exist', () => {
    expect(isRealDate('2026-02-28')).toBe(true);
    expect(isRealDate('2026-02-31')).toBe(false);
    expect(isRealDate('2026-13-01')).toBe(false);
  });
});

describe('attendanceCalc.liveStatus', () => {
  const day: ShiftTimes = { startTime: '09:00', endTime: '18:00' };
  const base = { isWeekOff: false, isHoliday: false, onLeave: null as any, punches: [] as any[], shift: day, graceMinutes: 10, now: 11 * 60 };
  const p = (time: string, direction = 'AUTO', extra: any = {}) => ({ time, direction, ...extra });

  it('counts someone who is in but has not punched out as in', () => {
    const r = liveStatus({ ...base, punches: [p('08:55', 'IN', { source: 'DEVICE', deviceId: 'd1' })] });
    expect(r).toMatchObject({ status: 'IN', late: false, firstIn: '08:55', lastOut: null, source: 'DEVICE', deviceId: 'd1' });
  });
  it('reads a single AUTO punch as an IN', () => {
    expect(liveStatus({ ...base, punches: [p('09:05')] }).status).toBe('IN');
  });
  it('shows out once the last punch is an OUT', () => {
    const r = liveStatus({ ...base, now: 19 * 60, punches: [p('09:00'), p('18:05')] });
    expect(r).toMatchObject({ status: 'OUT', firstIn: '09:00', lastOut: '18:05' });
  });
  it('is late only after the grace period, counted from the shift start', () => {
    expect(liveStatus({ ...base, punches: [p('09:10', 'IN')] }).late).toBe(false);
    expect(liveStatus({ ...base, punches: [p('09:25', 'IN')] })).toMatchObject({ late: true, lateByMinutes: 25 });
  });
  it('has no late flag without a shift', () => {
    expect(liveStatus({ ...base, shift: null, punches: [p('11:30', 'IN')] }).late).toBe(false);
  });
  it('waits until start plus grace before calling someone absent', () => {
    expect(liveStatus({ ...base, now: 9 * 60 + 5 }).status).toBe('NOT_IN');
    expect(liveStatus({ ...base, now: 9 * 60 + 10 }).status).toBe('ABSENT');
    expect(liveStatus({ ...base, shift: null, now: 9 * 60 + 59 }).status).toBe('NOT_IN');
    expect(liveStatus({ ...base, shift: null, now: 10 * 60 }).status).toBe('ABSENT');
    expect(liveStatus({ ...base, now: -300 }).status).toBe('NOT_IN'); // a day not begun
  });
  it('gives the reason for being away when there is no punch', () => {
    expect(liveStatus({ ...base, isHoliday: true, isWeekOff: true }).status).toBe('HOLIDAY');
    expect(liveStatus({ ...base, isWeekOff: true, onLeave: 'PAID' }).status).toBe('WEEKOFF');
    expect(liveStatus({ ...base, onLeave: 'PAID' }).status).toBe('LEAVE');
    expect(liveStatus({ ...base, onLeave: 'UNPAID' }).status).toBe('LOP');
  });
  it('lets a punch win over a week-off, holiday or leave, without a late flag', () => {
    const r = liveStatus({ ...base, isWeekOff: true, punches: [p('10:30', 'IN')] });
    expect(r).toMatchObject({ status: 'IN', late: false });
    expect(liveStatus({ ...base, onLeave: 'PAID', punches: [p('10:30', 'IN')] }).status).toBe('IN');
  });
  it('handles a night shift that runs past midnight', () => {
    const night: ShiftTimes = { startTime: '22:00', endTime: '06:00' };
    // 02:00 the next morning, still at work
    expect(liveStatus({ ...base, shift: night, now: 26 * 60, punches: [p('21:50', 'IN')] }).status).toBe('IN');
    // In after midnight: late by over two hours
    expect(liveStatus({ ...base, shift: night, now: 26 * 60, punches: [p('00:15', 'IN', { nextDay: true })] }))
      .toMatchObject({ status: 'IN', late: true, lateByMinutes: 135 });
  });
  it('treats an IN left open for a past day as out', () => {
    expect(liveStatus({ ...base, now: 1440 + 11 * 60, punches: [p('09:00', 'IN')] }).status).toBe('OUT');
  });
  it('takes the source from the first punch', () => {
    const r = liveStatus({ ...base, punches: [p('13:00', 'OUT', { source: 'MANUAL' }), p('09:00', 'IN', { source: 'MOBILE' })] });
    expect(r.source).toBe('MOBILE');
  });
});

describe('attendanceCalc.todayTotals', () => {
  it('counts each group and splits those present by source', () => {
    const row = (status: string, source = '', late = false) => ({ status, source, late });
    expect(todayTotals([
      row('IN', 'DEVICE'), row('IN', 'DEVICE', true), row('OUT', 'MOBILE'), row('IN', 'MANUAL'),
      row('ABSENT'), row('NOT_IN'), row('NOT_IN'), row('LEAVE'), row('LOP'), row('HOLIDAY'), row('WEEKOFF'),
    ])).toEqual({
      total: 11, present: 4, in: 3, out: 1, late: 1, absent: 1, notIn: 2, onLeave: 2, off: 2,
      bySource: { DEVICE: 2, MOBILE: 1, OTHER: 1 },
    });
  });
});
