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
  // The day's board: who is in, and where they punched
  const board = (await api('GET', '/today?date=2026-10-05')).body;
  check('the board shows who punched on the reader', board.rows.map(r => [r.name, r.status, r.late, r.firstIn, r.lastOut, r.source, r.deviceName]),
    [['Asha', 'OUT', false, '09:02', '18:10', 'DEVICE', device.name], ['Bala', 'OUT', false, '21:58', '06:03', 'DEVICE', device.name], ['Chitra', 'ABSENT', false, null, null, '', '']]);
  check('and counts them by source', [board.scope, board.totals.present, board.totals.absent, board.totals.bySource], ['ALL', 2, 1, { DEVICE: 2, MOBILE: 0, OTHER: 0 }]);
  check('an employee with no team cannot open the board', (await api('GET', '/today', null, emp)).status, 403);
  check('nor read someone else\'s swipes', (await api('GET', `/swipes?personId=${bala.id}&month=2026-10`, null, emp)).status, 403);
  await db.user.create({ data: { organizationId: org.id, email: 'lead@e2e.test', role: 'EMPLOYEE', personId: asha.id, password: require('bcryptjs').hashSync(password, 4) } });
  await db.person.update({ where: { id: bala.id }, data: { managerId: asha.id } });
  const lead = await login('lead@e2e.test');
  const team = (await api('GET', '/today?date=2026-10-05', null, lead)).body;
  check('a manager sees only their team', [team.scope, team.rows.map(r => r.name)], ['TEAM', ['Bala']]);
  check('their team\'s swipes and their own, not others\'', await Promise.all([bala, asha, chitra].map(async x => (await api('GET', `/swipes?personId=${x.id}&month=2026-10`, null, lead)).status)), [200, 200, 403]);
  check('and their own day', (await api('GET', '/me', null, lead)).body.today?.name, 'Asha');
  await db.person.update({ where: { id: bala.id }, data: { managerId: null } });

  // Punching from a phone: only near the work location, with a photo
  const selfie = `data:image/jpeg;base64,${Buffer.alloc(3000, 7).toString('base64')}`;
  const here = { latitude: 11.0168, longitude: 76.9558, accuracy: 12 };
  const punch = (body, token = lead) => api('POST', '/punch', { direction: 'IN', photo: selfie, ...here, ...body }, token);
  check('no phone punches until HR places the work location', [(await punch({})).status, (await api('GET', '/me', null, lead)).body.place], [403, null]);
  const office = await db.workLocation.create({ data: { organizationId: org.id, name: 'Coimbatore office', state: 'Tamil Nadu', latitude: 11.0168, longitude: 76.9558, punchRadiusMeters: 150 } });
  await db.person.update({ where: { id: asha.id }, data: { workLocationId: office.id } });
  check('the employee is told where they may punch', (await api('GET', '/me', null, lead)).body.place, { name: 'Coimbatore office', latitude: 11.0168, longitude: 76.9558, radiusMeters: 150 });
  const far = await punch({ latitude: 11.0268 });
  check('too far away is refused, with the distance', [far.status, far.body.error ?? far.body.message], [400, 'You are 1112 m from Coimbatore office. Punches are taken within 150 m.']);
  check('a vague location is refused', (await punch({ accuracy: 900 })).status, 400);
  check('no location is refused', (await punch({ latitude: null, longitude: null })).status, 400);
  check('no photo is refused', (await punch({ photo: '' })).status, 400);
  check('a file that is not an image is refused', (await punch({ photo: selfie.replace('image/jpeg', 'text/html') })).status, 400);
  check('a login with no employee record cannot punch', (await punch({}, emp)).status, 403);
  check('nothing was stored for any of those', [await db.swipe.count({ where: { source: 'MOBILE' } }), await db.punchProof.count()], [0, 0]);
  const made1 = await punch({ latitude: 11.0175 });
  check('near enough, it is taken', [made1.status, made1.body.direction, made1.body.distanceMeters, made1.body.locationName], [201, 'IN', 78, 'Coimbatore office']);
  const kept = await db.swipe.findUnique({ where: { id: made1.body.id }, include: { proof: true } });
  check('stored as a phone punch at the server\'s time, with where and the photo', [kept.source, kept.personId === asha.id, /^\d\d:\d\d$/.test(kept.time), kept.proof.distanceMeters, kept.proof.accuracyMeters, kept.proof.fileData === selfie], ['MOBILE', true, true, 78, 12, true]);
  const mine = (await api('GET', '/me', null, lead)).body.today;
  check('their day shows it', [mine.status, mine.source, mine.proofOf === kept.id], ['IN', 'MOBILE', true]);
  const proofUrl = `/swipes/${kept.id}/proof`;
  const shown = (await api('GET', proofUrl)).body;
  check('HR can see where and the photo', [shown.name, shown.proof.distanceMeters, shown.proof.locationName, shown.proof.photo === selfie], ['Asha', 78, 'Coimbatore office', true]);
  check('so can the employee; not another employee or organization', [(await api('GET', proofUrl, null, lead)).status, (await api('GET', proofUrl, null, emp)).status, (await api('GET', proofUrl, null, otherHr)).status], [200, 403, 404]);
  check('a reader punch has none', (await api('GET', `/swipes/${(await db.swipe.findFirst({ where: { source: 'DEVICE' } })).id}/proof`)).status, 404);
  check('removing the swipe removes its photo', [(await api('DELETE', `/swipes/${kept.id}`)).status, await db.punchProof.count()], [200, 0]);
  await db.person.update({ where: { id: asha.id }, data: { workLocationId: null } });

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

  // An Excel log
  const XLSX = require('xlsx');
  const workbook = (rows, bookType = 'xlsx') => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Log');
    return XLSX.write(wb, { type: 'base64', bookType });
  };
  const sheetRows = [['Punch log'], ['User ID', 'Date/Time', 'State'],
    ['7', '05/10/2026 09:02:30', 'C/Out'], ['7', '15/10/2026 09:00:00', 'C/In'], ['7', '15/10/2026 09:00:20', 'C/In'], ['7', '15/10/2026 06:05 PM', 'C/Out'],
    ['77', '15/10/2026 09:00:00', 'C/In'], ['77', '15/10/2026 18:00:00', 'C/Out'], ['7', 'soon', 'C/In'], ['7', '01/09/2026 09:00', 'C/In']];
  const sheet = (body, token) => api('POST', '/swipes/import-sheet', body, token);
  await db.attendancePeriod.create({ data: { organizationId: org.id, month: '2026-09', status: 'FINALISED' } });
  const before = await swipes();
  const wanted = {
    columns: { id: 'User ID', when: ['Date/Time'], direction: 'State' }, firstDate: '2026-09-01', lastDate: '2026-10-15', created: 2, duplicates: 2,
    unmatched: [{ id: '77', reason: 'UNKNOWN', count: 2 }],
    skipped: [{ reason: 'the date or time could not be read', count: 1, rows: [9] }, { reason: 'attendance for 2026-09 is finalised', count: 1, rows: [10] }],
  };
  const checked = await sheet({ file: workbook(sheetRows), useKeys: true });
  check('Excel: checking says what would happen', checked.body, { saved: false, ...wanted });
  check('and saves nothing', await swipes(), before);
  check('an old .xls reads the same', (await sheet({ file: workbook(sheetRows, 'biff8'), useKeys: true })).body, checked.body);
  check('Excel: importing saves it', (await sheet({ file: workbook(sheetRows), useKeys: true, commit: true })).body, { saved: true, ...wanted });
  check('with the keys pressed', await swipes({ date: '2026-10-15' }), ['2026-10-15 09:00 IN IMPORT', '2026-10-15 18:05 OUT IMPORT']);
  check('a punch the reader sent is not doubled by a different direction', (await swipes({ date: '2026-10-05', time: '09:02' })).length, 1);
  const again = (await sheet({ file: workbook(sheetRows), commit: true })).body;
  check('importing again adds nothing', [again.created, again.duplicates], [0, 4]);
  check('an employee cannot import one', (await sheet({ file: workbook(sheetRows) }, emp)).status, 403);
  check('another organization matches none of it', (await sheet({ file: workbook(sheetRows) }, otherHr)).body.created, 0);
  check('a file with no headings is refused', (await sheet({ file: Buffer.from('hello there').toString('base64') })).status, 400);
  await db.attendancePeriod.deleteMany({ where: { organizationId: org.id, month: '2026-09' } });

  // Processing the month: late finishes, joiners, and days still to come
  const joiner = await person('Joiner', { employeeNo: 'EMP090', joinDate: '2026-11-12' });
  for (const [date, time] of [['2026-11-12', '08:44'], ['2026-11-13', '00:34'], ['2026-11-13', '08:13'], ['2026-11-13', '18:46']]) await api('POST', '/swipes', { personId: joiner.id, date, time, direction: 'AUTO' });
  check('a finish after midnight counts on the day it began', (await api('GET', `/swipes?personId=${joiner.id}&month=2026-11`)).body.days.map(d => [d.date, d.summary.workedMinutes, d.summary.complete]), [['2026-11-12', 950, true], ['2026-11-13', 633, true]]);
  const run = await db.payrollRun.create({ data: { organizationId: org.id, period: '2026-11', status: 'DRAFT' } });
  const slip = await db.payslipEntry.create({ data: { organizationId: org.id, runId: run.id, personId: joiner.id, monthlyPackage: 30000, totalWorkingDays: 30 } });
  await api('POST', '/process', { month: '2026-11' });
  const joined = (await api('GET', '/muster?month=2026-11')).body.rows.find(r => r.personId === joiner.id);
  check('days before joining are blank but counted as LOP', [Object.keys(joined.cells).sort()[0], joined.totals.attendanceLop], ['2026-11-12', 11 + joined.totals.absent]);
  check('finalising sends the same LOP to the payslip', [(await api('POST', '/finalise', { month: '2026-11' })).body.payrollEntriesUpdated, (await db.payslipEntry.findUnique({ where: { id: slip.id } })).lopDays], [1, joined.totals.attendanceLop]);
  await api('POST', '/reopen', { month: '2026-11' });
  const ahead = `${new Date().getUTCFullYear() + 1}-02`;
  await api('POST', '/process', { month: ahead });
  const coming = (await api('GET', `/muster?month=${ahead}`)).body.rows.flatMap(r => Object.values(r.cells).map(c => c.status));
  check('nobody is absent on a day still to come', [coming.includes('ABSENT'), coming.includes('WEEKOFF')], [false, true]);
  await db.payrollRun.delete({ where: { id: run.id } });
  await db.person.delete({ where: { id: joiner.id } });

  // Users on the reader
  const put = extra => api('PUT', `/devices/${device.id}`, { ...device, ...extra });
  const usersPage = async (token = hr) => (await api('GET', '/device-users', null, token)).body;
  const row = async pin => (await usersPage()).users.find(u => u.pin === pin);
  const poll = () => call('GET', `${base}/getrequest?${SN}`);
  const upload = (body, table = 'OPERLOG') => call('POST', `${base}/cdata?${SN}&table=${table}&Stamp=9`, body);
  const answer = body => call('POST', `${base}/devicecmd?${SN}`, body);
  const pick = { deviceIds: [device.id] };
  const divya = await person('Divya', { employeeNo: 'EMP004' });
  const eshan = await person('Eshan', { employeeNo: 'EMP005', biometricId: '12' });
  check('user records are ignored until HR switches it on', [await db.deviceUser.count(), (await poll()).text], [0, 'OK']);
  check('and nothing can be sent', (await api('POST', '/device-users/send', { personIds: [asha.id], ...pick })).body.skipped[0].reason, 'managing users is switched off for this reader');
  check('an employee cannot see reader users', (await api('GET', '/device-users', null, emp)).status, 403);
  await put({ syncUsers: true });
  check('switched on, the reader is asked for user records too', /\nTransFlag=1101100000\n/.test((await call('GET', `${base}/cdata?${SN}&options=all`)).text), true);
  check('and for its whole list', (await poll()).text, 'C:1:DATA QUERY USERINFO\n');
  check('a command is handed out once', (await poll()).text, 'OK');
  check('nothing is sent to a reader whose users are not read yet', (await api('POST', '/device-users/send', { personIds: [asha.id], ...pick })).body.skipped[0].reason, 'its users have not been read yet');
  const list = 'USER PIN=1\tName=Boss\tPri=14\tPasswd=9911\tCard=\nUSER PIN=7\tName=Asha\tPri=0\tPasswd=\tCard=\nUSER PIN=0008\tName=Bala Old\tPri=0\nUSER PIN=55\tName=Chitra K\tPri=0\tPasswd=12\nUSER PIN=300\tName=Stranger\tPri=0\nFP PIN=7\tFID=0\tSize=4\tValid=1\tTMP=AAAABBBB\n';
  check('the reader lists its users', [(await upload(list)).text, (await answer('ID=1&Return=0&CMD=DATA')).text, await db.deviceUser.count()], ['OK', 'OK', 5]);
  const seen = await usersPage();
  check('each is matched to an employee the way punches are', seen.users.map(u => [u.pin, u.person?.name ?? null, u.on.length, u.on.some(o => o.nameDiffers), u.on.some(o => o.admin)]),
    [['1', null, 1, false, true], ['7', 'Asha', 1, false, false], ['0008', 'Bala', 1, true, false], ['12', 'Eshan', 0, false, false], ['55', 'Chitra', 1, true, false], ['300', null, 1, false, false], ['EMP004', 'Divya', 0, false, false]]);
  check('the list is marked as read', [!!seen.devices[0].usersReadAt, seen.commands.length], [true, 0]);
  check('another organization sees none of it', await usersPage(otherHr), { devices: [], users: [], commands: [], noId: 0 });
  check('nor can it send to this reader', (await api('POST', '/device-users/send', { personIds: [asha.id], ...pick }, otherHr)).status, 400);

  const sent1 = (await api('POST', '/device-users/send', { personIds: [asha.id, bala.id, chitra.id, divya.id, eshan.id], ...pick })).body;
  check('HR sends employees: new and renamed go, the rest are explained', [sent1.queued, sent1.same, sent1.skipped.map(k => [k.who, k.reason])],
    [2, 1, [['Chitra', 'has a password on the reader; rename them there'], ['Divya', 'ID EMP004 is not digits only (9 at most); give them a Biometric ID']]]);
  check('the reader collects them, with the ID as it has it', (await poll()).text, 'C:2:DATA UPDATE USERINFO PIN=0008\tName=Bala\tPri=0\nC:3:DATA UPDATE USERINFO PIN=12\tName=Eshan\tPri=0\n');
  check('our record waits for the reader to confirm', [(await row('0008')).on[0].name, (await usersPage()).commands.map(c => c.status)], ['Bala Old', ['SENT', 'SENT']]);
  await answer('ID=2&Return=0&CMD=DATA\nID=3&Return=-1&CMD=DATA\n');
  check('done ones are recorded, failed ones are shown', [(await row('0008')).on[0].name, (await row('12')).on.length, (await usersPage()).commands.map(c => [c.kind, c.pin, c.status, c.returnCode, c.createdBy])],
    ['Bala', 0, [['USER', '12', 'FAILED', -1, 'hr@e2e.test']]]);
  const failedCmd = (await usersPage()).commands[0];
  check('another organization cannot retry it', (await api('POST', '/device-commands/retry', { ids: [failedCmd.id] }, otherHr)).body, { queued: 0 });
  await api('POST', '/device-commands/retry', { ids: [failedCmd.id] });
  check('HR tries again', (await poll()).text, 'C:4:DATA UPDATE USERINFO PIN=12\tName=Eshan\tPri=0\n');
  await answer('ID=4&Return=0&CMD=DATA');
  check('and it lands', [(await row('12')).on.map(o => o.name), (await usersPage()).commands], [['Eshan'], []]);
  check('an answer for a command never sent changes nothing', [(await answer('ID=999&Return=0&CMD=DATA\nID=4&Return=0&CMD=DATA')).text, await db.deviceUser.count()], ['OK', 6]);

  await db.person.update({ where: { id: chitra.id }, data: { employmentStatus: 'RESIGNED' } });
  check('someone who left is shown as such', (await row('55')).person, { id: chitra.id, name: 'Chitra', employeeNo: 'EMP003', left: true });
  check('and cannot be sent', (await api('POST', '/device-users/send', { personIds: [chitra.id], ...pick })).body, { queued: 0, same: 0, skipped: [{ who: 'Chitra', device: 'Main gate', reason: 'has left the company' }] });
  const gone = (await api('POST', '/device-users/remove', { pins: ['1', '55', '300', '7'], ...pick })).body;
  check('HR removes users; the reader administrator is refused', gone, { queued: 3, skipped: [{ who: 'Boss', device: 'Main gate', reason: 'is an administrator on the reader; remove them there' }] });
  const forAsha = (await usersPage()).commands.find(c => c.pin === '7');
  check('one can be cancelled before the reader collects it', (await api('POST', '/device-commands/cancel', { ids: [forAsha.id] })).body, { cancelled: 1 });
  check('the reader gets the rest', (await poll()).text, 'C:6:DATA DELETE USERINFO PIN=55\nC:7:DATA DELETE USERINFO PIN=300\n');
  await answer('ID=6&Return=0&CMD=DATA\nID=7&Return=0&CMD=DATA');
  check('they are gone from it; punches already recorded stay', [(await usersPage()).users.map(u => u.pin), (await swipes({ personId: chitra.id })).length], [['1', '7', '0008', '12', 'EMP004'], 2]);

  // A reader that is off, or never answers
  await api('POST', '/device-users/refresh', pick);
  check('asking twice queues one', (await api('POST', '/device-users/refresh', pick)).body, { queued: 0 });
  const queryLine = 'C:8:DATA QUERY USERINFO\n';
  const ago = minutes => new Date(Date.now() - minutes * 60000);
  check('it waits for the reader', [(await poll()).text, (await poll()).text], [queryLine, 'OK']);
  await db.deviceCommand.updateMany({ where: { deviceId: device.id, status: 'SENT' }, data: { sentAt: ago(6) } });
  check('with no answer it is handed out again', [(await poll()).text, (await db.deviceCommand.findFirst({ where: { deviceId: device.id, seq: 8 } })).attempts], [queryLine, 2]);
  await db.deviceCommand.updateMany({ where: { deviceId: device.id, status: 'SENT' }, data: { sentAt: ago(6), attempts: 5 } });
  check('and after five tries it is given up', [(await poll()).text, (await usersPage()).commands.map(c => [c.kind, c.status, c.returnCode])], ['OK', [['QUERY', 'FAILED', null]]]);
  await api('POST', '/device-commands/cancel', { ids: (await usersPage()).commands.map(c => c.id) });
  await api('POST', '/device-users/refresh', pick);
  await poll();
  await upload('USER PIN=1\tName=Boss\tPri=14\tPasswd=9911\nUSER PIN=7\tName=Asha\tPri=0\nUSER PIN=300\tName=Stranger\tPri=0\n');
  await answer('ID=9&Return=0&CMD=DATA');
  check('a fresh list drops users deleted at the reader', (await usersPage()).users.filter(u => u.on.length).map(u => u.pin), ['1', '7', '300']);
  await api('POST', '/device-users/refresh', pick);
  await poll();
  await answer('ID=10&Return=0&CMD=DATA');
  check('a list with nobody in it is not believed', await db.deviceUser.count(), 3);

  check('HR says who an unknown ID is', [(await api('POST', '/device-users/link', { pin: '300', personId: divya.id })).status, (await db.person.findUnique({ where: { id: divya.id } })).biometricId, (await row('300')).person.name], [200, '300', 'Divya']);
  check('but not when they already have another ID', (await api('POST', '/device-users/link', { pin: '1', personId: asha.id })).status, 409);

  // Recording what a reader says
  const template = 'TEMPLATE'.repeat(120);
  check('another organization cannot record', (await api('POST', `/devices/${device.id}/trace`, { on: true }, otherHr)).status, 404);
  check('nothing is kept unless HR records', (await api('GET', `/devices/${device.id}/trace`)).body, { recordingUntil: null, lines: [] });
  await api('POST', `/devices/${device.id}/trace`, { on: true });
  await upload(`USER PIN=7\tName=Asha\tPri=0\tPasswd=4321\nFP PIN=7\tFID=1\tSize=960\tValid=1\tTMP=${template}\n`);
  await upload(`BIODATA Pin=7\tNo=0\tType=9\tTmp=${template}\n`, 'BIODATA');
  await call('GET', `${base}/getrequest?${SN}&INFO=Ver%208.0.4,5,12,340,10.0.0.9,10,7,12,1`);
  const traced = (await api('GET', `/devices/${device.id}/trace`)).body;
  const tracedText = JSON.stringify(traced);
  check('what it says is kept for HR to read', [!!traced.recordingUntil, traced.lines.map(l => l.text.split('\t')[0].split('?')[0])],
    [true, ['POST /cdata', 'USER PIN=7', 'FP PIN=7', 'POST /cdata', 'BIODATA Pin=7', 'GET /getrequest']]);
  check('without passwords, fingerprints, the serial number or the secret', [tracedText.includes('4321'), tracedText.includes('TEMPLATETEMPLATE'), tracedText.includes('CKUH123456'), tracedText.includes(device.pushKey), tracedText.includes('Passwd=***')], [false, false, false, false, true]);
  await api('POST', `/devices/${device.id}/trace`, { on: false });
  await upload('USER PIN=7\tName=Asha\tPri=0\n');
  check('stopping stops it', (await api('GET', `/devices/${device.id}/trace`)).body.lines.length, traced.lines.length);
  const stored = JSON.stringify([await db.deviceUser.findMany(), await db.deviceCommand.findMany(), (await usersPage())]);
  check('no password or fingerprint is stored or shown anywhere', [stored.includes('9911'), stored.includes('4321'), stored.includes('AAAABBBB'), stored.includes('TEMPLATE')], [false, false, false, false]);

  await api('POST', '/device-users/remove', { pins: ['300'], ...pick });
  await put({ syncUsers: false });
  check('switched off, what was waiting is dropped and uploads are ignored again', [(await poll()).text, (await upload('USER PIN=77\tName=Late\n')).text, await db.deviceUser.count({ where: { pin: '77' } }), (await usersPage()).commands.length], ['OK', 'OK', 0, 0]);
  check('punches still arrive', [(await push('7\t2026-10-14 09:00:00\t0\t1\n', '106')).text, await swipes({ date: '2026-10-14' })], ['OK', ['2026-10-14 09:00 AUTO DEVICE']]);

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
