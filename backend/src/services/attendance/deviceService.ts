import { randomInt, timingSafeEqual } from 'crypto';
import { BlockList, isIP, isIPv4 } from 'net';
import type { AttendanceDevice } from '@prisma/client';
import { prisma } from '../../config/database';
import { AppError } from '../../middleware/errorHandler';
import { isRealDate } from '../attendanceCalc';
import { loadMatcher, savePunches, type NewPunch } from './attendanceService';
import { clockIsWrong, directionFor, DIRECTION_MODES, isStamp, parseAttlog } from './punchFormat';
import { looseId } from './punchMatch';

const str = (v: any) => String(v ?? '').trim();
const serialOf = (v: any) => str(v).toUpperCase();
const SERIAL = /^[A-Z0-9_-]{4,64}$/;

// --- Letting a reader in ---------------------------------------------------

// Short enough to type on a reader's keypad: 12 characters, no look-alikes,
// about 59 bits.
const KEY_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const newKey = () => Array.from({ length: 12 }, () => KEY_CHARS[randomInt(KEY_CHARS.length)]).join('');

function sameKey(given: string, wanted: string): boolean {
  const a = Buffer.from(given.toLowerCase()), b = Buffer.from(wanted);
  return a.length === b.length && timingSafeEqual(a, b);
}

const plainIp = (ip: string) => ip.replace(/^::ffff:(?=\d+\.)/i, '');

function parseRange(entry: string): { ip: string; bits: number; family: 'ipv4' | 'ipv6' } | null {
  const [ip, bits, extra] = entry.split('/');
  if (!isIP(ip) || extra !== undefined) return null;
  const family = isIPv4(ip) ? 'ipv4' as const : 'ipv6' as const;
  const max = family === 'ipv4' ? 32 : 128;
  if (bits === undefined) return { ip, bits: max, family };
  return /^\d{1,3}$/.test(bits) && Number(bits) >= 1 && Number(bits) <= max ? { ip, bits: Number(bits), family } : null;
}

export function ipAllowed(ip: string, allowed: string[]): boolean {
  if (!allowed.length) return true;
  const addr = plainIp(ip);
  if (!isIP(addr)) return false;
  const list = new BlockList();
  for (const entry of allowed) {
    const r = parseRange(entry);
    if (r) list.addSubnet(r.ip, r.bits, r.family);
  }
  return list.check(addr, isIPv4(addr) ? 'ipv4' : 'ipv6');
}

// The registered reader making this call, or null. The caller is told nothing
// about why; a known reader's refusal is noted on its own row for HR.
export async function admitDevice(serial: string, key: string, ip: string): Promise<AttendanceDevice | null> {
  const serialNumber = serialOf(serial);
  if (!SERIAL.test(serialNumber)) return null;
  const found = await prisma.attendanceDevice.findUnique({ where: { serialNumber }, include: { organization: { select: { status: true } } } });
  if (!found || found.organization.status !== 'ACTIVE') return null;
  const { organization, ...device } = found;

  const refused = !device.active ? 'INACTIVE'
    : device.requireKey && !sameKey(key, device.pushKey) ? 'KEY'
    : !ipAllowed(ip, device.allowedIps) ? 'IP' : '';
  const now = new Date();
  if (refused) {
    // At most one write a minute, however often it is tried.
    if (refused !== device.lastRefusedReason || !device.lastRefusedAt || now.getTime() - device.lastRefusedAt.getTime() > 60000) {
      await prisma.attendanceDevice.update({ where: { id: device.id }, data: { lastRefusedAt: now, lastRefusedReason: refused } });
    }
    return null;
  }
  await prisma.attendanceDevice.update({ where: { id: device.id }, data: { lastSeenAt: now, lastSeenIp: plainIp(ip), lastRefusedReason: '' } });
  return device;
}

// --- Punches from a reader -------------------------------------------------

type Held = { userId: string; date: string; time: string; direction: string; reason: string };

// A locked month only matters for punches it doesn't already have: a reader
// that sends everything again must not fill HR's list with recorded punches.
async function notYetRecorded<T extends NewPunch>(organizationId: string, punches: T[]): Promise<T[]> {
  if (!punches.length) return [];
  const dates = punches.map(p => p.date).sort();
  const have = await prisma.swipe.findMany({
    where: { organizationId, personId: { in: [...new Set(punches.map(p => p.personId))] }, date: { gte: dates[0], lte: dates[dates.length - 1] } },
    select: { personId: true, date: true, time: true },
  });
  const keys = new Set(have.map(s => `${s.personId}|${s.date}|${s.time}`));
  return punches.filter(p => !keys.has(`${p.personId}|${p.date}|${p.time}`));
}

