import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({
  payrollRun: { findFirst: vi.fn() },
  payslipEntry: { findMany: vi.fn() },
  leaveType: { findMany: vi.fn() },
  leaveRequest: { findMany: vi.fn() },
  leaveSettings: { upsert: vi.fn(), findUnique: vi.fn() },
  person: { findUnique: vi.fn() },
  holiday: { findMany: vi.fn() },
}));
const recomputeEntry = vi.hoisted(() => vi.fn());
vi.mock('../../config/database', () => ({ prisma: db }));
vi.mock('../payroll/arrears', () => ({ recomputeEntry, addRetroLop: vi.fn(), reverseLop: vi.fn() }));

import { reconcileDraftPeriod } from '../leave/leaveService';

const leave = (startDate: string, endDate: string) => ({ startDate, endDate, halfDayStart: false, halfDayEnd: false });
const entry = (over: any = {}) => ({ id: 'e1', personId: 'p1', lopDays: 0, leaveLopDays: 0, ...over });

describe('unpaid leave on a draft run', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const settings = { weekOffDays: [0], weekOffRules: [] }; // Sundays off
    db.leaveSettings.upsert.mockResolvedValue(settings);
    db.leaveSettings.findUnique.mockResolvedValue(settings);
    db.payrollRun.findFirst.mockResolvedValue({ id: 'run1' });
    db.leaveType.findMany.mockResolvedValue([{ id: 'lop' }]);
    db.person.findUnique.mockResolvedValue({ workLocationId: null });
    db.holiday.findMany.mockResolvedValue([]);
    // Mon 30 Nov to Wed 2 Dec 2026
    db.leaveRequest.findMany.mockResolvedValue([leave('2026-11-30', '2026-12-02')]);
  });

  it('puts leave approved earlier on a new payslip, counting only days of that month', async () => {
    db.payslipEntry.findMany.mockResolvedValue([entry()]);
    await reconcileDraftPeriod('org', '2026-12', ['p1']);
    expect(recomputeEntry).toHaveBeenCalledExactlyOnceWith('org', 'e1', { lopDays: 2, leaveLopDays: 2 });
  });

  it('does not add the same leave twice', async () => {
    db.payslipEntry.findMany.mockResolvedValue([entry({ lopDays: 2, leaveLopDays: 2 })]);
    await reconcileDraftPeriod('org', '2026-12', ['p1']);
    expect(recomputeEntry).not.toHaveBeenCalled();
  });

  it('looks only at the employees it is given', async () => {
    db.payslipEntry.findMany.mockResolvedValue([]);
    await reconcileDraftPeriod('org', '2026-12', ['p1']);
    expect(db.payslipEntry.findMany.mock.calls[0][0].where).toMatchObject({ runId: 'run1', personId: { in: ['p1'] } });
  });
});
