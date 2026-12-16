import { describe, it, expect } from 'vitest';
import { clockIsWrong, directionFor, handshakeReply, isAttlogFile, isStamp, localTime, parseAttlog, parseAttlogFile, timeZoneOption } from '../attendance/punchFormat';
import { buildMatcher, type MatchPerson } from '../attendance/punchMatch';
import { ipAllowed } from '../attendance/deviceService';

describe('reading pushed punches (ATTLOG)', () => {
  it('reads tab-separated lines with any line ending', () => {
    const { punches, badLines } = parseAttlog('12\t2026-12-01 09:02:11\t0\t1\t0\t0\r\n12\t2026-12-01 18:10:59\t1\t15\t\t0\n');
    expect(punches).toEqual([
      { line: 1, userId: '12', date: '2026-12-01', time: '09:02', code: 0 },
      { line: 2, userId: '12', date: '2026-12-01', time: '18:10', code: 1 },
    ]);
    expect(badLines).toEqual([]);
  });
  it('keeps the fields in place when the in/out code is empty', () => {
    expect(parseAttlog('7\t2026-12-01 09:02:11\t\t1').punches[0].code).toBeNull();
  });
  it('reads the oldest layout, separated by spaces', () => {
    expect(parseAttlog('982 2008-02-25 12:08:21 1 0').punches[0]).toMatchObject({ userId: '982', time: '12:08', code: 1 });
  });
  it('leaves out bad lines and keeps the good ones', () => {
    const { punches, badLines } = parseAttlog('1\t2026-02-30 09:00:00\t0\n\n2\t2026-12-01 25:00:00\t0\n<b>\t2026-12-01 09:00:00\n3\t2026-12-01 09:00:00\t0');
    expect(punches.map(p => p.userId)).toEqual(['3']);
    expect(badLines).toEqual([1, 3, 4]);
  });
  it('ignores door events, sent as user 0', () => {
    expect(parseAttlog('0\t2026-12-01 09:00:00\t200\t0')).toEqual({ punches: [], badLines: [] });
  });
  it('copes with a very long line of rubbish', () => {
    expect(parseAttlog(' '.repeat(200000) + 'x').badLines).toEqual([1]);
  });
});

describe('reading attlog.dat', () => {
  const file = '        7\t2026-12-01 09:02:11\t1\t0\t1\t0\r\n      123\t2026-12-01 18:10:00\t1\t1\t15\t0\r\n';
  it('takes the in/out code from the fourth field', () => {
    expect(parseAttlogFile(file).punches.map(p => [p.userId, p.code])).toEqual([['7', 0], ['123', 1]]);
  });
  it('tells the file from CSV', () => {
    expect(isAttlogFile(file)).toBe(true);
    expect(isAttlogFile('EMP001,2026-10-05,09:02,IN')).toBe(false);
    expect(isAttlogFile('EMP001\t2026-10-05\t09:02\tIN')).toBe(false);
    expect(isAttlogFile('code,date,time')).toBe(false);
  });
});

describe('directionFor', () => {
  it('ignores the in/out code unless the reader is set to use it', () => {
    expect(directionFor('AUTO', 0)).toBe('AUTO');
    expect(directionFor('KEYS', 0)).toBe('IN');
    expect([1, 2, 3, 4, 5].map(c => directionFor('KEYS', c))).toEqual(['OUT', 'OUT', 'IN', 'IN', 'OUT']);
    expect(directionFor('KEYS', 255)).toBe('AUTO');
    expect(directionFor('KEYS', null)).toBe('AUTO');
  });
  it('a one-way door decides by itself', () => {
    expect(directionFor('IN', 1)).toBe('IN');
    expect(directionFor('OUT', 0)).toBe('OUT');
  });
});

describe('reader clocks', () => {
  const now = new Date('2026-12-01T20:00:00Z'); // 01:30 on the 2nd in India
  it('compares in the reader\'s own time zone', () => {
    expect(localTime(now, 330)).toEqual({ date: '2026-12-02', time: '01:30' });
    expect(clockIsWrong({ date: '2026-12-02', time: '01:30' }, now, 330)).toBe(false);
    expect(clockIsWrong({ date: '2026-12-02', time: '01:30' }, now, 0)).toBe(true);
  });
  it('allows a few minutes of drift, not hours, and no year 2000', () => {
    expect(clockIsWrong({ date: '2026-12-02', time: '01:39' }, now, 330)).toBe(false);
    expect(clockIsWrong({ date: '2026-12-02', time: '04:00' }, now, 330)).toBe(true);
    expect(clockIsWrong({ date: '2000-01-01', time: '00:05' }, now, 330)).toBe(true);
  });
});