// Store one ATTLOG upload. Safe to repeat: a reader sends the same punches
// again whenever it misses our reply. Throws only when the database fails, so
// the reader keeps its punches and tries again.
export async function recordAttlog(device: AttendanceDevice, body: string, stamp: string, now = new Date()) {
  const { organizationId } = device;
  const { punches, badLines } = parseAttlog(body);
  const held: Held[] = [];
  const matched: (NewPunch & { userId: string })[] = [];
  let lastPunch = device.lastPunch;

  const matcher = punches.length ? await loadMatcher(organizationId) : null;
  for (const p of punches) {
    const row = { userId: p.userId, date: p.date, time: p.time, direction: directionFor(device.directionMode, p.code) };
    if (clockIsWrong(p, now, device.utcOffsetMinutes)) { held.push({ ...row, reason: 'CLOCK' }); continue; }
    if (`${p.date} ${p.time}` > lastPunch) lastPunch = `${p.date} ${p.time}`;
    if (device.startDate && p.date < device.startDate) continue;
    const m = matcher!.forDevice(p.userId);
    if ('reason' in m) held.push({ ...row, reason: m.reason });
    else matched.push({ ...row, personId: m.personId });
  }

  const { created, duplicates, locked } = await savePunches(organizationId, matched, 'DEVICE', device.id);
  for (const { userId, date, time, direction } of await notYetRecorded(organizationId, locked.map(l => l.punch))) {
    held.push({ userId, date, time, direction, reason: 'LOCKED' });
  }
  for (let i = 0; i < held.length; i += 2000) {
    await prisma.heldPunch.createMany({
      data: held.slice(i, i + 2000).map(h => ({ organizationId, deviceId: device.id, ...h })), skipDuplicates: true,
    });
  }
  // The bookmark moves only once everything above is stored.
  await prisma.attendanceDevice.update({ where: { id: device.id }, data: { lastPunch, ...(isStamp(stamp) ? { attlogStamp: stamp } : {}) } });
  return { created, duplicates, held: held.length, badLines: badLines.length };
}

// --- Punches waiting for HR ------------------------------------------------

export async function listHeld(organizationId: string) {
  const [groups, devices] = await Promise.all([
    prisma.heldPunch.groupBy({
      by: ['userId', 'deviceId', 'reason'], where: { organizationId },
      _count: { _all: true }, _min: { date: true }, _max: { date: true },
    }),
    prisma.attendanceDevice.findMany({ where: { organizationId }, select: { id: true, name: true } }),
  ]);
  const nameOf = new Map(devices.map(d => [d.id, d.name]));
  return groups
    .map(g => ({
      userId: g.userId, deviceId: g.deviceId, deviceName: nameOf.get(g.deviceId) ?? '', reason: g.reason,
      count: g._count._all, firstDate: g._min.date, lastDate: g._max.date,
    }))
    .sort((a, b) => String(b.lastDate).localeCompare(String(a.lastDate)) || a.userId.localeCompare(b.userId, 'en', { numeric: true }));
}

// Match the waiting punches again, after a Biometric ID was filled in or a
// month reopened. Punches from a wrong clock are never used.
export async function retryHeld(organizationId: string) {
  const [rows, matcher] = await Promise.all([
    prisma.heldPunch.findMany({ where: { organizationId, reason: { not: 'CLOCK' } } }),
    loadMatcher(organizationId),
  ]);
  const ready = new Map<string, { heldId: string; personId: string; date: string; time: string; direction: string }[]>();
  const nowReason = new Map<string, string[]>();
  const stays = (id: string, was: string, reason: string) => {
    if (was !== reason) nowReason.set(reason, [...(nowReason.get(reason) ?? []), id]);
  };
  const was = new Map(rows.map(r => [r.id, r.reason]));
  for (const r of rows) {
    const m = matcher.forDevice(r.userId);
    if ('reason' in m) { stays(r.id, r.reason, m.reason); continue; }
    const list = ready.get(r.deviceId) ?? [];
    list.push({ heldId: r.id, personId: m.personId, date: r.date, time: r.time, direction: r.direction });
    ready.set(r.deviceId, list);
  }
  let saved = 0;
  for (const [deviceId, punches] of ready) {
    const { locked } = await savePunches(organizationId, punches, 'DEVICE', deviceId);
    const lockedIds = new Set(locked.map(l => l.punch.heldId));
    for (const id of lockedIds) stays(id, was.get(id)!, 'LOCKED');
    const done = punches.filter(p => !lockedIds.has(p.heldId)).map(p => p.heldId);
    for (let i = 0; i < done.length; i += 2000) await prisma.heldPunch.deleteMany({ where: { id: { in: done.slice(i, i + 2000) } } });
    saved += done.length;
  }
  for (const [reason, ids] of nowReason) {
    for (let i = 0; i < ids.length; i += 2000) await prisma.heldPunch.updateMany({ where: { id: { in: ids.slice(i, i + 2000) } }, data: { reason } });
  }
  return { saved, waiting: await prisma.heldPunch.count({ where: { organizationId } }) };
}

