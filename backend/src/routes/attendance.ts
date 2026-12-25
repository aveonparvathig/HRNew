import { Router, Request, Response, NextFunction } from 'express';
import { authMiddleware } from '../middleware/auth';
import { requireModule, requireRole } from '../middleware/roles';
import { attendanceController } from '../controllers/attendanceController';
import { deviceController } from '../controllers/deviceController';

const router = Router();

const asyncHandler = (fn: (req: Request, res: Response) => Promise<void> | Promise<any>) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

router.use(authMiddleware);
router.use(requireModule('leave'));

const hrOnly = requireRole('SUPER_ADMIN', 'HR');

router.get('/meta', asyncHandler((req, res) => attendanceController.getMeta(req, res)));
router.get('/roster', asyncHandler((req, res) => attendanceController.getRoster(req, res)));
router.post('/shifts', hrOnly, asyncHandler((req, res) => attendanceController.saveShift(req, res)));
router.delete('/shifts/:shiftId', hrOnly, asyncHandler((req, res) => attendanceController.deleteShift(req, res)));
router.post('/roster/assign', hrOnly, asyncHandler((req, res) => attendanceController.assignShifts(req, res)));
router.post('/roster/clear', hrOnly, asyncHandler((req, res) => attendanceController.clearAssignment(req, res)));
router.post('/profile', hrOnly, asyncHandler((req, res) => attendanceController.setProfile(req, res)));

// Who sees whom is decided in the controller: HR all, a manager their team
router.get('/today', asyncHandler((req, res) => attendanceController.today(req, res)));
router.get('/me', asyncHandler((req, res) => attendanceController.mine(req, res)));
router.post('/punch', asyncHandler((req, res) => attendanceController.punch(req, res)));
router.get('/swipes/:swipeId/proof', asyncHandler((req, res) => attendanceController.proof(req, res)));

router.get('/swipes', asyncHandler((req, res) => attendanceController.getSwipes(req, res)));
router.post('/swipes', hrOnly, asyncHandler((req, res) => attendanceController.addSwipe(req, res)));
router.delete('/swipes/:swipeId', hrOnly, asyncHandler((req, res) => attendanceController.deleteSwipe(req, res)));
router.post('/swipes/import', hrOnly, asyncHandler((req, res) => attendanceController.importSwipes(req, res)));
router.post('/swipes/import-sheet', hrOnly, asyncHandler((req, res) => attendanceController.importSwipeSheet(req, res)));
router.get('/exceptions', hrOnly, asyncHandler((req, res) => attendanceController.exceptions(req, res)));

router.get('/devices', hrOnly, asyncHandler((req, res) => deviceController.list(req, res)));
router.post('/devices', hrOnly, asyncHandler((req, res) => deviceController.create(req, res)));
router.put('/devices/:deviceId', hrOnly, asyncHandler((req, res) => deviceController.update(req, res)));
router.post('/devices/:deviceId/new-key', hrOnly, asyncHandler((req, res) => deviceController.renewKey(req, res)));
router.get('/devices/:deviceId/trace', hrOnly, asyncHandler((req, res) => deviceController.getTrace(req, res)));
router.post('/devices/:deviceId/trace', hrOnly, asyncHandler((req, res) => deviceController.setTrace(req, res)));
router.get('/device-users', hrOnly, asyncHandler((req, res) => deviceController.users(req, res)));
router.post('/device-users/send', hrOnly, asyncHandler((req, res) => deviceController.sendUsers(req, res)));
router.post('/device-users/remove', hrOnly, asyncHandler((req, res) => deviceController.removeUsers(req, res)));
router.post('/device-users/refresh', hrOnly, asyncHandler((req, res) => deviceController.refreshUsers(req, res)));
router.post('/device-users/link', hrOnly, asyncHandler((req, res) => deviceController.linkUser(req, res)));
router.post('/device-commands/retry', hrOnly, asyncHandler((req, res) => deviceController.retryCommands(req, res)));
router.post('/device-commands/cancel', hrOnly, asyncHandler((req, res) => deviceController.cancelCommands(req, res)));
router.post('/held-punches/retry', hrOnly, asyncHandler((req, res) => deviceController.retryHeld(req, res)));
router.post('/held-punches/assign', hrOnly, asyncHandler((req, res) => deviceController.assignHeld(req, res)));
router.post('/held-punches/dismiss', hrOnly, asyncHandler((req, res) => deviceController.dismissHeld(req, res)));

router.get('/muster', hrOnly, asyncHandler((req, res) => attendanceController.getMuster(req, res)));
router.post('/process', hrOnly, asyncHandler((req, res) => attendanceController.process(req, res)));
router.post('/override', hrOnly, asyncHandler((req, res) => attendanceController.override(req, res)));
router.post('/finalise', hrOnly, asyncHandler((req, res) => attendanceController.finalise(req, res)));
router.post('/reopen', hrOnly, asyncHandler((req, res) => attendanceController.reopen(req, res)));

export default router;
