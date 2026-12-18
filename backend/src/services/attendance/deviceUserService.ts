import type { AttendanceDevice, DeviceCommand, DeviceUser } from '@prisma/client';
import { prisma } from '../../config/database';
import { AppError } from '../../middleware/errorHandler';
import { saveDevice } from './deviceService';
import { isStamp } from './punchFormat';
import { buildMatcher, looseId } from './punchMatch';
import { deleteLine, parseResults, parseUsers, pinFitsReader, QUERY_USERS, sameName, traceLines, userLine } from './userFormat';

// The users stored on readers: what each reader has, and the changes HR asks
// for. A reader can't be called; it collects its commands when it next polls
// (every 30 seconds or so) and reports each one back.

const RESEND_AFTER_MS = 5 * 60000; // no answer: hand it out again
const MAX_ATTEMPTS = 5;
const BATCH = 20; // commands in one reply
const TRACE_MINUTES = 30, TRACE_ROWS = 200;
const FAILED_SHOWN_DAYS = 7;

const hasLeft = (status: string) => status === 'RESIGNED' || status === 'TERMINATED';
const chunks = <T>(list: T[], size = 2000) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

// --- Recording what a reader says (to check a model's own wording) ---------

export const tracing = (d: { traceUntil: Date | null }, now = new Date()) => !!d.traceUntil && d.traceUntil > now;

export async function trace(device: AttendanceDevice, way: 'IN' | 'OUT', text: string) {
  if (!tracing(device)) return;
  const lines = traceLines(text);
  if (!lines.length) return;
  const at = Date.now();
  // One millisecond apart, so they read back in order.
  await prisma.deviceTrace.createMany({ data: lines.map((line, i) => ({ deviceId: device.id, way, text: line, createdAt: new Date(at + i) })) });
  const extra = await prisma.deviceTrace.findMany({ where: { deviceId: device.id }, orderBy: { createdAt: 'desc' }, skip: TRACE_ROWS, select: { id: true } });
  if (extra.length) await prisma.deviceTrace.deleteMany({ where: { id: { in: extra.map(e => e.id) } } });
}

async function ownDevice(organizationId: string, id: string) {
  const device = await prisma.attendanceDevice.findFirst({ where: { id, organizationId } });
  if (!device) throw new AppError(404, 'Device not found');
  return device;
}

export async function setTrace(organizationId: string, id: string, on: boolean) {
  const device = await ownDevice(organizationId, id);
  if (on) await prisma.deviceTrace.deleteMany({ where: { deviceId: device.id } });
  return prisma.attendanceDevice.update({ where: { id: device.id }, data: { traceUntil: on ? new Date(Date.now() + TRACE_MINUTES * 60000) : null } });
}

export async function getTrace(organizationId: string, id: string) {
  const device = await ownDevice(organizationId, id);
  const lines = await prisma.deviceTrace.findMany({ where: { deviceId: device.id }, orderBy: { createdAt: 'asc' }, select: { way: true, text: true, createdAt: true } });
  return { recordingUntil: tracing(device) ? device.traceUntil : null, lines };
}

// --- What a reader tells us ------------------------------------------------

// Store the user records in one upload. Safe to repeat.
export async function recordUsers(device: AttendanceDevice, body: string, stamp: string, now = new Date()) {
  const { users } = parseUsers(body);
  if (users.length) {
    const have = new Map((await prisma.deviceUser.findMany({ where: { deviceId: device.id } })).map(u => [u.pin, u]));
    const fresh = users.filter(u => !have.has(u.pin));
    const changed = users.filter(u => {
      const h = have.get(u.pin);
      return h && (h.name !== u.name || h.privilege !== u.privilege || h.card !== u.card || h.hasPassword !== u.hasPassword);
    });
    for (const part of chunks(fresh)) {
      await prisma.deviceUser.createMany({ data: part.map(u => ({ organizationId: device.organizationId, deviceId: device.id, ...u, seenAt: now })), skipDuplicates: true });
    }
    for (const u of changed) await prisma.deviceUser.update({ where: { deviceId_pin: { deviceId: device.id, pin: u.pin } }, data: { ...u, seenAt: now } });
    const changedPins = new Set(changed.map(u => u.pin));
    for (const part of chunks(users.filter(u => have.has(u.pin) && !changedPins.has(u.pin)).map(u => u.pin))) {
      await prisma.deviceUser.updateMany({ where: { deviceId: device.id, pin: { in: part } }, data: { seenAt: now } });
    }
  }
  if (isStamp(stamp) && stamp !== device.userStamp) await prisma.attendanceDevice.update({ where: { id: device.id }, data: { userStamp: stamp } });
  return { users: users.length };
}

