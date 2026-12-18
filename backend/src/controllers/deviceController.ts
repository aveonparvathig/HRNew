import { Response } from 'express';
import { AppError } from '../middleware/errorHandler';
import { assignHeld, dismissHeld, linkUser, listDevices, listHeld, renewKey, retryHeld } from '../services/attendance/deviceService';
import { cancelCommands, getTrace, listUsers, queueRemoval, queueUsers, refreshUsers, retryCommands, saveReader, setTrace } from '../services/attendance/deviceUserService';

const str = (v: any) => String(v ?? '');
const list = (v: any): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean).slice(0, 5000) : []);
const by = (req: any) => str(req.user?.email);

export const deviceController = {
  async list(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const [devices, held] = await Promise.all([listDevices(orgId), listHeld(orgId)]);
    res.json({ devices, held });
  },

  async create(req: any, res: Response) {
    res.status(201).json(await saveReader(req.user?.organizationId, req.body, undefined, by(req)));
  },

  async update(req: any, res: Response) {
    res.json(await saveReader(req.user?.organizationId, req.body, str(req.params.deviceId), by(req)));
  },

  async renewKey(req: any, res: Response) {
    res.json(await renewKey(req.user?.organizationId, str(req.params.deviceId)));
  },

  async retryHeld(req: any, res: Response) {
    res.json(await retryHeld(req.user?.organizationId));
  },

  async assignHeld(req: any, res: Response) {
    const { userId, personId } = req.body;
    if (!userId || !personId) throw new AppError(400, 'Pick an employee');
    res.json(await assignHeld(req.user?.organizationId, str(userId), str(personId)));
  },

  async dismissHeld(req: any, res: Response) {
    const { deviceId, userId, reason } = req.body;
    res.json({ removed: await dismissHeld(req.user?.organizationId, str(deviceId), str(userId), str(reason)) });
  },

  // Users on the readers
  async users(req: any, res: Response) {
    res.json(await listUsers(req.user?.organizationId));
  },

  async sendUsers(req: any, res: Response) {
    res.json(await queueUsers(req.user?.organizationId, list(req.body.personIds), list(req.body.deviceIds), by(req)));
  },

  async removeUsers(req: any, res: Response) {
    res.json(await queueRemoval(req.user?.organizationId, list(req.body.pins), list(req.body.deviceIds), by(req)));
  },

  async refreshUsers(req: any, res: Response) {
    res.json(await refreshUsers(req.user?.organizationId, list(req.body.deviceIds), by(req)));
  },

  async linkUser(req: any, res: Response) {
    const { pin, personId } = req.body;
    if (!pin || !personId) throw new AppError(400, 'Pick an employee');
    res.json(await linkUser(req.user?.organizationId, str(pin), str(personId)));
  },

  async retryCommands(req: any, res: Response) {
    res.json(await retryCommands(req.user?.organizationId, list(req.body.ids), by(req)));
  },

  async cancelCommands(req: any, res: Response) {
    res.json(await cancelCommands(req.user?.organizationId, list(req.body.ids)));
  },

  async getTrace(req: any, res: Response) {
    res.json(await getTrace(req.user?.organizationId, str(req.params.deviceId)));
  },

  async setTrace(req: any, res: Response) {
    await setTrace(req.user?.organizationId, str(req.params.deviceId), Boolean(req.body.on));
    res.json(await getTrace(req.user?.organizationId, str(req.params.deviceId)));
  },
};