describe('handshake', () => {
  const d = { serialNumber: 'ABC1', attlogStamp: '0', utcOffsetMinutes: 330, setClock: true };
  it('asks for punches only and hands back the bookmark', () => {
    const lines = handshakeReply({ ...d, attlogStamp: '777' }).split('\n');
    expect(lines[0]).toBe('GET OPTION FROM: ABC1');
    expect(lines).toEqual(expect.arrayContaining(['Stamp=777', 'ATTLOGStamp=777', 'TransFlag=1000000000', 'Realtime=1', 'TimeZone=330']));
  });
  it('leaves the clock alone when told to', () => {
    expect(handshakeReply({ ...d, setClock: false })).not.toContain('TimeZone');
  });
  it('gives whole hours as hours and the rest as minutes', () => {
    expect([330, 480, -300, 0, -210].map(timeZoneOption)).toEqual(['330', '8', '-5', '0', '-210']);
  });
  it('refuses a bookmark that could add lines to the reply', () => {
    expect(isStamp('2026-04-11 10:30:00')).toBe(true);
    expect(isStamp('1\nRealtime=0')).toBe(false);
    expect(isStamp('')).toBe(false);
  });
});

describe('matching people', () => {
  const p = (id: string, biometricId: string, employeeNo: string, employmentStatus = 'ACTIVE'): MatchPerson => ({ id, biometricId, employeeNo, employmentStatus });

  it('uses the Biometric ID, then the employee code', () => {
    const m = buildMatcher([p('a', '7', 'EMP001'), p('b', '', '8')]);
    expect(m.forDevice('7')).toEqual({ personId: 'a' });
    expect(m.forDevice('8')).toEqual({ personId: 'b' });
    expect(m.forDevice('9')).toEqual({ reason: 'UNKNOWN' });
  });
  it('ignores leading zeros, spaces and case', () => {
    const m = buildMatcher([p('a', ' 0007 ', 'X'), p('b', '', 'Emp9')]);
    expect(m.forDevice('7')).toEqual({ personId: 'a' });
    expect(m.forDevice('emp9')).toEqual({ personId: 'b' });
  });
  it('does not use the code of someone the reader knows by another ID', () => {
    const m = buildMatcher([p('a', '12', '5')]);
    expect(m.forDevice('5')).toEqual({ reason: 'UNKNOWN' });
    expect(m.forImport('5')).toEqual({ personId: 'a' });
  });
  it('never guesses between two people', () => {
    const m = buildMatcher([p('a', '7', '1'), p('b', '07', '2')]);
    expect(m.forDevice('007')).toEqual({ reason: 'AMBIGUOUS' });
    expect(m.forDevice('7')).toEqual({ personId: 'a' }); // the exact one
    expect(buildMatcher([p('a', '7', ''), p('b', '7', '')]).forDevice('7')).toEqual({ reason: 'AMBIGUOUS' });
  });
  it('a reused ID belongs to the person still employed', () => {
    expect(buildMatcher([p('old', '7', '1', 'RESIGNED'), p('new', '7', '2')]).forDevice('7')).toEqual({ personId: 'new' });
    expect(buildMatcher([p('old', '7', '1', 'RESIGNED'), p('new', '', '7')]).forDevice('7')).toEqual({ personId: 'new' });
    expect(buildMatcher([p('old', '7', '1', 'RESIGNED')]).forDevice('7')).toEqual({ personId: 'old' });
  });
  it('a CSV code that means two people is not a match', () => {
    const m = buildMatcher([p('a', '5', 'E1'), p('b', '', '5')]);
    expect(m.forImport('5')).toEqual({ reason: 'AMBIGUOUS' });
    expect(m.forDevice('5')).toEqual({ personId: 'a' });
  });
  it('blank IDs match nobody', () => {
    expect(buildMatcher([p('a', '', '')]).forImport('')).toEqual({ reason: 'UNKNOWN' });
  });
});

describe('ipAllowed', () => {
  it('takes addresses and ranges', () => {
    expect(ipAllowed('1.2.3.4', [])).toBe(true);
    expect(ipAllowed('::ffff:1.2.3.4', ['1.2.3.4'])).toBe(true);
    expect(ipAllowed('1.2.3.9', ['1.2.3.0/24'])).toBe(true);
    expect(ipAllowed('1.2.4.9', ['1.2.3.0/24', '5.5.5.5'])).toBe(false);
    expect(ipAllowed('2001:db8::1', ['2001:db8::/32'])).toBe(true);
    expect(ipAllowed('', ['1.2.3.4'])).toBe(false);
  });
});