// Say who a user ID is: it becomes the person's Biometric ID, and any waiting
// punches follow.
export async function linkUser(organizationId: string, userId: string, personId: string) {
  const people = await prisma.person.findMany({
    where: { organizationId, kind: 'CANDIDATE', isEmployee: true },
    select: { id: true, name: true, biometricId: true, employmentStatus: true },
  });
  const person = people.find(p => p.id === personId);
  if (!person) throw new AppError(400, 'Pick a valid employee');
  const id = looseId(userId);
  if (person.biometricId.trim() && looseId(person.biometricId) !== id) {
    throw new AppError(409, `${person.name} already has Biometric ID ${person.biometricId.trim()}. Change it on their profile first.`);
  }
  const other = people.find(p => p.id !== personId && p.biometricId.trim() && looseId(p.biometricId) === id && !['RESIGNED', 'TERMINATED'].includes(p.employmentStatus));
  if (other) throw new AppError(409, `${other.name} already has Biometric ID ${other.biometricId.trim()}`);
  if (!person.biometricId.trim()) await prisma.person.update({ where: { id: person.id }, data: { biometricId: userId } });
  return retryHeld(organizationId);
}

export async function assignHeld(organizationId: string, userId: string, personId: string) {
  if (!await prisma.heldPunch.findFirst({ where: { organizationId, userId } })) throw new AppError(404, 'No punches are waiting for this user ID');
  return linkUser(organizationId, userId, personId);
}

export async function dismissHeld(organizationId: string, deviceId: string, userId: string, reason: string) {
  return (await prisma.heldPunch.deleteMany({ where: { organizationId, deviceId, userId, reason } })).count;
}

// --- Managing readers ------------------------------------------------------

export async function listDevices(organizationId: string) {
  return prisma.attendanceDevice.findMany({ where: { organizationId }, orderBy: [{ active: 'desc' }, { name: 'asc' }] });
}

export async function saveDevice(organizationId: string, b: any, id?: string) {
  const current = id ? await prisma.attendanceDevice.findFirst({ where: { id, organizationId } }) : null;
  if (id && !current) throw new AppError(404, 'Device not found');

  const name = str(b.name).slice(0, 80);
  if (!name) throw new AppError(400, 'Enter a name for the device');
  const serialNumber = serialOf(b.serialNumber);
  if (!SERIAL.test(serialNumber)) throw new AppError(400, 'Enter the serial number as the device shows it (letters and numbers)');
  const directionMode = str(b.directionMode) || 'AUTO';
  if (!DIRECTION_MODES.includes(directionMode as any)) throw new AppError(400, 'Pick how IN and OUT are worked out');
  const utcOffsetMinutes = Number(b.utcOffsetMinutes ?? 330);
  if (!Number.isInteger(utcOffsetMinutes) || utcOffsetMinutes < -720 || utcOffsetMinutes > 840) throw new AppError(400, 'Pick a valid time zone');
  const startDate = str(b.startDate);
  if (startDate && !isRealDate(startDate)) throw new AppError(400, 'Pick a valid start date');
  const allowedIps = (Array.isArray(b.allowedIps) ? b.allowedIps : str(b.allowedIps).split(/[\s,;]+/)).map(str).filter(Boolean);
  const badIp = allowedIps.find((e: string) => !parseRange(e));
  if (badIp) throw new AppError(400, `"${badIp}" is not an IP address or range`);
  if (allowedIps.length > 20) throw new AppError(400, 'List at most 20 addresses');

  const data = {
    name, serialNumber, directionMode, utcOffsetMinutes, startDate, allowedIps,
    active: b.active === undefined ? true : Boolean(b.active),
    requireKey: b.requireKey === undefined ? true : Boolean(b.requireKey),
    setClock: b.setClock === undefined ? true : Boolean(b.setClock),
    syncUsers: b.syncUsers === undefined ? current?.syncUsers ?? false : Boolean(b.syncUsers),
  };
  // A different reader, or an earlier start: ask for all its punches again.
  const fromTheStart = current && (current.serialNumber !== serialNumber || startDate < current.startDate);
  try {
    return current
      ? await prisma.attendanceDevice.update({ where: { id: current.id }, data: { ...data, ...(fromTheStart ? { attlogStamp: '0' } : {}) } })
      : await prisma.attendanceDevice.create({ data: { organizationId, pushKey: newKey(), ...data } });
  } catch (err: any) {
    if (err?.code === 'P2002') throw new AppError(409, 'A device with this serial number is already registered');
    throw err;
  }
}

export async function renewKey(organizationId: string, id: string) {
  const device = await prisma.attendanceDevice.findFirst({ where: { id, organizationId } });
  if (!device) throw new AppError(404, 'Device not found');
  return prisma.attendanceDevice.update({ where: { id: device.id }, data: { pushKey: newKey() } });
}
