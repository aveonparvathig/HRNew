import { Response } from 'express';
import { prisma } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { loadActor } from '../middleware/roles';
import { orgBrand } from '../services/orgBrand';
import { amountInWords } from '../services/payrollCalc';
import { approvalChainOf } from '../services/orgChart';
import { afterDecision, approvalSteps, canApprove } from '../services/expenseApproval';
import { actorName } from '../services/payroll/audit';
import {
  EXPENSE_CATEGORIES, ExpenseSettingsLike, NO_SETTINGS, OtherLine, VEHICLES, categoryLabel, claimedTotal, lineInput, lineName, listOf,
  lineWarnings, missingFields, receiptProblem, reimbursableTotal, settingsInput, vehicleLabel,
} from '../services/expenseCalc';
import { escapeHtml } from '../utils/html';

export const EXPENSE_STATUSES = [
  { value: 'DRAFT', label: 'Draft' },
  { value: 'SUBMITTED', label: 'Submitted' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'REIMBURSED', label: 'Reimbursed' },
];

// status -> allowed actions
const TRANSITIONS: Record<string, Record<string, string>> = {
  DRAFT: { submit: 'SUBMITTED' },
  SUBMITTED: { approve: 'APPROVED', reject: 'REJECTED' },
  APPROVED: { reimburse: 'REIMBURSED' },
  REJECTED: { submit: 'SUBMITTED' },
  REIMBURSED: {},
};
const OWNER_ACTIONS = new Set(['approve', 'reject', 'reimburse']);
const EDITABLE_STATUSES = new Set(['DRAFT', 'REJECTED']);

