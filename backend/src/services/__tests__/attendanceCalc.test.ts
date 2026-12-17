import { describe, it, expect } from 'vitest';
import { daySummary, isException, isRealDate, minToHHMM, dayStatus, monthTotals, workDateOf, type Punch, type ShiftTimes } from '../attendanceCalc';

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
    expect(workDateOf('2026-12-02', '00:30', roster({}, day))).toBe('2026-12-02');
    expect(workDateOf('2026-12-02', '00:30', roster({}))).toBe('2026-12-02');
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

describe('attendanceCalc.isRealDate', () => {
  it('rejects dates that do not exist', () => {
    expect(isRealDate('2026-02-28')).toBe(true);
    expect(isRealDate('2026-02-31')).toBe(false);
    expect(isRealDate('2026-13-01')).toBe(false);
  });
});
