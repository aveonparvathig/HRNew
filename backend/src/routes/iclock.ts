import express, { Router, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import type { AttendanceDevice } from '@prisma/client';
import { rateLimit } from '../middleware/rateLimit';
import { admitDevice, recordAttlog } from '../services/attendance/deviceService';
import { commandResults, nextCommands, recordUsers, trace, tracing } from '../services/attendance/deviceUserService';
import { handshakeReply } from '../services/attendance/punchFormat';
import { commandReply } from '../services/attendance/userFormat';

// What eSSL / ZKTeco readers call in ADMS ("Cloud Server") mode. Readers can't
// log in, so there is no JWT here: see admitDevice. Replies are plain text, and
// any status but 200 makes the reader keep its punches and send them again.
// Mounted twice: /iclock, and /d/<key>/iclock for readers that accept a path in
// their server address.
const router = Router({ mergeParams: true });

const MAX_PUNCH_BODY = '4mb'; // some 70,000 punches in one upload

const say = (res: Response, status: number, text: string) => res.status(status).type('text/plain').send(text);
const one = (v: unknown) => String((Array.isArray(v) ? v[0] : v) ?? '');
// eSSL firmware adds .aspx to every path.
const at = (path: string) => [path, `${path}.aspx`];

interface DeviceRequest extends Request { device?: AttendanceDevice }

// A reader polls every 30 seconds and sends each punch as it happens; one
// office address may have several readers behind it.
router.use(rateLimit({ windowMs: 60_000, max: 300 }));

// Checked before any body is read.
router.use((req: DeviceRequest, res: Response, next: NextFunction) => {
  admitDevice(one(req.query.SN), one(req.params.key), req.ip || '')
    .then(device => {
      if (!device) return say(res, 403, 'Refused\n');
      req.device = device;
      next();
    })
    .catch(next);
});

// Read a body to its end without keeping any of it.
const discard = (req: Request, res: Response) => {
  req.on('end', () => say(res, 200, 'OK'));
  req.on('error', () => res.destroy());
  req.resume();
};

// What the reader asked, without its serial number: kept only while HR is
// recording, to check a model's own wording.
const asked = (req: Request) => {
  const q = new URLSearchParams(req.originalUrl.split('?')[1] ?? '');
  q.delete('SN');
  const text = [...q].map(([k, v]) => `${k}=${v}`).join('&');
  return `${req.method} ${req.path}${text ? `?${text}` : ''}`;
};

router.get(at('/cdata'), (req: DeviceRequest, res, next) => {
  const reply = handshakeReply(req.device!);
  trace(req.device!, 'IN', asked(req)).then(() => trace(req.device!, 'OUT', reply)).then(() => say(res, 200, reply)).catch(next);
});

// User records come under these names; photos under others.
const USER_TABLES = new Set(['OPERLOG', 'USERINFO', 'USER', 'TABLEDATA']);
const PHOTO_TABLES = new Set(['ATTPHOTO', 'USERPIC', 'BIOPHOTO', 'FPIMAG']);
interface UploadRequest extends DeviceRequest { upload?: 'PUNCHES' | 'USERS' | 'TRACE' }

router.post(at('/cdata'), (req: UploadRequest, res, next) => {
  // Punches are table=ATTLOG; the oldest firmware sends only a Stamp. User
  // records are read when the reader's users are managed from here. All else
  // (fingerprint and face templates, photos, logs) is thrown away unread,
  // unless HR is recording: then its first lines are kept, long values cut out.
  const device = req.device!, table = one(req.query.table).toUpperCase();
  if (table === 'ATTLOG' || (!table && req.query.Stamp !== undefined)) req.upload = 'PUNCHES';
  else if (USER_TABLES.has(table) && (device.syncUsers || tracing(device))) req.upload = 'USERS';
  else if (tracing(device) && !PHOTO_TABLES.has(table)) req.upload = 'TRACE';
  else return discard(req, res);
  next();
}, express.raw({ type: () => true, limit: MAX_PUNCH_BODY }), (req: UploadRequest, res, next) => {
  const device = req.device!;
  const body = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  const work = async () => {
    if (req.upload === 'PUNCHES') {
      const r = await recordAttlog(device, body, one(req.query.Stamp));
      if (r.badLines) console.warn(`Device ${device.serialNumber}: ${r.badLines} line(s) were not punches and were left out`);
      return;
    }
    await trace(device, 'IN', `${asked(req)}\n${body}`);
    if (req.upload === 'USERS' && device.syncUsers) await recordUsers(device, body, one(req.query.Stamp));
  };
  work().then(() => say(res, 200, 'OK')).catch(next);
});

// The reader asks what we want of it.
router.get(at('/getrequest'), (req: DeviceRequest, res, next) => {
  const device = req.device!;
  (async () => {
    // Its description of itself (firmware, counts) comes with some polls.
    if (req.query.INFO !== undefined) await trace(device, 'IN', asked(req));
    const commands = await nextCommands(device);
    if (!commands.length) return 'OK';
    const reply = commandReply(commands);
    await trace(device, 'OUT', reply);
    return reply;
  })().then(reply => say(res, 200, reply)).catch(next);
});
router.get(at('/ping'), (_req, res) => { say(res, 200, 'OK'); });
router.get(at('/devicecmd'), (_req, res) => { say(res, 200, 'OK'); });
// And tells us what became of each command.
router.post(at('/devicecmd'), express.raw({ type: () => true, limit: '256kb' }), (req: DeviceRequest, res, next) => {
  const device = req.device!;
  const body = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  trace(device, 'IN', `${asked(req)}\n${body}`).then(() => commandResults(device, body)).then(() => say(res, 200, 'OK')).catch(next);
});

router.use((_req: Request, res: Response) => { say(res, 404, 'Not found\n'); });

// Own handler: plain text, and the key in the URL stays out of the logs.
router.use((error: any, req: DeviceRequest, res: Response, _next: NextFunction) => {
  if (res.headersSent) return res.destroy();
  if (error?.status >= 400 && error.status < 500) return say(res, error.status, 'Refused\n');
  console.error(`Error ${randomUUID().slice(0, 8)} from device ${req.device?.serialNumber ?? '(unknown)'}:`, error);
  say(res, 500, 'Error\n');
});

export default router;