// The commands waiting for this reader, marked as handed out.
export async function nextCommands(device: AttendanceDevice, now = new Date()): Promise<{ seq: number; line: string }[]> {
  if (!device.syncUsers) return [];
  const rows = await prisma.deviceCommand.findMany({
    where: { deviceId: device.id, OR: [{ status: 'PENDING' }, { status: 'SENT', sentAt: { lt: new Date(now.getTime() - RESEND_AFTER_MS) } }] },
    orderBy: { seq: 'asc' }, take: BATCH,
  });
  if (!rows.length) return [];
  const lost = rows.filter(r => r.attempts >= MAX_ATTEMPTS), send = rows.filter(r => r.attempts < MAX_ATTEMPTS);
  if (lost.length) await prisma.deviceCommand.updateMany({ where: { id: { in: lost.map(r => r.id) } }, data: { status: 'FAILED', doneAt: now } });
  if (send.length) await prisma.deviceCommand.updateMany({ where: { id: { in: send.map(r => r.id) } }, data: { status: 'SENT', sentAt: now, attempts: { increment: 1 } } });
  return send.map(r => ({ seq: r.seq, line: r.line }));
}

// What the reader says became of them. Our own record of its users follows
// only what it confirms.
export async function commandResults(device: AttendanceDevice, body: string, now = new Date()) {
  let done = 0;
  for (const { seq, code } of parseResults(body)) {
    const cmd = await prisma.deviceCommand.findFirst({ where: { deviceId: device.id, seq, status: 'SENT' } });
    if (!cmd) continue;
    const ok = code >= 0;
    await prisma.deviceCommand.update({ where: { id: cmd.id }, data: { status: ok ? 'DONE' : 'FAILED', returnCode: code, doneAt: now } });
    done++;
    if (!ok) continue;
    if (cmd.kind === 'USER') {
      await prisma.deviceUser.upsert({
        where: { deviceId_pin: { deviceId: device.id, pin: cmd.pin } },
        update: { name: cmd.name, seenAt: now },
        create: { organizationId: device.organizationId, deviceId: device.id, pin: cmd.pin, name: cmd.name, seenAt: now },
      });
    } else if (cmd.kind === 'DELETE') {
      await prisma.deviceUser.deleteMany({ where: { deviceId: device.id, pin: cmd.pin } });
    } else if (cmd.kind === 'QUERY') {
      // Those it did not list are gone from it. If it listed none at all, what
      // we had is kept rather than trusted to be empty.
      const since = cmd.sentAt ?? now;
      if (await prisma.deviceUser.count({ where: { deviceId: device.id, seenAt: { gte: since } } })) {
        await prisma.deviceUser.deleteMany({ where: { deviceId: device.id, seenAt: { lt: since } } });
      }
      await prisma.attendanceDevice.update({ where: { id: device.id }, data: { usersReadAt: now } });
    }
  }
  return done;
}

// --- What HR asks for ------------------------------------------------------

type NewCommand = { kind: 'USER' | 'DELETE' | 'QUERY'; pin: string; name: string; line: string };

async function addCommands(device: { id: string; organizationId: string }, items: NewCommand[], by: string) {
  if (!items.length) return 0;
  // A newer wish for the same user replaces one not yet collected.
  const pins = items.filter(i => i.kind !== 'QUERY').map(i => i.pin);
  if (pins.length) {
    await prisma.deviceCommand.updateMany({
      where: { deviceId: device.id, status: 'PENDING', kind: { in: ['USER', 'DELETE'] }, pin: { in: pins } },
      data: { status: 'CANCELLED', doneAt: new Date() },
    });
  }
  const { nextCommandSeq } = await prisma.attendanceDevice.update({ where: { id: device.id }, data: { nextCommandSeq: { increment: items.length } }, select: { nextCommandSeq: true } });
  const first = nextCommandSeq - items.length;
  await prisma.deviceCommand.createMany({
    data: items.map((item, i) => ({ organizationId: device.organizationId, deviceId: device.id, seq: first + i, createdBy: by, ...item })),
  });
  return items.length;
}

const loadPeople = (organizationId: string) => prisma.person.findMany({
  where: { organizationId, kind: 'CANDIDATE', isEmployee: true },
  select: { id: true, name: true, employeeNo: true, biometricId: true, employmentStatus: true },
});
type PersonRow = Awaited<ReturnType<typeof loadPeople>>[number];
// The ID a person has on readers: the same rule their punches are matched by.
const pinOf = (p: PersonRow) => p.biometricId.trim() || p.employeeNo.trim();

async function managedDevices(organizationId: string, deviceIds: string[]) {
  const devices = await prisma.attendanceDevice.findMany({ where: { organizationId, id: { in: deviceIds.map(String) } }, orderBy: { name: 'asc' } });
  if (!devices.length) throw new AppError(400, 'Pick at least one reader');
  return devices;
}
const notReady = (d: AttendanceDevice, needList = true) =>
  !d.syncUsers ? 'managing users is switched off for this reader'
    : needList && !d.usersReadAt ? 'its users have not been read yet'
    : '';

