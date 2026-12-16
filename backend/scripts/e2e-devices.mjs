// End-to-end check of attendance readers: starts a throwaway PostgreSQL
// cluster and the API, then talks to it over HTTP the way a reader does.
//
//   npm run test:devices
//
// PG_BIN   PostgreSQL's bin folder (default C:\Program Files\PostgreSQL\18\bin)
// PG_PORT  spare port for the cluster (default 55439; 5432 is refused)
// KEEP=1   leave everything running afterwards, to look at the pages
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
const bin = name => path.join(process.env.PG_BIN || 'C:\\Program Files\\PostgreSQL\\18\\bin', name);
const pgPort = Number(process.env.PG_PORT || 55439), apiPort = Number(process.env.API_PORT || 3939);
if (pgPort === 5432) throw new Error('Use a spare port, never 5432');
const dir = mkdtempSync(path.join(tmpdir(), 'hr-e2e-'));
const env = {
  ...process.env, DATABASE_URL: `postgresql://e2e@127.0.0.1:${pgPort}/e2e`, PORT: String(apiPort), NODE_ENV: 'test',
  JWT_SECRET: 'e2e-only-'.repeat(5), JWT_REFRESH_SECRET: 'e2e-only-refresh-'.repeat(3), CORS_ORIGIN: process.env.CORS_ORIGIN || 'http://localhost:5173', TRUST_PROXY: '1',
};
process.env.DATABASE_URL = env.DATABASE_URL;

let failed = 0, passed = 0;
const check = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? passed++ : failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
};

const call = (method, url, body, headers = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: apiPort, path: url, method, headers: { 'User-Agent': 'iClock Proxy/1.09', ...(body !== undefined ? { 'Content-Length': Buffer.byteLength(body) } : {}), ...headers } }, res => {
    let text = ''; res.on('data', d => { text += d; }); res.on('end', () => resolve({ status: res.statusCode, text, type: res.headers['content-type'], date: res.headers.date }));
  });
  req.on('error', reject);
  req.end(body);
});

let server;
const stop = () => {
  server?.kill();
  try { execFileSync(bin('pg_ctl'), ['-D', dir, '-m', 'immediate', '-w', 'stop'], { stdio: 'ignore' }); } catch { /* not running */ }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
};

