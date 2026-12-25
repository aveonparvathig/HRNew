import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { readPunchRows, type SheetCell } from '../attendance/punchSheet';
import { MAX_PUNCH_ROWS, readPunchSheet } from '../sheets';

const now = new Date('2026-12-20T06:00:00Z');
const read = (rows: SheetCell[][], useKeys = false, date1904 = false) => {
  const r = readPunchRows({ rows, date1904 }, useKeys, now);
  if ('problem' in r) throw new Error(r.problem);
  return r;
};
const punches = (rows: SheetCell[][], useKeys = false) => read(rows, useKeys).punches.map(p => `${p.userId} ${p.date} ${p.time} ${p.direction}`);
const one = (v: SheetCell) => {
  const r = read([['User ID', 'Date/Time'], ['7', v]]);
  return r.punches[0] ? `${r.punches[0].date} ${r.punches[0].time}` : r.skipped[0].reason;
};
// 5 Oct 2026 as Excel counts it
const OCT5 = 46300;

describe('finding the columns', () => {
  it('skips title lines above the headings', () => {
    const r = read([['Attendance log'], [], ['Department', 'AC-No.', 'Name', 'Date/Time'], ['HR', 7, 'Asha', '05/10/2026 09:02']]);
    expect(r.columns).toEqual({ id: 'AC-No.', when: ['Date/Time'], direction: '' });
    expect(r.punches).toEqual([{ row: 4, userId: '7', date: '2026-10-05', time: '09:02', direction: 'AUTO' }]);
  });
  it('reads date and time from two columns', () => {
    expect(punches([['Emp Code', 'Date', 'Time'], ['E1', OCT5, 0.3764], ['E1', '05-Oct-2026', '6:10 PM']])).toEqual(['E1 2026-10-05 09:02 AUTO', 'E1 2026-10-05 18:10 AUTO']);
  });
  it('reads a lone Time or Log Date column that holds both', () => {
    expect(punches([['No.', 'Time'], [7, '05/10/2026 09:02:11']])).toEqual(['7 2026-10-05 09:02 AUTO']);
    expect(punches([['User ID', 'Log Date'], [7, OCT5 + 0.5]])).toEqual(['7 2026-10-05 12:00 AUTO']);
  });
  it('prefers the reader\'s user ID, and says when it had employee codes', () => {
    expect(read([['No.', 'Employee Code', 'User ID', 'Date/Time']]).columns.id).toBe('User ID');
    expect(read([['No.', 'Employee Code', 'User ID', 'Date/Time']]).byEmployeeCode).toBe(false);
    expect(read([['No.', 'Employee Code', 'Date/Time']]).byEmployeeCode).toBe(true);
  });
  it('refuses a No. column that only counts the rows', () => {
    const rows = [1, 2, 3, 4].map(n => [n, '05/10/2026 09:02']);
    expect(() => read([['No.', 'Date/Time'], ...rows])).toThrow(/only counts the rows/);
  });
  it('says what is missing', () => {
    expect(() => read([['User ID', 'Name']])).toThrow(/no date and time/);
    expect(() => read([['Name', 'Date/Time']])).toThrow(/no ID/);
    expect(() => read([['hello']])).toThrow(/headings/);
  });
});

describe('reading dates and times', () => {
  it.each([
    [OCT5 + 9 / 24 + 2 / 1440, '2026-10-05 09:02'],
    [OCT5 + (9 * 3600 + 2 * 60 + 59) / 86400, '2026-10-05 09:02'],
    [OCT5, '2026-10-05 00:00'],
    ['05/10/2026 09:02', '2026-10-05 09:02'],
    ['5-10-26 9:02', '2026-10-05 09:02'],
    ['2026-10-05 09:02:59', '2026-10-05 09:02'],
    ['2026-10-05T09:02:59', '2026-10-05 09:02'],
    ['2026/10/05 09:02:59', '2026-10-05 09:02'],
    ['05-Oct-26 09:02', '2026-10-05 09:02'],
    ['05/10/2026 12:05 AM', '2026-10-05 00:05'],
    ['05/10/2026 12:05:10 pm', '2026-10-05 12:05'],
    ['05/10/2026 6:10PM', '2026-10-05 18:10'],
    ['05/10/2026 6:10 p.m.', '2026-10-05 18:10'],
    ['10/25/2026 09:02', 'the date or time could not be read'],
    ['05/10/2026', 'the date or time could not be read'],
    ['05/10/2026 25:00', 'the date or time could not be read'],
    ['01/01/2027 09:00', 'the date is in the future or before 2010'],
    ['01/01/2000 09:00', 'the date is in the future or before 2010'],
  ])('%s', (cell, want) => expect(one(cell)).toBe(want));

  it('counts from 1904 when the workbook does', () => {
    expect(read([['User ID', 'Date/Time'], [7, OCT5 - 1462 + 0.5]], false, true).punches[0]).toMatchObject({ date: '2026-10-05', time: '12:00' });
  });
});

