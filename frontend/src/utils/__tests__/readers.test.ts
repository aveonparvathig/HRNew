import { describe, it, expect } from 'vitest';
import { deviceAddress, offsetLabel, readerStatus, serverOf, type Reader } from '../readers';

const base: Reader = {
  id: '1', name: 'Gate', serialNumber: 'A1', active: true, directionMode: 'AUTO', pushKey: 'abc', requireKey: true, allowedIps: [],
  utcOffsetMinutes: 330, setClock: true, startDate: '', lastSeenAt: null, lastSeenIp: '', lastPunch: '', lastRefusedAt: null, lastRefusedReason: '',
  syncUsers: false, usersReadAt: null, traceUntil: null,
};

describe('device address', () => {
  it('is the API server, not the site, when they differ', () => {
    expect(serverOf('https://api.example.com/api', 'https://hr.example.com')).toBe('https://api.example.com');
    expect(serverOf('/api', 'https://hr.example.com')).toBe('https://hr.example.com');
  });
  it('carries the secret only when it is needed', () => {
    expect(deviceAddress('https://x', base)).toBe('https://x/d/abc');
    expect(deviceAddress('https://x', { ...base, requireKey: false })).toBe('https://x');
  });
});

describe('readerStatus', () => {
  const now = Date.parse('2026-12-01T10:00:00Z');
  it('goes from never seen to online to offline', () => {
    expect(readerStatus(base, now).label).toBe('not connected yet');
    expect(readerStatus({ ...base, lastSeenAt: '2026-12-01T09:58:00Z' }, now).label).toBe('online');
    expect(readerStatus({ ...base, lastSeenAt: '2026-12-01T09:00:00Z' }, now).label).toBe('offline');
  });
  it('says when a device is being turned away', () => {
    expect(readerStatus({ ...base, lastRefusedReason: 'KEY' }, now).label).toBe('refused');
    expect(readerStatus({ ...base, active: false, lastRefusedReason: 'INACTIVE' }, now).label).toBe('disabled');
  });
});

it('names time zones', () => {
  expect([330, 0, -210].map(offsetLabel)).toEqual(['UTC+5:30', 'UTC+0:00', 'UTC−3:30']);
});
