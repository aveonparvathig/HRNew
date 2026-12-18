import { describe, it, expect } from 'vitest';
import { lateText, liveCounts, matchesFilter, sourceLabel, sourceSplit } from '../attendanceLive';

const row = (status: string, source = '', late = false) => ({ status, source, late });

describe('attendanceLive', () => {
  it('names where a punch came from', () => {
    expect(sourceLabel('DEVICE', 'Main gate')).toBe('Biometric · Main gate');
    expect(sourceLabel('DEVICE')).toBe('Biometric');
    expect(sourceLabel('MOBILE')).toBe('Mobile app');
    expect(sourceLabel('')).toBe('');
  });
  it('words how late someone is', () => {
    expect(lateText(25)).toBe('25 min late');
    expect(lateText(135)).toBe('2h 15m late');
  });
  it('filters by group', () => {
    expect(matchesFilter(row('OUT'), 'PRESENT')).toBe(true);
    expect(matchesFilter(row('NOT_IN'), 'ABSENT')).toBe(false);
    expect(matchesFilter(row('LOP'), 'LEAVE')).toBe(true);
    expect(matchesFilter(row('IN', 'DEVICE', true), 'LATE')).toBe(true);
    expect(matchesFilter(row('WEEKOFF'), 'OFF')).toBe(true);
  });
  it('counts a list and splits those present by source', () => {
    const c = liveCounts([row('IN', 'DEVICE'), row('OUT', 'MOBILE', true), row('IN', 'MANUAL'), row('ABSENT'), row('NOT_IN'), row('LEAVE'), row('HOLIDAY')]);
    expect(c).toEqual({ total: 7, present: 3, late: 1, absent: 1, notIn: 1, onLeave: 1, off: 1, bySource: { DEVICE: 1, MOBILE: 1, OTHER: 1 } });
    expect(sourceSplit(c.bySource)).toBe('1 biometric · 1 mobile app · 1 other');
    expect(sourceSplit({ DEVICE: 4, MOBILE: 0, OTHER: 0 })).toBe('4 biometric');
  });
});
