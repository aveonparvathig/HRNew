// Reading an Excel log of punches, one row per punch, as device software saves
// it. Pure, no DB.

import { dateCell, textCell } from '../importCalc';
import { clockIsWrong, directionFor } from './punchFormat';

export type SheetCell = string | number | boolean | null;
export interface PunchGrid { rows: SheetCell[][]; date1904: boolean }

export interface SheetPunch {
  row: number;
  userId: string;
  date: string;
  time: string;
  direction: string;
}
export interface PunchColumns { id: string; when: string[]; direction: string }
export interface PunchSheet {
  columns: PunchColumns;
  // The ID column holds employee codes, not the reader's own user IDs
  byEmployeeCode: boolean;
  punches: SheetPunch[];
  skipped: { row: number; reason: string }[];
}

export const HEADING_ROWS = 20;

// --- Headings --------------------------------------------------------------

const key = (v: SheetCell) => textCell(v).toLowerCase().replace(/[^a-z0-9]/g, '');

// In order of preference
const DEVICE_ID = ['userid', 'biometricid', 'biometricno', 'biometriccode', 'acno', 'enrollno', 'enrollid', 'enrollnumber', 'enrollmentno', 'enrolmentno', 'pin', 'deviceuserid', 'usercode', 'badgenumber', 'badgeno'];
const EMPLOYEE_ID = ['employeecode', 'empcode', 'ecode', 'employeeno', 'empno', 'employeenumber', 'employeeid', 'empid', 'staffcode', 'staffid', 'staffno'];
const PLAIN_NO = ['no'];
const BOTH = ['datetime', 'dateandtime', 'punchdatetime', 'logdatetime', 'attendancedatetime', 'checkdatetime', 'timestamp', 'datetimestamp'];
const DATE = ['date', 'punchdate', 'logdate', 'attendancedate', 'attdate', 'checkdate'];
const TIME = ['time', 'punchtime', 'logtime', 'attendancetime', 'atttime', 'checktime', 'swipetime'];
const DIRECTION = ['inout', 'direction', 'punchdirection', 'inoutstatus', 'inoutmode', 'punchstate', 'attendancestate', 'attstate', 'state', 'logtype', 'checktype', 'punchtype', 'status'];

function findColumns(row: SheetCell[]) {
  const keys = Array.from(row, v => key(v ?? null));
  const at = (names: string[]) => {
    for (const name of names) {
      const i = keys.indexOf(name);
      if (i >= 0) return i;
    }
    return -1;
  };
  const device = at(DEVICE_ID), employee = at(EMPLOYEE_ID), no = at(PLAIN_NO);
  const both = at(BOTH), date = at(DATE), time = at(TIME);
  // A lone Date or Time heading often holds both ("Log Date", "Time")
  const when = both >= 0 ? [both] : date >= 0 && time >= 0 ? [date, time] : [date, time].filter(i => i >= 0);
  return {
    id: device >= 0 ? device : employee >= 0 ? employee : no,
    byEmployeeCode: device < 0 && employee >= 0,
    plainNo: device < 0 && employee < 0 && no >= 0,
    when, direction: at(DIRECTION),
  };
}

// --- Cells -----------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, '0');
const DAY = 86400;

