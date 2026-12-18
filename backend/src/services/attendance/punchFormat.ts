// Reading what eSSL / ZKTeco readers send. Pure, no DB.
//
// Two layouts carry the same punches, tab-separated, one a line:
//   pushed (table=ATTLOG): user ID, date time, in/out code, verify mode, work code, ...
//   USB file (attlog.dat): user ID, date time, reader no. or verify mode, in/out code, ...
// The in/out code is the third field when pushed and the fourth in the file.

import { isRealDate } from '../attendanceCalc';

export type DirectionMode = 'AUTO' | 'KEYS' | 'IN' | 'OUT';
export const DIRECTION_MODES: DirectionMode[] = ['AUTO', 'KEYS', 'IN', 'OUT'];

export interface RawPunch { line: number; userId: string; date: string; time: string; code: number | null }

const PUNCH_LINE = /^\s*([A-Za-z0-9_.-]{1,32})\s+(\d{4}-\d{2}-\d{2})[ T](([01]\d|2[0-3]):[0-5]\d):[0-5]\d(?:[ \t](.*))?$/;

function readLine(text: string, codeAt: number): Omit<RawPunch, 'line'> | null {
  const m = PUNCH_LINE.exec(text);
  if (!m || !isRealDate(m[2])) return null;
  const rest = m[5] ?? '';
  const code = (rest.includes('\t') ? rest.split('\t') : rest.trim().split(/\s+/))[codeAt]?.trim() ?? '';
  return { userId: m[1], date: m[2], time: m[3], code: /^\d{1,3}$/.test(code) ? Number(code) : null };
}

function readPunches(text: string, codeAt: number) {
  const punches: RawPunch[] = [];
  const badLines: number[] = [];
  text.split(/\r\n|\r|\n/).forEach((l, i) => {
    if (!l.trim()) return;
    const p = readLine(l, codeAt);
    if (!p) badLines.push(i + 1);
    else if (Number(p.userId) !== 0) punches.push({ line: i + 1, ...p }); // user 0 is the door itself, not a person
  });
  return { punches, badLines };
}

export const parseAttlog = (body: string) => readPunches(body, 0);
export const parseAttlogFile = (text: string) => readPunches(text, 1);

// An attlog.dat file rather than CSV: the first line has the date and time,
// with seconds, in one field.
export function isAttlogFile(text: string): boolean {
  const first = text.split(/\r\n|\r|\n/).find(l => l.trim());
  return !!first && PUNCH_LINE.test(first);
}

// 0 check in, 1 check out, 2 break out, 3 break in, 4 overtime in, 5 overtime
// out. Anything else (255 on readers with no keys) says nothing.
const KEY_DIRECTION: Record<number, string> = { 0: 'IN', 1: 'OUT', 2: 'OUT', 3: 'IN', 4: 'IN', 5: 'OUT' };

// Most sites never press the in/out key, so every punch arrives as "check in".
// The code is therefore used only where the reader is set to KEYS.
export function directionFor(mode: string, code: number | null): string {
  if (mode === 'IN' || mode === 'OUT') return mode;
  return mode === 'KEYS' && code !== null ? KEY_DIRECTION[code] ?? 'AUTO' : 'AUTO';
}

// The date and time on a wall clock at this offset from UTC.
export function localTime(now: Date, utcOffsetMinutes: number): { date: string; time: string } {
  const iso = new Date(now.getTime() + utcOffsetMinutes * 60000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

const FUTURE_MINUTES = 10;

// A punch from the future, or from before these readers existed, means the
// reader's clock is wrong (they fall back to the year 2000 when a battery dies).
export function clockIsWrong(p: { date: string; time: string }, now: Date, utcOffsetMinutes: number): boolean {
  if (p.date < '2010-01-01') return true;
  const limit = localTime(new Date(now.getTime() + FUTURE_MINUTES * 60000), utcOffsetMinutes);
  return `${p.date} ${p.time}` > `${limit.date} ${limit.time}`;
}

// The reader's TimeZone option: whole hours as hours, anything else as minutes
// (+5:30 is 330).
export const timeZoneOption = (utcOffsetMinutes: number) =>
  String(utcOffsetMinutes % 60 === 0 ? utcOffsetMinutes / 60 : utcOffsetMinutes);

// The reply to a reader's first call. Stamp is the bookmark it last gave us; 0
// asks for every punch it holds. TransFlag says what to send: punches only, or
// (when its users are managed from here) user records as well, never
// fingerprint or face templates or photos. Old and new firmware read different
// names for the same bookmark, so both are sent.
export function handshakeReply(d: { serialNumber: string; attlogStamp: string; utcOffsetMinutes: number; setClock: boolean; syncUsers?: boolean; userStamp?: string }): string {
  const userStamp = d.syncUsers ? d.userStamp || '0' : '9999';
  return [
    `GET OPTION FROM: ${d.serialNumber}`,
    `Stamp=${d.attlogStamp}`,
    `ATTLOGStamp=${d.attlogStamp}`,
    `OpStamp=${userStamp}`,
    `OPERLOGStamp=${userStamp}`,
    'ErrorDelay=60',
    'Delay=30',
    'TransTimes=00:00;14:05',
    'TransInterval=1',
    // Punches, the reader's log, (photos), new users, changed users, ...
    `TransFlag=${d.syncUsers ? '1101100000' : '1000000000'}`,
    ...(d.setClock ? [`TimeZone=${timeZoneOption(d.utcOffsetMinutes)}`] : []),
    'Realtime=1',
    'Encrypt=0',
  ].join('\n') + '\n';
}

// A bookmark safe to keep and send back (it goes into a line-based reply).
export const isStamp = (s: string) => /^[A-Za-z0-9:. -]{1,32}$/.test(s);
