import { Response } from 'express';
import { AppError } from '../middleware/errorHandler';
import { assignHeld, dismissHeld, listDevices, listHeld, renewKey, retryHeld, saveDevice } from '../services/attendance/deviceService';

const str = (v: any) => String(v ?? '');

export const deviceController = {
  async list(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const [devices, held] = await Promise.all([listDevices(orgId), listHeld(orgId)]);
    res.json({ devices, held });
  },

  async create(req: any, res: Response) {
    res.status(201).json(await saveDevice(req.user?.organizationId, req.body));
  },

  async update(req: any, res: Response) {
    res.json(await saveDevice(req.user?.organizationId, req.body, str(req.params.deviceId)));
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
};