// An Excel date number counts days, with the time as the fraction. Worked out
// in UTC throughout, so the server's own time zone never moves a punch.
function fromNumber(v: number, date1904: boolean): { date: string; time: string } | null {
  if (!isFinite(v) || v < 0 || v > 200000) return null;
  const seconds = Math.round((v + (date1904 ? 1462 : 0)) * DAY);
  const days = Math.floor(seconds / DAY), minutes = Math.floor((seconds % DAY) / 60);
  return {
    date: new Date(Date.UTC(1899, 11, 30) + days * DAY * 1000).toISOString().slice(0, 10),
    time: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`,
  };
}

const TIME_TEXT = /(?:^|[\sT,])(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*([ap])?\.?\s*(?:m\.?)?$/i;

function timeText(s: string): { time: string; before: string } | null {
  const m = TIME_TEXT.exec(s);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]), half = m[3]?.toLowerCase();
  if (minute > 59 || hour > 23 || (half && (hour < 1 || hour > 12))) return null;
  if (half) hour = (hour % 12) + (half === 'p' ? 12 : 0);
  return { time: `${pad(hour)}:${pad(minute)}`, before: s.slice(0, m.index).replace(/[\s,]+$/, '') };
}

// Day first, as dateCell reads it, and also 2026/10/05 and two-digit years.
function dateText(s: string): string {
  const tidy = s
    .replace(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/, '$1-$2-$3')
    .replace(/^(\d{1,2}[-/. ](?:\d{1,2}|[A-Za-z]{3,9})[-/. ])(\d{2})$/, (_, start, year) => `${start}20${year}`);
  return dateCell(tidy) || '';
}

function readDate(v: SheetCell, date1904: boolean): string {
  // Below 1 is a time with no date
  if (typeof v === 'number') return v >= 1 ? fromNumber(v, date1904)?.date ?? '' : '';
  const s = textCell(v);
  return dateText(s) || dateText(timeText(s)?.before ?? '');
}

function readTime(v: SheetCell, date1904: boolean): string {
  if (typeof v === 'number') return fromNumber(v, date1904)?.time ?? '';
  return timeText(textCell(v))?.time ?? '';
}

// "C/In", "Check Out", "Break In", I, O or the reader's own 0 to 5. Anything
// else says nothing.
function readDirection(v: SheetCell): string {
  const s = key(v);
  if (/^\d{1,3}$/.test(s)) return directionFor('KEYS', Number(s));
  if (s === 'i' || /in$/.test(s)) return 'IN';
  if (s === 'o' || /out$/.test(s)) return 'OUT';
  return 'AUTO';
}

// --- The sheet -------------------------------------------------------------

// Every punch in the sheet, or a sentence saying what is missing.
export function readPunchRows(grid: PunchGrid, useKeys: boolean, now: Date, utcOffsetMinutes = 330): PunchSheet | { problem: string } {
  const { rows, date1904 } = grid;
  let head = -1, cols: ReturnType<typeof findColumns> | null = null;
  let sawId = false, sawWhen = false;
  for (let r = 0; r < Math.min(rows.length, HEADING_ROWS); r++) {
    const found = findColumns(rows[r] ?? []);
    if (found.id >= 0 && found.when.length) { head = r; cols = found; break; }
    if (found.id >= 0) sawId = true;
    if (found.when.length) sawWhen = true;
  }
  if (!cols) {
    if (sawId && !sawWhen) return { problem: 'Found an ID column but no date and time. Add a heading such as "Date/Time", or "Date" and "Time".' };
    if (sawWhen && !sawId) return { problem: 'Found a date or time column but no ID. Add a heading such as "User ID" or "Employee Code".' };
    return { problem: `Could not find the headings. The first ${HEADING_ROWS} rows need one row with "User ID" (or "Employee Code") and "Date/Time" (or "Date" and "Time").` };
  }

  const { id, when, direction, byEmployeeCode, plainNo } = cols;
  const headRow = rows[head];
  const punches: SheetPunch[] = [];
  const skipped: PunchSheet['skipped'] = [];
  const ids: string[] = [];

  for (let r = head + 1; r < rows.length; r++) {
    const cells = rows[r] ?? [];
    if (!cells.some(c => textCell(c))) continue;
    const row = r + 1;
    const userId = textCell(cells[id] ?? null);
    // Long reports print the headings again on every page
    if (key(userId) === key(headRow[id]) && key(cells[when[0]] ?? null) === key(headRow[when[0]])) continue;
    if (!userId) { skipped.push({ row, reason: 'no ID' }); continue; }
    ids.push(userId);
    if (Number(userId) === 0) continue; // the door itself, not a person
    const date = readDate(cells[when[0]] ?? null, date1904);
    if (!date) { skipped.push({ row, reason: 'the date or time could not be read' }); continue; }
    const time = readTime(cells[when[when.length - 1]] ?? null, date1904);
    if (!time) { skipped.push({ row, reason: 'the date or time could not be read' }); continue; }
    if (typeof cells[when[0]] === 'number' && when.length === 1 && Number.isInteger(cells[when[0]])
      && !BOTH.includes(key(headRow[when[0]]))) { skipped.push({ row, reason: 'there is a date but no time' }); continue; }
    if (clockIsWrong({ date, time }, now, utcOffsetMinutes)) { skipped.push({ row, reason: 'the date is in the future or before 2010' }); continue; }
    punches.push({ row, userId, date, time, direction: useKeys && direction >= 0 ? readDirection(cells[direction] ?? null) : 'AUTO' });
  }

  // "No." may only count the rows; those numbers would match the wrong people
  if (plainNo && ids.length >= 3 && ids.every((v, i) => Number(v) === Number(ids[0]) + i)) {
    return { problem: 'The "No." column only counts the rows. Add a column headed "User ID" or "Employee Code".' };
  }
  return {
    columns: { id: textCell(headRow[id]), when: when.map(i => textCell(headRow[i])), direction: direction >= 0 ? textCell(headRow[direction]) : '' },
    byEmployeeCode, punches, skipped,
  };
}