const usersByKey = async (deviceId: string) =>
  new Map((await prisma.deviceUser.findMany({ where: { deviceId } })).map(u => [looseId(u.pin), u] as [string, DeviceUser]));

type Skipped = { who: string; device: string; reason: string };

// Put these employees on these readers, or correct their names there. A user
// who can open the reader's menu, or has a password on it, is left alone:
// changing one from here could lock the reader's own administrator out.
export async function queueUsers(organizationId: string, personIds: string[], deviceIds: string[], by: string) {
  const [devices, people] = await Promise.all([managedDevices(organizationId, deviceIds), loadPeople(organizationId)]);
  const matcher = buildMatcher(people);
  const chosen = people.filter(p => personIds.includes(p.id));
  if (!chosen.length) throw new AppError(400, 'Pick at least one employee');
  const skipped: Skipped[] = [];
  let queued = 0, same = 0;
  for (const device of devices) {
    const stop = notReady(device);
    if (stop) { skipped.push({ who: `${chosen.length} employee(s)`, device: device.name, reason: stop }); continue; }
    const have = await usersByKey(device.id);
    const items: NewCommand[] = [];
    for (const p of chosen) {
      const skip = (reason: string) => { skipped.push({ who: p.name, device: device.name, reason }); };
      const pin = pinOf(p);
      if (hasLeft(p.employmentStatus)) { skip('has left the company'); continue; }
      if (!pin) { skip('has no Biometric ID or employee code'); continue; }
      const m = matcher.forDevice(pin);
      if (!('personId' in m) || m.personId !== p.id) { skip(`ID ${pin} is also someone else's`); continue; }
      const there = have.get(looseId(pin));
      if (!there) {
        if (!pinFitsReader(pin)) { skip(`ID ${pin} is not digits only (9 at most); give them a Biometric ID`); continue; }
        items.push({ kind: 'USER', pin, name: p.name, line: userLine({ pin, name: p.name }) });
      } else if (sameName(there.name, p.name)) same++;
      else if (there.privilege > 0) skip('is an administrator on the reader; rename them there');
      else if (there.hasPassword) skip('has a password on the reader; rename them there');
      else items.push({ kind: 'USER', pin: there.pin, name: p.name, line: userLine({ pin: there.pin, name: p.name, card: there.card }) });
    }
    queued += await addCommands(device, items, by);
  }
  return { queued, same, skipped };
}

// Take these user IDs off these readers. Their fingerprints and faces on the
// reader go with them; punches already in attendance stay.
export async function queueRemoval(organizationId: string, pins: string[], deviceIds: string[], by: string) {
  const devices = await managedDevices(organizationId, deviceIds);
  const keys = new Set(pins.map(p => looseId(String(p))));
  if (!keys.size) throw new AppError(400, 'Pick at least one user');
  const skipped: Skipped[] = [];
  let queued = 0;
  for (const device of devices) {
    const stop = notReady(device, false);
    if (stop) { skipped.push({ who: `${keys.size} user(s)`, device: device.name, reason: stop }); continue; }
    const items: NewCommand[] = [];
    for (const [key, u] of await usersByKey(device.id)) {
      if (!keys.has(key)) continue;
      if (u.privilege > 0) skipped.push({ who: u.name || u.pin, device: device.name, reason: 'is an administrator on the reader; remove them there' });
      else items.push({ kind: 'DELETE', pin: u.pin, name: u.name, line: deleteLine(u.pin) });
    }
    queued += await addCommands(device, items, by);
  }
  return { queued, skipped };
}

// Ask these readers for their whole user list.
export async function refreshUsers(organizationId: string, deviceIds: string[], by: string) {
  let queued = 0;
  for (const device of await managedDevices(organizationId, deviceIds)) {
    if (!device.syncUsers) continue;
    const waiting = await prisma.deviceCommand.count({ where: { deviceId: device.id, kind: 'QUERY', status: { in: ['PENDING', 'SENT'] } } });
    if (!waiting) queued += await addCommands(device, [{ kind: 'QUERY', pin: '', name: '', line: QUERY_USERS }], by);
  }
  return { queued };
}

export async function retryCommands(organizationId: string, ids: string[], by: string) {
  const failed = await prisma.deviceCommand.findMany({ where: { organizationId, id: { in: ids.map(String) }, status: 'FAILED' }, orderBy: { seq: 'asc' } });
  const byDevice = new Map<string, DeviceCommand[]>();
  for (const c of failed) byDevice.set(c.deviceId, [...(byDevice.get(c.deviceId) ?? []), c]);
  let queued = 0;
  for (const [deviceId, list] of byDevice) {
    queued += await addCommands({ id: deviceId, organizationId }, list.map(c => ({ kind: c.kind as NewCommand['kind'], pin: c.pin, name: c.name, line: c.line })), by);
    await prisma.deviceCommand.updateMany({ where: { id: { in: list.map(c => c.id) } }, data: { status: 'RETRIED' } });
  }
  return { queued };
}

