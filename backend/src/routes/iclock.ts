import express, { Router, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import type { AttendanceDevice } from '@prisma/client';
import { rateLimit } from '../middleware/rateLimit';
import { admitDevice, recordAttlog } from '../services/attendance/deviceService';
import { handshakeReply } from '../services/attendance/punchFormat';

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

router.get(at('/cdata'), (req: DeviceRequest, res) => { say(res, 200, handshakeReply(req.device!)); });

router.post(at('/cdata'), (req, res, next) => {
  // Punches are table=ATTLOG; the oldest firmware sends only a Stamp. All else
  // (users, fingerprint and face templates, photos, logs) is thrown away unread.
  const table = one(req.query.table).toUpperCase();
  if (table === 'ATTLOG' || (!table && req.query.Stamp !== undefined)) return next();
  discard(req, res);
}, express.raw({ type: () => true, limit: MAX_PUNCH_BODY }), (req: DeviceRequest, res, next) => {
  const body = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  recordAttlog(req.device!, body, one(req.query.Stamp))
    .then(r => {
      if (r.badLines) console.warn(`Device ${req.device!.serialNumber}: ${r.badLines} line(s) were not punches and were left out`);
      say(res, 200, 'OK');
    })
    .catch(next);
});

// We never send commands, so there is never anything to fetch or report.
router.get(at('/getrequest'), (_req, res) => { say(res, 200, 'OK'); });
router.get(at('/ping'), (_req, res) => { say(res, 200, 'OK'); });
router.get(at('/devicecmd'), (_req, res) => { say(res, 200, 'OK'); });
router.post(at('/devicecmd'), discard);

router.use((_req: Request, res: Response) => { say(res, 404, 'Not found\n'); });

// Own handler: plain text, and the key in the URL stays out of the logs.
router.use((error: any, req: DeviceRequest, res: Response, _next: NextFunction) => {
  if (res.headersSent) return res.destroy();
  if (error?.status >= 400 && error.status < 500) return say(res, error.status, 'Refused\n');
  console.error(`Error ${randomUUID().slice(0, 8)} from device ${req.device?.serialNumber ?? '(unknown)'}:`, error);
  say(res, 500, 'Error\n');
});

export default router;