try {
  execFileSync(bin('initdb'), ['-D', dir, '-U', 'e2e', '-A', 'trust', '-E', 'UTF8', '--locale=C'], { stdio: 'ignore' });
  execFileSync(bin('pg_ctl'), ['-D', dir, '-w', '-l', path.join(dir, 'log'), '-o', `-p ${pgPort} -c listen_addresses=127.0.0.1`, 'start'], { stdio: 'ignore' });
  execFileSync(bin('createdb'), ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'e2e', 'e2e']);
  const prismaCli = require.resolve('prisma/build/index.js');
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });
  const drift = execFileSync(process.execPath, [prismaCli, 'migrate', 'diff', '--from-url', env.DATABASE_URL, '--to-schema-datamodel', 'prisma/schema.prisma', '--script'], { cwd: root, env }).toString();
  check('the migrations and schema.prisma agree', /empty migration/.test(drift), true);

  server = spawn(process.execPath, ['-r', 'ts-node/register/transpile-only', 'src/server.ts'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; ; i++) {
    try { if ((await call('GET', '/health')).status === 200) break; } catch { /* not up yet */ }
    if (i > 120) throw new Error('The API did not start');
    await new Promise(r => setTimeout(r, 500));
  }

  const { PrismaClient } = require('@prisma/client');
  const db = new PrismaClient();
  const org = await db.organization.create({ data: { name: 'E2E Org' } });
  const other = await db.organization.create({ data: { name: 'Other Org' } });
  const password = 'e2e-Login-1';
  const userOf = (organizationId, email, role) => db.user.create({ data: { organizationId, email, role, password: require('bcryptjs').hashSync(password, 4) } });
  await userOf(org.id, 'hr@e2e.test', 'HR'); await userOf(org.id, 'emp@e2e.test', 'EMPLOYEE'); await userOf(other.id, 'hr@other.test', 'HR');
  const login = async email => `Bearer ${JSON.parse((await call('POST', '/api/auth/login', JSON.stringify({ email, password }), { 'Content-Type': 'application/json' })).text).accessToken}`;
  const hr = await login('hr@e2e.test'), otherHr = await login('hr@other.test'), emp = await login('emp@e2e.test');
  const api = async (method, url, body, token = hr) => {
    const r = await call(method, `/api/attendance${url}`, body ? JSON.stringify(body) : undefined, { Authorization: token, ...(body ? { 'Content-Type': 'application/json' } : {}) });
    return { status: r.status, body: JSON.parse(r.text) };
  };
  const person = (name, data) => db.person.create({ data: { organizationId: org.id, kind: 'CANDIDATE', isEmployee: true, name, ...data } });
  const asha = await person('Asha', { employeeNo: 'EMP001', biometricId: '7' });
  const bala = await person('Bala', { employeeNo: '8' });
  const chitra = await person('Chitra', { employeeNo: 'EMP003' });
  const night = await db.shift.create({ data: { organizationId: org.id, code: 'NGT', name: 'Night', startTime: '22:00', endTime: '06:00', isNight: true } });
  await db.attendanceProfile.create({ data: { organizationId: org.id, personId: bala.id, defaultShiftId: night.id } });
  const swipes = async (who = {}) => (await db.swipe.findMany({ where: { organizationId: org.id, ...who }, orderBy: [{ date: 'asc' }, { time: 'asc' }] })).map(s => `${s.date} ${s.time} ${s.direction} ${s.source}`);

  // Managing
  check('an employee cannot see devices', (await api('GET', '/devices', null, emp)).status, 403);
  check('a bad IP range is refused', (await api('POST', '/devices', { name: 'x', serialNumber: 'CKX1', allowedIps: '1.2.3.4/99' })).status, 400);
  const made = await api('POST', '/devices', { name: 'Main gate', serialNumber: 'ckuh123456', startDate: '2026-09-01' });
  const device = made.body;
  check('HR adds a device', [made.status, device.serialNumber, device.directionMode, device.requireKey], [201, 'CKUH123456', 'AUTO', true]);
  check('the same serial is refused in another organization', (await api('POST', '/devices', { name: 'Mine', serialNumber: 'CKUH123456' }, otherHr)).status, 409);
  check('another organization cannot edit it', (await api('PUT', `/devices/${device.id}`, { name: 'Mine', serialNumber: 'CKUH123456' }, otherHr)).status, 404);

  const base = `/d/${device.pushKey}/iclock`, SN = 'SN=CKUH123456';
  const push = (body, stamp = '1', b = base) => call('POST', `${b}/cdata?${SN}&table=ATTLOG&Stamp=${stamp}`, body, { 'Content-Type': 'application/push;charset=GB2312' });

  // Who gets in
  const line = '7\t2026-10-05 09:02:11\t0\t1\t0\t0\n';
  check('an unknown serial is refused', (await call('POST', `${base}/cdata?SN=NOTOURS99&table=ATTLOG&Stamp=1`, line)).status, 403);
  check('the serial without the secret is refused', (await push(line, '1', '/iclock')).status, 403);
  check('a wrong secret is refused', (await push(line, '1', '/d/aaaaaaaaaaaa/iclock')).status, 403);
  check('no serial is refused', (await call('GET', `${base}/cdata`)).status, 403);
  check('nothing was stored', [await swipes(), await db.heldPunch.count(), await db.attendanceDevice.count()], [[], 0, 1]);
  check('HR can see why', (await api('GET', '/devices')).body.devices[0].lastRefusedReason, 'KEY');

  // First contact
  const hello = await call('GET', `${base}/cdata?${SN}&options=all&pushver=2.4.1&language=69`);
  check('handshake', [hello.status, hello.type.split(';')[0], hello.text.split('\n').slice(0, 3), /TransFlag=1000000000\n/.test(hello.text), /TimeZone=330\n/.test(hello.text), !!hello.date],
    [200, 'text/plain', ['GET OPTION FROM: CKUH123456', 'Stamp=0', 'ATTLOGStamp=0'], true, true, true]);
  check('eSSL .aspx paths work', (await call('GET', `${base}/cdata.aspx?${SN}&options=all`)).text === hello.text, true);
  check('polling for commands', (await call('GET', `${base}/getrequest?${SN}&INFO=Ver 8.0`.replace(' ', '%20'))).text, 'OK');
  check('command results', (await call('POST', `${base}/devicecmd?${SN}`, 'ID=1&Return=0&CMD=INFO')).text, 'OK');

  // Punches: matched by Biometric ID, then employee code
  const batch = '7\t2026-10-05 09:02:11\t0\t1\t0\t0\r\n7\t2026-10-05 18:10:40\t0\t1\t0\t0\r\n08\t2026-10-05 21:58:00\t0\t15\t0\t0\r\n8\t2026-10-06 06:03:00\t0\t15\t0\t0\r\n7\t2026-08-31 09:00:00\t0\t1\r\n';
  const sent = await push(batch, '101');
  check('punches are accepted', [sent.status, sent.text], [200, 'OK']);
  const four = ['2026-10-05 09:02 AUTO DEVICE', '2026-10-05 18:10 AUTO DEVICE', '2026-10-05 21:58 AUTO DEVICE', '2026-10-06 06:03 AUTO DEVICE'];
  check('stored once each; those before the start date left out', await swipes(), four);
  check('stored against the device', await db.swipe.count({ where: { deviceId: device.id } }), 4);
  await push(batch, '101'); await Promise.all([push(batch, '101'), push(batch, '101')]);
  check('sending again changes nothing', await swipes(), four);
  check('the bookmark is handed back', /\nATTLOGStamp=101\n/.test((await call('GET', `${base}/cdata?${SN}&options=all`)).text), true);
  const days = (await api('GET', `/swipes?personId=${bala.id}&month=2026-10`)).body.days;
  check('a night shift counts on the day it began', days.map(d => [d.date, d.summary.workedMinutes, d.summary.complete]), [['2026-10-05', 485, true]]);

  // Templates and photos
  await call('POST', `${base}/cdata?${SN}&table=OPERLOG&Stamp=5`, 'USER PIN=99\tName=Secret\nFP PIN=99\tFID=1\tTMP=AAAABBBB');
  const photo = await call('POST', `${base}/cdata?${SN}&table=ATTPHOTO&Stamp=5`, 'x'.repeat(6 * 1024 * 1024));
  check('a large photo is taken and thrown away', [photo.status, photo.text, (await swipes()).length, await db.heldPunch.count()], [200, 'OK', 4, 0]);
  check('too large a punch upload is refused', (await push('x'.repeat(5 * 1024 * 1024)).catch(() => ({ status: 413 }))).status, 413);

  // Unmatched
  await push('55\t2026-10-07 09:00:00\t0\t1\n55\t2026-10-07 18:00:00\t0\t1\n7\t2099-01-01 09:00:00\t0\t1\n7\t2000-01-01 00:01:00\t0\t1\n', '102');
  await push('55\t2026-10-07 09:00:00\t0\t1\n', '102');
  const held = async () => (await api('GET', '/devices')).body.held.map(h => [h.userId, h.reason, h.count]).sort();
  check('unknown users and wrong clocks wait for HR', await held(), [['55', 'UNKNOWN', 2], ['7', 'CLOCK', 2]]);
  check('another organization sees none of it', (await api('GET', '/devices', null, otherHr)).body, { devices: [], held: [] });
  check('an ID cannot go to someone with a different one', (await api('POST', '/held-punches/assign', { userId: '55', personId: asha.id })).status, 409);
  check('HR says who it is', (await api('POST', '/held-punches/assign', { userId: '55', personId: chitra.id })).body, { saved: 2, waiting: 2 });
  check('the waiting punches become swipes', await swipes({ personId: chitra.id }), ['2026-10-07 09:00 AUTO DEVICE', '2026-10-07 18:00 AUTO DEVICE']);
  check('and the ID is kept', (await db.person.findUnique({ where: { id: chitra.id } })).biometricId, '55');
  check('HR dismisses the rest', (await api('POST', '/held-punches/dismiss', { deviceId: device.id, userId: '7', reason: 'CLOCK' })).body, { removed: 2 });

  // Finalised month
  await db.attendancePeriod.create({ data: { organizationId: org.id, month: '2026-10', status: 'FINALISED' } });
  await push('7\t2026-10-08 09:00:00\t0\t1\n' + batch, '103');
  check('a late punch in a finalised month waits; recorded ones do not', await held(), [['7', 'LOCKED', 1]]);
  check('the month itself is unchanged', await swipes({ date: '2026-10-08' }), []);
  check('trying again while it is closed changes nothing', (await api('POST', '/held-punches/retry', {})).body, { saved: 0, waiting: 1 });
  await api('POST', '/reopen', { month: '2026-10' });
  check('after reopening it goes in', [(await api('POST', '/held-punches/retry', {})).body, await swipes({ date: '2026-10-08' })], [{ saved: 1, waiting: 0 }, ['2026-10-08 09:00 AUTO DEVICE']]);

  // Files
  const dat = '        7\t2026-10-05 09:02:11\t1\t0\t1\t0\r\n        7\t2026-10-09 09:01:00\t1\t0\t1\t0\r\n        7\t2026-10-09 18:01:00\t1\t1\t1\t0\r\n       77\t2026-10-09 09:00:00\t1\t0\t1\t0\r\n';
  check('attlog.dat: known punches skipped, new ones added', (await api('POST', '/swipes/import', { text: dat })).body, { created: 2, duplicates: 1, skipped: [{ line: 4, reason: 'unknown employee "77"' }] });
  check('attlog.dat with the in/out key', (await api('POST', '/swipes/import', { text: '7\t2026-10-10 09:01:00\t1\t0\t1\t0\n7\t2026-10-10 18:01:00\t1\t1\t1\t0\n', useKeys: true })).body.created, 2);
  check('stored with those directions', await swipes({ date: '2026-10-10' }), ['2026-10-10 09:01 IN IMPORT', '2026-10-10 18:01 OUT IMPORT']);
  check('CSV takes the Biometric ID or the code', (await api('POST', '/swipes/import', { text: '7,2026-10-11,09:00,IN\nEMP001,2026-10-11,18:00,OUT' })).body, { created: 2, duplicates: 0, skipped: [] });

  // Settings
  const save = extra => api('PUT', `/devices/${device.id}`, { ...device, ...extra });
  await save({ directionMode: 'KEYS' });
  await push('7\t2026-10-12 09:00:00\t0\t1\n7\t2026-10-12 18:00:00\t1\t1\n7\t2026-10-12 18:30:00\t255\t1\n', '104');
  check('in/out key, when the device is set to use it', (await swipes({ date: '2026-10-12' })).map(s => s.split(' ')[2]), ['IN', 'OUT', 'AUTO']);
  await save({ requireKey: false, allowedIps: '203.0.113.0/24' });
  const from = ip => call('GET', `/iclock/getrequest?${SN}`, undefined, { 'X-Forwarded-For': ip });
  check('without a secret, the address list decides', [(await from('203.0.113.9')).status, (await from('198.51.100.1')).status], [200, 403]);
  await save({ active: false });
  check('a disabled device is refused', [(await push('7\t2026-10-13 09:00:00\t0\t1\n')).status, await swipes({ date: '2026-10-13' })], [403, []]);
  await save({ active: true });
  const renewed = (await api('POST', `/devices/${device.id}/new-key`, {})).body;
  check('a new secret replaces the old', [(await push(line)).status, (await push(line, '105', `/d/${renewed.pushKey}/iclock`)).status], [403, 200]);
  await db.organization.update({ where: { id: org.id }, data: { status: 'SUSPENDED' } });
  check('a suspended organization is refused', (await push(line, '105', `/d/${renewed.pushKey}/iclock`)).status, 403);
  await db.organization.update({ where: { id: org.id }, data: { status: 'ACTIVE' } });
  let last = 0;
  for (let i = 0; i < 400 && last !== 429; i++) last = (await call('GET', `/iclock/getrequest?SN=GUESS${i}`, undefined, { 'X-Forwarded-For': '192.0.2.77' })).status;
  check('guessing is slowed down', last, 429);

  await db.$disconnect();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (process.env.KEEP) {
    console.log(`API http://localhost:${apiPort}  login hr@e2e.test / ${password}  secret ${renewed.pushKey}\nCtrl+C to stop`);
    await new Promise(r => process.once('SIGINT', r));
  }
} catch (err) {
  failed++;
  console.error(err);
} finally {
  stop();
}
process.exit(failed ? 1 : 0);