describe('rows', () => {
  const head = ['User ID', 'Date/Time', 'State'];
  const at = '05/10/2026 09:02';
  it('uses IN and OUT only when asked', () => {
    const rows = [head, ...['C/In', 'C/Out', 'Check In', 'Break Out', 'O', 1, 'Fingerprint', null].map(s => [7, at, s] as SheetCell[])];
    expect(read(rows, true).punches.map(p => p.direction)).toEqual(['IN', 'OUT', 'IN', 'OUT', 'OUT', 'OUT', 'AUTO', 'AUTO']);
    expect(read(rows).punches.every(p => p.direction === 'AUTO')).toBe(true);
  });
  it('passes over blanks, repeated headings and user 0, and reports the rest', () => {
    const r = read([head, [null, null, null], [0, at, ''], ['User ID', 'Date/Time', 'State'], [null, at, ''], ['Total', 12, ''], ['007', at, '']]);
    expect(r.punches.map(p => [p.row, p.userId])).toEqual([[7, '007']]);
    expect(r.skipped.map(s => s.row)).toEqual([5, 6]);
  });
  it('says when there is a date but no time', () => {
    expect(read([['User ID', 'Log Date'], [7, OCT5]]).skipped).toEqual([{ row: 2, reason: 'there is a date but no time' }]);
  });
});

describe('opening the file', () => {
  const book = (rows: any[][], bookType: XLSX.BookType) => {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws.B2 = { t: 'n', v: OCT5 + 0.5, z: 'dd/mm/yyyy hh:mm' };
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Log');
    return XLSX.write(wb, { type: 'base64', bookType }) as string;
  };
  const rows = [['User ID', 'Date/Time'], ['007', null], ['7', '05/10/2026 09:02']];
  const base64 = (s: string) => Buffer.from(s).toString('base64');

  it.each(['xlsx', 'biff8', 'biff5'] as const)('%s, real dates and text', async type => {
    const grid = await readPunchSheet(`data:application/octet-stream;base64,${book(rows, type)}`);
    expect(punches(grid.rows)).toEqual(['007 2026-10-05 12:00 AUTO', '7 2026-10-05 09:02 AUTO']);
  });
  it('a web page or text saved as .xls keeps its dates day first', async () => {
    const html = '<html><body><table><tr><th>User ID</th><th>Date/Time</th></tr><tr><td>007</td><td>05/10/2026 09:02:00</td></tr></table></body></html>';
    expect(punches((await readPunchSheet(base64(html))).rows)).toEqual(['007 2026-10-05 09:02 AUTO']);
    expect(punches((await readPunchSheet(base64('User ID\tDate/Time\n007\t05/10/2026 09:02:00\n'))).rows)).toEqual(['007 2026-10-05 09:02 AUTO']);
  });
  it('refuses what it cannot use', async () => {
    await expect(readPunchSheet('')).rejects.toThrow(/Attach/);
    await expect(readPunchSheet(Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]).toString('base64'))).rejects.toThrow(/Could not read/);
    await expect(readPunchSheet(Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64'))).rejects.toThrow(/too large/);
    const many = base64('User ID,Date/Time\n' + '7,1\n'.repeat(MAX_PUNCH_ROWS + 25));
    await expect(readPunchSheet(many)).rejects.toThrow(/more than 50000 rows/);
  });
});