// One already collected may still be carried out by the reader.
export async function cancelCommands(organizationId: string, ids: string[]) {
  const { count } = await prisma.deviceCommand.updateMany({
    where: { organizationId, id: { in: ids.map(String) }, status: { in: ['PENDING', 'SENT', 'FAILED'] } },
    data: { status: 'CANCELLED', doneAt: new Date() },
  });
  return { cancelled: count };
}

// Everything the Device users page shows: one row per user ID, across readers.
export async function listUsers(organizationId: string) {
  const since = new Date(Date.now() - FAILED_SHOWN_DAYS * 86400000);
  const [devices, deviceUsers, people, commands] = await Promise.all([
    prisma.attendanceDevice.findMany({
      where: { organizationId }, orderBy: { name: 'asc' },
      select: { id: true, name: true, active: true, syncUsers: true, usersReadAt: true, lastSeenAt: true },
    }),
    prisma.deviceUser.findMany({ where: { organizationId }, orderBy: { pin: 'asc' } }),
    loadPeople(organizationId),
    prisma.deviceCommand.findMany({
      where: { organizationId, OR: [{ status: { in: ['PENDING', 'SENT'] } }, { status: 'FAILED', createdAt: { gte: since } }] },
      orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }], take: 300,
      select: { id: true, deviceId: true, kind: true, pin: true, name: true, status: true, returnCode: true, attempts: true, createdBy: true, createdAt: true, sentAt: true },
    }),
  ]);
  const matcher = buildMatcher(people);
  const personOf = new Map(people.map(p => [p.id, p]));
  const show = (p: PersonRow) => ({ id: p.id, name: p.name, employeeNo: p.employeeNo, left: hasLeft(p.employmentStatus) });

  type Row = {
    key: string; pin: string; person: ReturnType<typeof show> | null; shared: boolean; fitsReader: boolean;
    on: { deviceId: string; pin: string; name: string; admin: boolean; hasPassword: boolean; nameDiffers: boolean }[];
  };
  const rows = new Map<string, Row>();
  const rowFor = (pin: string) => {
    const key = looseId(pin);
    let row = rows.get(key);
    if (!row) {
      const m = matcher.forDevice(pin);
      const person = 'personId' in m ? personOf.get(m.personId)! : null;
      row = { key, pin, person: person && show(person), shared: !('personId' in m) && m.reason === 'AMBIGUOUS', fitsReader: pinFitsReader(pin), on: [] };
      rows.set(key, row);
    }
    return row;
  };
  for (const u of deviceUsers) {
    const row = rowFor(u.pin);
    row.on.push({ deviceId: u.deviceId, pin: u.pin, name: u.name, admin: u.privilege > 0, hasPassword: u.hasPassword, nameDiffers: !!row.person && !sameName(u.name, row.person.name) });
  }
  // Employees still here who are on no reader yet.
  let noId = 0;
  for (const p of people) {
    if (hasLeft(p.employmentStatus)) continue;
    const pin = pinOf(p);
    if (!pin) { noId++; continue; }
    const m = matcher.forDevice(pin);
    if ('personId' in m && m.personId === p.id) rowFor(pin);
  }
  const users = [...rows.values()].sort((a, b) => a.pin.localeCompare(b.pin, 'en', { numeric: true }));
  return { devices, users, commands, noId };
}

// --- Saving a reader -------------------------------------------------------

// As saveDevice, plus what follows from the "manage users" switch: turned on,
// the reader is asked for its users; turned off, or pointed at another reader,
// what was waiting is dropped.
export async function saveReader(organizationId: string, body: any, id: string | undefined, by: string) {
  const before = id ? await prisma.attendanceDevice.findFirst({ where: { id, organizationId } }) : null;
  const device = await saveDevice(organizationId, body, id);
  const swapped = !!before && before.serialNumber !== device.serialNumber;
  if (swapped || (before?.syncUsers && !device.syncUsers)) {
    await prisma.deviceCommand.updateMany({ where: { deviceId: device.id, status: { in: ['PENDING', 'SENT'] } }, data: { status: 'CANCELLED', doneAt: new Date() } });
  }
  if (swapped) {
    await prisma.deviceUser.deleteMany({ where: { deviceId: device.id } });
    await prisma.attendanceDevice.update({ where: { id: device.id }, data: { usersReadAt: null, userStamp: '0' } });
  }
  if (device.syncUsers && (swapped || !before?.syncUsers)) await refreshUsers(organizationId, [device.id], by);
  return prisma.attendanceDevice.findUniqueOrThrow({ where: { id: device.id } });
}
