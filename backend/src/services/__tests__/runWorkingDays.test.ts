import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({
  payrollRun: { findFirst: vi.fn() },
  payslipEntry: { update: vi.fn((args: any) => args) },
  $transaction: vi.fn(async (ops: any[]) => ops),
}));
const settings = vi.hoisted(() => ({
  basicPercentOfPackage: 50, daPercentOfBasic: 45, hraPercentOfBasic: 25, transportPercentOfBasic: 20, foodPercentOfBasic: 10,
  esiEmployeePercent: 0.75, esiEmployerPercent: 3.25, pfEmployeePercent: 12, pfEmployerPercent: 12, pfWageCap: 25000,
  pfWageFactor: 60, pfEmployerMatchesEmployee: true, pfRoundToRupee: true,
}));
const logPayrollAudit = vi.hoisted(() => vi.fn());
vi.mock('../../config/database', () => ({ prisma: db }));
vi.mock('../positions', () => ({ stampRun: vi.fn(), stampEntry: vi.fn() }));
vi.mock('../payroll/structures', () => ({ saveRecurringLines: vi.fn() }));
vi.mock('../payroll/taxContext', () => ({ saveTaxWorkings: vi.fn() }));
vi.mock('../payroll/audit', async orig => ({ ...(await orig<any>()), logPayrollAudit }));
vi.mock('../payroll/entryCompute', async orig => ({
  ...(await orig<any>()),
  loadStatutoryContext: vi.fn(async (_org: string, period: string) => ({
    period, settings, ptPolicies: [], lwfPolicies: [], priorByPerson: new Map(), loanDue: new Map(), tax: null,
  })),
}));

import { payrollController } from '../../controllers/payrollController';

const entry = (id: string, monthlyPackage: number, lopDays: number, totalWorkingDays = 12) => ({
  id, personId: id, monthlyPackage, lopDays, totalWorkingDays, lines: [], person: { name: id, workLocation: null },
});
const run = (entries: any[], over: any = {}) => ({ id: 'run1', period: '2026-11', status: 'DRAFT', inputsLockedAt: null, entries, ...over });
const set = async (totalWorkingDays: any) => {
  const res: any = { json: vi.fn() };
  await payrollController.setWorkingDays({ params: { runId: 'run1' }, user: { organizationId: 'org' }, body: { totalWorkingDays } }, res);
  return res.json.mock.calls[0][0].message;
};

describe('working days for a whole run', () => {
  beforeEach(() => vi.clearAllMocks());

  it('recalculates everyone not already on the figure, and records it', async () => {
    db.payrollRun.findFirst.mockResolvedValue(run([entry('a', 33000, 6.5), entry('b', 15000, 18), entry('c', 30000, 0, 30)]));
    expect(await set(30)).toBe('Working days set to 30. 2 payslips recalculated.');
    const saved = db.payslipEntry.update.mock.calls.map(([u]) => [u.where.id, u.data.totalWorkingDays, u.data.payDays, u.data.netPayable]);
    expect(saved).toEqual([['a', 30, 23.5, 25850], ['b', 30, 12, 6000]]);
    expect(logPayrollAudit.mock.calls[0][1]).toHaveLength(2);
    expect(logPayrollAudit.mock.calls[0][1][0]).toMatchObject({ field: 'totalWorkingDays', oldValue: '12', newValue: '30' });
  });

  it('changes nothing when someone has more LOP than the new figure', async () => {
    db.payrollRun.findFirst.mockResolvedValue(run([entry('a', 33000, 0, 30), entry('b', 15000, 28, 30)]));
    await expect(set(26)).rejects.toThrow(/b \(28\).*Nothing was changed/);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('accepts only whole days the month has', async () => {
    db.payrollRun.findFirst.mockResolvedValue(run([entry('a', 33000, 0)]));
    for (const bad of [0, 31, 29.5, '', 'x', undefined]) await expect(set(bad)).rejects.toThrow(/1 to 30/);
  });

  it('refuses a locked or finalized run', async () => {
    db.payrollRun.findFirst.mockResolvedValue(run([entry('a', 33000, 0)], { inputsLockedAt: new Date() }));
    await expect(set(30)).rejects.toThrow(/locked/);
    db.payrollRun.findFirst.mockResolvedValue(run([entry('a', 33000, 0)], { status: 'FINALIZED' }));
    await expect(set(30)).rejects.toThrow(/finalized/);
  });
});