const str = (v: any) => String(v ?? '');
const round2 = (n: number) => Math.round(n * 100) / 100;
const esc = escapeHtml;
const inr = (n: number) =>
  '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (d: any) => d
  ? new Date(String(d) + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  : '—';

const MAX_BULK_ROWS = 50;

async function nextReportNumber(organizationId: string): Promise<string> {
  const year = new Date().getFullYear();
  const count = await prisma.expenseReport.count({
    where: { organizationId, reportNumber: { startsWith: `ER-${year}-` } },
  });
  let n = count + 1;
  for (;;) {
    const num = `ER-${year}-${String(n).padStart(4, '0')}`;
    const exists = await prisma.expenseReport.findUnique({
      where: { organizationId_reportNumber: { organizationId, reportNumber: num } },
    });
    if (!exists) return num;
    n++;
  }
}

// 'summary' skips the base64 receiptData column — only the print view ('full')
// actually needs the blobs; everything else works from the light columns.
async function fetchOrgReport(id: string, organizationId: string, withLines: false | 'summary' | 'full' = false) {
  const report = await prisma.expenseReport.findFirst({
    where: { id, organizationId },
    include: {
      person: { select: { id: true, name: true, employeeNo: true, designation: true, department: true } },
      ...(withLines ? {
        lines: {
          orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
          include: { client: { select: { id: true, name: true } } },
          ...(withLines === 'summary' ? { omit: { receiptData: true } } : {}),
        },
      } : {}),
    },
  });
  if (!report) throw new AppError(404, 'Expense report not found');
  return report as any;
}

function assertEditable(report: any) {
  if (!EDITABLE_STATUSES.has(report.status)) {
    throw new AppError(400, `A ${report.status.toLowerCase()} report is locked — reject or reopen it first`);
  }
}

async function requireApprover(req: any) {
  const actor = await loadActor(req);
  if (!['SUPER_ADMIN', 'HR'].includes(actor.role)) {
    throw new AppError(403, 'Only admins and HR can approve, reject or reimburse');
  }
}

// EMPLOYEE and MARKETING roles only ever see / edit reports for their own Person
const selfScoped = (actor: any) => !['SUPER_ADMIN', 'HR'].includes(actor?.role);

// On submit, snapshot the submitter's reporting chain into approval steps.
// No chain (a top-level employee) means HR approves directly, as before.
async function startApprovalChain(organizationId: string, report: { id: string; personId: string }) {
  const employees = await prisma.person.findMany({
    where: { organizationId, kind: 'CANDIDATE', isEmployee: true },
    select: { id: true, managerId: true, name: true },
  });
  const steps = approvalSteps(approvalChainOf(report.personId, employees));
  await prisma.expenseApproval.deleteMany({ where: { reportId: report.id } }); // clear any from a prior submit
  if (steps.length === 0) return { currentApproverId: null, approvalLevel: 0 };
  await prisma.expenseApproval.createMany({
    data: steps.map(s => ({ organizationId, reportId: report.id, level: s.level, approverId: s.approverId, approverName: s.approverName })),
  });
  return { currentApproverId: steps[0].approverId, approvalLevel: 1 };
}

const approvalView = (steps: any[]) => steps
  .sort((a, b) => a.level - b.level)
  .map(s => ({ level: s.level, approverId: s.approverId, approverName: s.approverName, decision: s.decision, note: s.note, decidedAt: s.decidedAt }));

async function assertReportAccess(req: any, reportPersonId: string) {
  const actor = await loadActor(req);
  if (selfScoped(actor) && actor.personId !== reportPersonId) {
    throw new AppError(404, 'Expense report not found');
  }
}

// Reading a report: its owner, HR, and anyone on its approval chain, past
// or current. An approver has to see the receipts they are signing off.
async function assertCanView(req: any, report: { id: string; personId: string }) {
  const actor = await loadActor(req);
  if (!selfScoped(actor) || actor.personId === report.personId) return;
  const onChain = actor.personId
    ? await prisma.expenseApproval.count({ where: { reportId: report.id, approverId: actor.personId } }) : 0;
  if (!onChain) throw new AppError(404, 'Expense report not found');
}

async function settingsOf(organizationId: string): Promise<ExpenseSettingsLike> {
  const s = await prisma.expenseSettings.findUnique({ where: { organizationId } });
  if (!s) return NO_SETTINGS;
  return {
    carRatePerKm: s.carRatePerKm, bikeRatePerKm: s.bikeRatePerKm, receiptAbove: s.receiptAbove,
    categoryLimits: (s.categoryLimits || {}) as Record<string, number>,
  };
}

async function assertClients(organizationId: string, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (wanted.length === 0) return;
  const found = await prisma.incomeClient.count({ where: { id: { in: wanted }, organizationId } });
  if (found !== wanted.length) throw new AppError(400, 'Pick a client from the list');
}

// The employee's other claims on the same days, to spot the same bill twice.
async function otherLinesOf(organizationId: string, personId: string, lines: any[]): Promise<OtherLine[]> {
  const dates = [...new Set(lines.map(l => l.date).filter(Boolean))] as string[];
  if (dates.length === 0) return [];
  const rows = await prisma.expenseLine.findMany({
    where: { organizationId, date: { in: dates }, report: { personId } },
    select: { id: true, date: true, amount: true, report: { select: { reportNumber: true } } },
  });
  return rows.map(r => ({ id: r.id, date: r.date, amount: r.amount, reportNumber: r.report.reportNumber }));
}

// receiptFilename is kept in sync with receiptData on every write, so it can
// answer hasReceipt even when the blob column wasn't fetched.
const lineJSON = (l: any) => ({
  ...l,
  receiptData: undefined,
  hasReceipt: Boolean(l.receiptData || l.receiptFilename),
});

export const expensesController = {
  async getMeta(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const actor = await loadActor(req);
    const employees = await prisma.person.findMany({
      where: {
        organizationId: orgId, kind: 'CANDIDATE', isEmployee: true,
        // Employees file reports only for themselves
        ...(selfScoped(actor) ? { id: actor.personId || '' } : {}),
      },
      select: { id: true, name: true, employeeNo: true, designation: true },
      orderBy: [{ joinDate: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }],
    });
    const [clients, merchants, settings] = await Promise.all([
      prisma.incomeClient.findMany({
        where: { organizationId: orgId, isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' },
      }),
      // Suggestions while typing: an employee's own past merchants
      prisma.expenseLine.findMany({
        where: {
          organizationId: orgId, merchant: { not: '' },
          ...(selfScoped(actor) ? { report: { personId: actor.personId || 'none' } } : {}),
        },
        distinct: ['merchant'], select: { merchant: true }, orderBy: { merchant: 'asc' }, take: 200,
      }),
      settingsOf(orgId),
    ]);
    res.json({
      categories: EXPENSE_CATEGORIES,
      vehicles: VEHICLES,
      statuses: EXPENSE_STATUSES,
      employees,
      clients,
      merchants: merchants.map(m => m.merchant),
      settings,
      ownOnly: selfScoped(actor),
      myPersonId: actor.personId,
    });
  },

  async getSettings(req: any, res: Response) {
    res.json(await settingsOf(req.user?.organizationId));
  },

  async updateSettings(req: any, res: Response) {
    const organizationId = req.user?.organizationId;
    const actor = await loadActor(req);
    if (selfScoped(actor)) throw new AppError(403, 'Only admins and HR can change expense settings');
    const data = settingsInput(req.body);
    if (typeof data === 'string') throw new AppError(400, data);
    await prisma.expenseSettings.upsert({
      where: { organizationId }, create: { organizationId, ...data }, update: data,
    });
    res.json({ ...data, message: 'Expense settings saved' });
  },

  async getReports(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const status = str(req.query.status);
    const actor = await loadActor(req);
    // "Awaiting my approval" — reports currently at this person's step
    const awaiting = str(req.query.awaiting) === '1';
    const personId = selfScoped(actor)
      ? (actor.personId || 'none') // own reports only
      : str(req.query.personId);
    const q = str(req.query.q).trim();
    const reports = await prisma.expenseReport.findMany({
      where: {
        organizationId: orgId,
        ...(awaiting
          ? { currentApproverId: actor.personId || 'none', status: 'SUBMITTED' }
          : { ...(status ? { status } : {}), ...(personId ? { personId } : {}) }),
        ...(q ? {
          OR: [
            { title: { contains: q, mode: 'insensitive' as const } },
            { reportNumber: { contains: q, mode: 'insensitive' as const } },
            { person: { name: { contains: q, mode: 'insensitive' as const } } },
          ],
        } : {}),
      },
      include: {
        person: { select: { id: true, name: true, employeeNo: true } },
        lines: { select: { amount: true, reimbursable: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    const rows = reports.map(r => ({
      ...r,
      lines: undefined,
      total: claimedTotal(r.lines),
      reimbursable: reimbursableTotal(r.lines),
      lineCount: r.lines.length,
    }));
    res.json({
      reports: rows,
      pendingTotal: round2(rows
        .filter(r => ['SUBMITTED', 'APPROVED'].includes(r.status))
        .reduce((s, r) => s + r.reimbursable, 0)),
      reimbursedTotal: round2(rows
        .filter(r => r.status === 'REIMBURSED')
        .reduce((s, r) => s + r.reimbursable, 0)),
    });
  },

  async createReport(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const b = req.body;
    const title = str(b.title).trim();
    if (!title) throw new AppError(400, 'Report title is required');
    const actor = await loadActor(req);
    const targetPersonId = selfScoped(actor) ? (actor.personId || '') : str(b.personId);
    const person = await prisma.person.findFirst({
      where: { id: targetPersonId, organizationId: orgId, isEmployee: true },
    });
    if (!person) throw new AppError(400, 'Pick the employee this report belongs to');
    const report = await prisma.expenseReport.create({
      data: {
        organizationId: orgId,
        personId: person.id,
        reportNumber: await nextReportNumber(orgId),
        title,
        businessPurpose: str(b.businessPurpose),
        reportTo: str(b.reportTo),
        periodStart: b.periodStart || null,
        periodEnd: b.periodEnd || null,
        currency: str(b.currency) || 'INR',
      },
    });
    res.status(201).json(report);
  },

  async getReportDetail(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const report = await fetchOrgReport(req.params.reportId, orgId, 'summary');
    await assertCanView(req, report);
    const actor = await loadActor(req);
    const staff = !selfScoped(actor);
    const isOwner = actor.personId === report.personId;
    const [steps, settings, others] = await Promise.all([
      prisma.expenseApproval.findMany({ where: { reportId: report.id } }),
      settingsOf(orgId),
      otherLinesOf(orgId, report.personId, report.lines),
    ]);
    const canApproveNow = report.status === 'SUBMITTED' && (report.currentApproverId ? canApprove(report, actor.role, actor.personId) : staff);
    res.json({
      ...report,
      lines: report.lines.map(lineJSON).map((l: any) => ({
        ...l, missing: missingFields(l), warnings: lineWarnings(l, settings, report, others),
      })),
      total: claimedTotal(report.lines),
      reimbursable: reimbursableTotal(report.lines),
      approvals: approvalView(steps),
      canApproveNow,
      editable: EDITABLE_STATUSES.has(report.status) && (isOwner || staff),
      actions: Object.keys(TRANSITIONS[report.status] || {}).filter(a => {
        if (!OWNER_ACTIONS.has(a)) return isOwner || staff; // submit
        if (a === 'reimburse') return staff;
        return canApproveNow; // approve / reject
      }),
    });
  },

  async updateReport(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const report = await fetchOrgReport(req.params.reportId, orgId);
    await assertReportAccess(req, report.personId);
    assertEditable(report);
    const b = req.body;
    const data: any = {};
    if (b.title !== undefined) {
      const title = str(b.title).trim();
      if (!title) throw new AppError(400, 'Report title is required');
      data.title = title;
    }
    for (const f of ['businessPurpose', 'reportTo', 'currency']) {
      if (b[f] !== undefined) data[f] = str(b[f]);
    }
    for (const f of ['periodStart', 'periodEnd']) {
      if (b[f] !== undefined) data[f] = b[f] || null;
    }
    // Whose report it is can only be corrected by HR
    if (b.personId !== undefined && !selfScoped(await loadActor(req))) {
      const person = await prisma.person.findFirst({
        where: { id: str(b.personId), organizationId: orgId, isEmployee: true },
      });
      if (!person) throw new AppError(400, 'Pick a valid employee');
      data.personId = person.id;
    }
    const updated = await prisma.expenseReport.update({ where: { id: report.id }, data });
    res.json(updated);
  },

  async deleteReport(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const report = await fetchOrgReport(req.params.reportId, orgId);
    await assertReportAccess(req, report.personId);
    if (report.status !== 'DRAFT') {
      throw new AppError(400, 'Only draft reports can be deleted');
    }
    await prisma.expenseReport.delete({ where: { id: report.id } });
    res.json({ message: `Deleted ${report.reportNumber}` });
  },

  async changeStatus(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const report = await fetchOrgReport(req.params.reportId, orgId);
    const actor = await loadActor(req);
    const action = str(req.body.action);
    const next = TRANSITIONS[report.status]?.[action];
    if (!next) throw new AppError(400, `Cannot ${action} a ${report.status.toLowerCase()} report`);
    if (report.payrollEntryId) {
      throw new AppError(400, 'This claim is being paid with a month\'s salary. Remove it from that payroll run first.');
    }

    // Approve / reject — route through the reporting chain when there is one
    if (action === 'approve' || action === 'reject') {
      const note = str(req.body.note).trim().slice(0, 300);
      if (action === 'reject' && !note) throw new AppError(400, 'Say why the report is rejected, so it can be corrected');
      const steps = await prisma.expenseApproval.findMany({ where: { reportId: report.id }, orderBy: { level: 'asc' } });
      if (steps.length > 0) {
        if (!canApprove(report, actor.role, actor.personId)) throw new AppError(403, 'This report is waiting for someone else to approve it.');
        const level = report.approvalLevel || 1;
        const outcome = afterDecision(action, level, steps.length);
        await prisma.expenseApproval.updateMany({
          where: { reportId: report.id, level },
          data: { decision: action === 'approve' ? 'APPROVED' : 'REJECTED', note, decidedAt: new Date(), approverName: await actorName(req.user?.userId) },
        });
        const nextStep = outcome.nextLevel ? steps.find(s => s.level === outcome.nextLevel) : null;
        const updated = await prisma.expenseReport.update({
          where: { id: report.id },
          data: { status: outcome.status, currentApproverId: nextStep?.approverId ?? null, approvalLevel: nextStep?.level ?? level },
        });
        return res.json({ ...updated, message: outcome.status === 'SUBMITTED' ? `Approved — now with ${nextStep?.approverName}` : `Report ${outcome.status.toLowerCase()}` });
      }
      // No chain (top-level employee): HR approves directly, as before
      await requireApprover(req);
      // Kept as a single step, so the decision and its reason show on the report
      const decided = {
        organizationId: orgId, approverId: actor.personId || '', approverName: await actorName(req.user?.userId),
        decision: action === 'approve' ? 'APPROVED' : 'REJECTED', note, decidedAt: new Date(),
      };
      const [, updated] = await prisma.$transaction([
        prisma.expenseApproval.create({ data: { reportId: report.id, level: 1, ...decided } }),
        prisma.expenseReport.update({ where: { id: report.id }, data: { status: next, currentApproverId: null } }),
      ]);
      return res.json({ ...updated, message: `Report ${next.toLowerCase()}` });
    }

    // Owner / staff actions: submit (owner), reimburse (HR)
    await assertReportAccess(req, report.personId);
    if (OWNER_ACTIONS.has(action)) await requireApprover(req);
    if (action === 'submit') {
      const { lines } = await fetchOrgReport(report.id, orgId, 'summary');
      if (lines.length === 0) throw new AppError(400, 'Add at least one expense line before submitting');
      const incomplete = lines
        .map((l: any, i: number) => ({ name: lineName(l, i), missing: missingFields(l) }))
        .filter((l: any) => l.missing.length > 0);
      if (incomplete.length > 0) {
        throw new AppError(400, `Complete these before submitting: ${incomplete.map((l: any) => `${l.name} needs ${listOf(l.missing)}`).join('; ')}`);
      }
    }
    const extra = action === 'submit'
      ? { submittedOn: new Date().toISOString().split('T')[0], ...(await startApprovalChain(orgId, report)) }
      : {};
    const updated = await prisma.expenseReport.update({ where: { id: report.id }, data: { status: next, ...extra } });
    res.json({ ...updated, message: action === 'submit' && updated.currentApproverId ? 'Submitted — sent for approval' : `Report ${next.toLowerCase()}` });
  },

  // ---- Lines -------------------------------------------------------------
  async addLine(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const report = await fetchOrgReport(req.params.reportId, orgId);
    await assertReportAccess(req, report.personId);
    assertEditable(report);
    const b = req.body;
    const data = lineInput(b, await settingsOf(orgId), { draft: b.draft === true });
    if (typeof data === 'string') throw new AppError(400, data);
    const badReceipt = receiptProblem(b.receiptData);
    if (badReceipt) throw new AppError(400, badReceipt);
    await assertClients(orgId, [data.clientId]);
    const line = await prisma.expenseLine.create({
      data: {
        organizationId: orgId,
        reportId: report.id,
        ...data,
        receiptData: str(b.receiptData),
        receiptFilename: b.receiptData ? (str(b.receiptFilename) || 'receipt.jpg') : '',
        ocrText: str(b.ocrText).slice(0, 20000),
      },
    });
    res.status(201).json(lineJSON(line));
  },

  // Several lines typed in one go: all are saved, or none
  async addLines(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const report = await fetchOrgReport(req.params.reportId, orgId);
    await assertReportAccess(req, report.personId);
    assertEditable(report);
    const rows = Array.isArray(req.body.lines) ? req.body.lines : [];
    if (rows.length === 0) throw new AppError(400, 'Fill in at least one row');
    if (rows.length > MAX_BULK_ROWS) throw new AppError(400, `Add up to ${MAX_BULK_ROWS} rows at a time`);
    const settings = await settingsOf(orgId);
    const lines = rows.map((row: any, i: number) => {
      const data = lineInput(row, settings);
      if (typeof data === 'string') throw new AppError(400, `Row ${Number(row?.row) || i + 1}: ${data}`);
      return data;
    });
    await assertClients(orgId, lines.map((l: any) => l.clientId));
    await prisma.expenseLine.createMany({
      data: lines.map((l: any) => ({ organizationId: orgId, reportId: report.id, ...l })),
    });
    res.status(201).json({ count: lines.length, message: `Added ${lines.length} expense${lines.length === 1 ? '' : 's'}` });
  },

  async updateLine(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const line = await prisma.expenseLine.findFirst({
      where: { id: req.params.lineId, organizationId: orgId },
      include: { report: true },
    });
    if (!line) throw new AppError(404, 'Expense line not found');
    await assertReportAccess(req, line.report.personId);
    assertEditable(line.report);
    const b = req.body;
    const input = lineInput(b, await settingsOf(orgId), { before: line });
    if (typeof input === 'string') throw new AppError(400, input);
    await assertClients(orgId, [input.clientId]);
    const data: any = { ...input };
    if (b.ocrText !== undefined) data.ocrText = str(b.ocrText).slice(0, 20000);
    if (b.receiptData !== undefined) {
      const badReceipt = receiptProblem(b.receiptData);
      if (badReceipt) throw new AppError(400, badReceipt);
      data.receiptData = str(b.receiptData);
      data.receiptFilename = b.receiptData
        ? (str(b.receiptFilename ?? line.receiptFilename) || 'receipt.jpg')
        : '';
    }
    const updated = await prisma.expenseLine.update({ where: { id: line.id }, data });
    res.json(lineJSON(updated));
  },

  async deleteLine(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const line = await prisma.expenseLine.findFirst({
      where: { id: req.params.lineId, organizationId: orgId },
      include: { report: true },
    });
    if (!line) throw new AppError(404, 'Expense line not found');
    await assertReportAccess(req, line.report.personId);
    assertEditable(line.report);
    await prisma.expenseLine.delete({ where: { id: line.id } });
    res.json({ message: 'Line removed' });
  },

  async getReceipt(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const line = await prisma.expenseLine.findFirst({
      where: { id: req.params.lineId, organizationId: orgId },
      include: { report: { select: { id: true, personId: true } } },
    });
    if (!line || !line.receiptData) throw new AppError(404, 'No receipt attached');
    await assertCanView(req, line.report);
    res.json({ filename: line.receiptFilename || 'receipt', dataUri: line.receiptData, ocrText: line.ocrText });
  },

  // ---- Branded print view ------------------------------------------------
  async printReport(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const report = await fetchOrgReport(req.params.reportId, orgId, 'full');
    await assertCanView(req, report);
    const brand = await orgBrand(orgId);
    const total = claimedTotal(report.lines);
    const owed = reimbursableTotal(report.lines);
    // Bill, GST, client and distance go under the description
    const extras = (l: any) => [
      l.distanceKm ? `${l.distanceKm} km by ${vehicleLabel(l.vehicle).toLowerCase()} at ${inr(l.ratePerKm)} per km` : '',
      l.client ? `Client: ${l.client.name}` : '',
      l.billNumber ? `Bill no. ${l.billNumber}` : '',
      l.gstin ? `GSTIN ${l.gstin}` : '',
      l.gstAmount ? `GST ${inr(l.gstAmount)}` : '',
      l.reimbursable ? '' : 'Paid by the company, not reimbursed',
    ].filter(Boolean).map(esc).join(' · ');
    const primary = brand.brandPrimary || '#4f46e5';
    const accent = brand.brandAccent || '#312e81';

    const rows = report.lines.map((l: any) => `
      <tr>
        <td>${fmtDate(l.date)}</td>
        <td>${esc(categoryLabel(l.category) || '—')}</td>
        <td>${esc(l.description || '—')}${extras(l) ? `<div style="font-size:11px;color:#64748b;">${extras(l)}</div>` : ''}</td>
        <td>${esc(l.merchant || '—')}</td>
        <td style="text-align:center;">${l.receiptData ? '📎' : ''}</td>
        <td class="amt">${inr(l.amount)}</td>
      </tr>`).join('');

    const receipts = report.lines
      .filter((l: any) => l.receiptData && l.receiptData.startsWith('data:image/'))
      .map((l: any, i: number) => `
        <div style="break-inside:avoid;margin-bottom:18px;">
          <div style="font-size:12px;color:#555;margin-bottom:6px;">
            Receipt ${i + 1}: ${esc(l.merchant || l.description || '')} — ${inr(l.amount)} (${fmtDate(l.date)})
          </div>
          <img src="${esc(l.receiptData)}" style="max-width:100%;max-height:430px;border:1px solid #ddd;border-radius:6px;"/>
        </div>`).join('');

    const html = `
<div style="font-family:'Segoe UI',-apple-system,sans-serif;color:#1a1a2e;font-size:13.5px;line-height:1.6;">
  <style>
    .er-table { width:100%; border-collapse:collapse; margin-top:6px; }
    .er-table th, .er-table td { border:1px solid #d6dbe3; padding:8px 12px; font-size:12.5px; }
    .er-table th { background:#eef2ff; color:${accent}; text-align:left; }
    .er-table .amt { text-align:right; white-space:nowrap; font-variant-numeric:tabular-nums; }
    .er-info td { border:1px solid #e2e8f0; padding:6px 12px; font-size:12.5px; }
    .er-info td:nth-child(odd) { background:#f8fafc; color:#475569; width:18%; font-weight:600; }
  </style>
  <div style="border-bottom:3px solid ${primary};padding-bottom:12px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:flex-end;">
    <div style="display:flex;align-items:center;gap:14px;">
      ${brand.logoData ? `<img src="${brand.logoData}" alt="" style="height:48px;max-width:140px;object-fit:contain;"/>` : ''}
      <div>
        <div style="font-size:24px;font-weight:bold;color:${accent};">${esc(brand.name)}</div>
        ${brand.addressLine ? `<div style="font-size:11.5px;color:#666;">${esc(brand.addressLine)}</div>` : ''}
      </div>
    </div>
    <div style="text-align:right;font-size:12.5px;color:#555;">
      <div style="font-size:16px;font-weight:700;color:${accent};">EXPENSE REPORT</div>
      <div>${esc(report.reportNumber)}</div>
    </div>
  </div>

  <table class="er-info" style="width:100%;border-collapse:collapse;margin:14px 0 16px;">
    <tr>
      <td>Report Title</td><td><strong>${esc(report.title)}</strong></td>
      <td>Status</td><td>${esc(report.status)}</td>
    </tr>
    <tr>
      <td>Submitted By</td><td>${esc(report.person.name)}${report.person.employeeNo ? ` (${esc(report.person.employeeNo)})` : ''}</td>
      <td>Submitted On</td><td>${fmtDate(report.submittedOn)}</td>
    </tr>
    <tr>
      <td>Period</td><td${report.reportTo ? '' : ' colspan="3"'}>${fmtDate(report.periodStart)} – ${fmtDate(report.periodEnd)}</td>
      ${report.reportTo ? `<td>Report To</td><td>${esc(report.reportTo)}</td>` : ''}
    </tr>
    ${report.businessPurpose ? `<tr><td>Business Purpose</td><td colspan="3">${esc(report.businessPurpose)}</td></tr>` : ''}
  </table>

  <table class="er-table">
    <tr><th>Date</th><th>Category</th><th>Description</th><th>Merchant</th><th>📎</th><th style="text-align:right;">Amount</th></tr>
    ${rows || '<tr><td colspan="6" style="color:#888;">No expense lines</td></tr>'}
    <tr>
      <td colspan="5" style="background:#eef2ff;font-weight:700;">Total (${esc(report.currency)})</td>
      <td class="amt" style="background:#eef2ff;font-weight:700;font-size:14px;">${inr(total)}</td>
    </tr>
    ${owed !== total ? `<tr>
      <td colspan="5" style="font-weight:700;">To reimburse</td>
      <td class="amt" style="font-weight:700;">${inr(owed)}</td>
    </tr>` : ''}
  </table>
  <p style="font-size:12px;color:#475569;margin-top:6px;">${esc(amountInWords(owed))}</p>

  <table style="width:100%;margin-top:44px;"><tr>
    <td style="width:50%;">
      <div style="border-top:1.5px solid #9ca3af;display:inline-block;padding-top:6px;min-width:200px;font-size:12.5px;">
        <strong>${esc(report.person.name)}</strong><br/>Claimant
      </div>
    </td>
    <td style="text-align:right;">
      <div style="border-top:1.5px solid #9ca3af;display:inline-block;padding-top:6px;min-width:200px;font-size:12.5px;text-align:left;">
        <strong>${esc(brand.signatoryName || '')}</strong><br/>${esc(brand.signatoryDesignation || 'Approved By')}
      </div>
    </td>
  </tr></table>

  ${receipts ? `
    <div style="break-before:page;margin-top:36px;">
      <div style="font-size:15px;font-weight:700;color:${accent};border-bottom:2px solid ${primary};padding-bottom:6px;margin-bottom:14px;">
        Attached Receipts (${report.lines.filter((l: any) => l.receiptData).length})
      </div>
      ${receipts}
    </div>` : ''}
</div>`;

    res.json({
      id: report.id,
      reportNumber: report.reportNumber,
      title: report.title,
      personName: report.person.name,
      status: report.status,
      html,
    });
  },
};
