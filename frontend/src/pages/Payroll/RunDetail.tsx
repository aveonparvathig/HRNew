import { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { payrollAPI } from '../../api/payroll';
import {
  PageHeader, EmptyState, LoadingBlock, ErrorAlert, Menu, Modal, StatusBadge, BackButton, SuccessAlert,
} from '../../components/ui';
import {
  KpiGrid, KpiTile, TableCard, GroupRow, ChangePills, FactStrip, Notice, SortChip, KitIcon,
} from '../../components/report';
import { Button, ButtonLink } from '../../components/Button';
import { Icon } from '../../components/Layout/nav';
import { formatINR, formatDate } from '../../utils/format';
import { confirmDialog, toast } from '../../components/feedback';
import ListSelect from '../../components/ListSelect';
import { downloadFile as fetchFile } from '../../api/files';
import {
  REGISTER_ORDERS, type RegisterOrder, orderEntries, filterByDepartment, departmentsOf, groupEntries,
  changesOf, hasChange, compareWithPrevious, describeChanges, indexPrev, registerTotals,
} from '../../utils/registerOrder';

const monthLabel = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
};

const STAGES: [string, string][] = [
  ['INPUTS_OPEN', 'Inputs open'], ['INPUTS_LOCKED', 'Inputs locked'], ['FINALIZED', 'Payroll locked'],
  ['RELEASED', 'Payslips released'], ['PAID', 'Paid'],
];

// Checks that repeat for many employees are shown as one line with the names.
const GROUPED_CHECKS: Record<string, string> = {
  NO_WORK_LOCATION: 'with no work location — Professional Tax and Labour Welfare Fund are not applied to them',
  NO_BANK_ACCOUNT: 'paid by bank transfer but missing an account number or IFSC',
  NO_PAN: 'with no valid PAN — tax is deducted at the higher rate without one',
  NOT_IN_RUN: 'active but not in this run — Recalculate adds them',
};

// What releasing the payslips set off, in words
const releaseMailNote = (mode?: string) => (mode === 'PAYSLIP' ? 'Their payslips are being emailed to them.'
  : mode === 'NOTICE' ? 'They are being emailed a notice.' : '');

// Reports drawn up for one payroll month
const RUN_REPORTS: [string, string][] = [
  ['register', 'Salary register'], ['summary', 'Summary'], ['pf-esi', 'PF & ESI'],
  ['pf-statement', 'PF statement'], ['pt-statement', 'Professional Tax'], ['lwf-statement', 'LWF'],
  ['tds-statement', 'TDS'], ['nps-statement', 'NPS (employer)'],
  ['comparison', 'vs previous month'], ['reconciliation', 'Reconciliation'], ['headcount', 'Headcount'],
  ['anomalies', 'Anomalies'], ['overrides', 'Overrides'], ['input-history', 'Input history'],
  ['payment-register', 'Payment register'], ['journal-voucher', 'Journal voucher'],
];

// Save a file from the API, with any refusal shown as a toast
const saveFile = (path: string, params?: Record<string, string>) =>
  fetchFile(path, params).catch(err => toast.error(err.message));

export default function RunDetail() {
  const { runId } = useParams<{ runId: string }>();
  const navigate = useNavigate();
  const [run, setRun] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [entryModal, setEntryModal] = useState<any>(null); // entry being edited
  const [form, setForm] = useState<any>({});
  const [saving, setSaving] = useState(false);
  const [attModal, setAttModal] = useState(false);
  const [attFile, setAttFile] = useState('');
  const [attFileName, setAttFileName] = useState('');
  const [attResult, setAttResult] = useState<any>(null);
  const [attBusy, setAttBusy] = useState(false);
  const [components, setComponents] = useState<any[]>([]);
  const [claims, setClaims] = useState<any>(null);
  const [holdModal, setHoldModal] = useState<any>(null); // entry whose salary is being held
  const [holdReason, setHoldReason] = useState('');
  const [daysModal, setDaysModal] = useState(false); // working days for the whole run
  const [runDays, setRunDays] = useState('');
  const [daysError, setDaysError] = useState('');
  // How the register reads: one department or all, the order, grouped by
  // designation, and only the rows that changed since last month
  const [dept, setDept] = useState('');
  const [order, setOrder] = useState<RegisterOrder>('desig');
  const [grouped, setGrouped] = useState(true);
  const [changedOnly, setChangedOnly] = useState(false);

  useEffect(() => {
    payrollAPI.getComponents().then(res => setComponents(res.data.components)).catch(() => {});
  }, []);

  const handleAttFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAttFileName(file.name);
    setAttResult(null);
    const reader = new FileReader();
    reader.onload = () => setAttFile(String(reader.result || ''));
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const runAttImport = async (dryRun: boolean) => {
    if (!attFile) { setError('Choose the filled attendance file first'); return; }
    setAttBusy(true);
    try {
      const res = await payrollAPI.importAttendance(run.id, attFile, dryRun);
      setAttResult(res.data);
      setError('');
      if (!dryRun) {
        setSuccess(`Attendance imported: ${res.data.summary.updated} entries recalculated.`);
        setAttModal(false);
        setAttFile('');
        setAttFileName('');
        fetchData();
      }
    } catch (err: any) {
      setError(err.response?.data?.error || 'Attendance import failed');
    } finally {
      setAttBusy(false);
    }
  };

  const downloadAttTemplate = async () => {
    const res = await payrollAPI.attendanceTemplate(run.id);
    const url = URL.createObjectURL(new Blob([res.data],
      { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `attendance-${run.period}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const fetchData = useCallback(async () => {
    try {
      const res = await payrollAPI.getRunDetail(runId!);
      setRun(res.data);
      setError('');
      payrollAPI.getRunClaims(runId!).then(c => setClaims(c.data)).catch(() => setClaims(null));
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to load run');
    } finally {
      setLoading(false);
    }
  }, [runId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const isDraft = run?.status === 'DRAFT';
  const canEdit = isDraft && !run?.inputsLockedAt; // attendance and one-offs are open

  const openEntry = (entry: any) => {
    setForm({
      monthlyPackage: entry.monthlyPackage,
      totalWorkingDays: entry.totalWorkingDays,
      empLeaveDays: entry.empLeaveDays,
      lopDays: entry.lopDays,
      internetAllowance: entry.internetAllowance,
      salaryArrearAllowance: entry.salaryArrearAllowance,
      salaryAdvance: entry.salaryAdvance,
      tds: entry.tds,
      isEsiEligible: entry.isEsiEligible,
      isPfApplicable: entry.isPfApplicable,
      remarks: entry.remarks,
      lines: (entry.lines || []).filter((l: any) => !l.source).map((l: any) => ({ componentId: l.componentId, amount: l.amount })),
      professionalTax: entry.professionalTax,
      ptTouched: false,
      tdsTouched: false,
    });
    setEntryModal(entry);
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      // Blank lines (nothing picked, nothing typed) are dropped rather than rejected
      // Professional Tax is sent only when edited: a number overrides the
      // computed amount, blank hands it back to the calculation.
      // TDS follows the same rule once payroll computes it.
      const { ptTouched, professionalTax, tdsTouched, tds, ...rest } = form;
      await payrollAPI.updateEntry(entryModal.id, {
        ...rest,
        ...(ptTouched ? { professionalTax } : {}),
        ...(!run.tdsAuto || tdsTouched ? { tds } : {}),
        lines: (form.lines || []).filter((l: any) => l.componentId || Number(l.amount)),
      });
      setEntryModal(null);
      setError('');
      fetchData();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to save entry');
    } finally {
      setSaving(false);
    }
  };

  const act = async (fn: () => Promise<any>, okMsg?: string) => {
    try {
      const res = await fn();
      setSuccess(okMsg || res?.data?.message || '');
      setError('');
      fetchData();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Action failed');
    }
  };

  const handleWorkingDays = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setDaysError('');
    try {
      const res = await payrollAPI.setWorkingDays(run.id, Number(runDays));
      setSuccess(res.data.message);
      setError('');
      setDaysModal(false);
      fetchData();
    } catch (err: any) {
      setDaysError(err.response?.data?.error || 'Failed to change the working days');
    } finally {
      setSaving(false);
    }
  };

  const handleHold = async (e: React.FormEvent) => {
    e.preventDefault();
    await act(() => payrollAPI.holdSalary(holdModal.id, holdReason), `${holdModal.person.name}'s salary is on hold.`);
    setHoldModal(null);
  };

  const handleExport = async () => {
    const res = await payrollAPI.exportRunCsv(run.id);
    const url = URL.createObjectURL(new Blob([res.data], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `payroll-${run.period}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // PF ECR text file / ESI contribution sheet for the government portals
  const downloadFile = async (kind: 'pf-ecr' | 'esi-upload') => {
    try {
      const { data: file } = await payrollAPI.getRunFile(run.id, kind);
      const missing = kind === 'pf-ecr' ? 'UAN' : 'ESI number';
      const left = file.skipped.length ? ` Left out for want of a ${missing}: ${file.skipped.join(', ')}.` : '';
      if (file.members === 0) {
        setSuccess('');
        setError(`No ${kind === 'pf-ecr' ? 'PF' : 'ESI'} members to include in the file.${left}`);
        return;
      }
      const blob = file.base64
        ? new Blob([Uint8Array.from(atob(file.base64), c => c.charCodeAt(0))],
          { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
        : new Blob([file.content], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.filename;
      a.click();
      URL.revokeObjectURL(url);
      setError('');
      setSuccess(`${file.filename} downloaded with ${file.members} member${file.members === 1 ? '' : 's'}.${left}`);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not prepare the file');
    }
  };

  const handleDeleteRun = async () => {
    if (!await confirmDialog(`Delete the ${monthLabel(run.period)} draft run and all its entries?`)) return;
    try {
      await payrollAPI.deleteRun(run.id);
      navigate('/payroll');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to delete run');
    }
  };

  // ---- The register as shown: department, order, grouping, changed rows ----
  const entries: any[] = useMemo(() => run?.entries || [], [run]);
  const prevByPerson = useMemo(() => indexPrev(run?.prev?.entries || []), [run]);
  const hasPrevRun = Boolean(run?.prev);
  const pillsOf = useCallback((e: any) => changesOf(e, prevByPerson.get(e.personId || e.person?.id), hasPrevRun), [prevByPerson, hasPrevRun]);
  const comparison = useMemo(() => (run?.prev
    ? compareWithPrevious(entries, { entries: run.prev.entries || [], net: run.prev.totals?.net || 0 })
    : null), [entries, run]);
  const departments = useMemo(() => departmentsOf(entries), [entries]);
  const visibleEntries = useMemo(() => {
    const filtered = filterByDepartment(entries, dept).filter(e => !changedOnly || hasChange(pillsOf(e)));
    return orderEntries(filtered, order, grouped);
  }, [entries, dept, changedOnly, order, grouped, pillsOf]);
  const registerRows = useMemo(() => groupEntries(visibleEntries, grouped), [visibleEntries, grouped]);
  const visibleTotals = useMemo(() => registerTotals(visibleEntries), [visibleEntries]);

  if (loading) return <LoadingBlock label="Loading run…" />;
  if (!run) {
    return <EmptyState icon="▦" title="Run not found"
      action={<ButtonLink to="/payroll">Back to payroll</ButtonLink>} />;
  }

  const t = run.totals;
  const employerCost = t.ctc > 0 ? t.ctc : t.gross + (t.employerContributions || 0);
  const orderLabel = REGISTER_ORDERS.find(o => o.value === order)?.label.toLowerCase() || '';
  const registerCols = 13;
  const blocking = (run.checks || []).filter((c: any) => c.blocking);
  const warnings = (run.checks || []).filter((c: any) => !c.blocking);
  const stageIndex = STAGES.findIndex(([key]) => key === run.stage?.key);

  // ---- Month-over-month trend chips (vs latest earlier run) ----
  const prevShort = run.prev
    ? (() => { const [y, m] = run.prev.period.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'short' }); })()
    : '';
  const trendChip = (cur: number, prevV: number | undefined, invert = false) => {
    if (!run.prev || prevV == null || prevV === 0) return null;
    const d = cur - prevV;
    if (Math.abs(d) < 1) return <span className="trend-chip trend-flat">— same as {prevShort}</span>;
    const pct = Math.abs((d / prevV) * 100);
    const up = d > 0;
    const good = invert ? !up : up;
    return (
      <span className={`trend-chip ${good ? 'trend-good' : 'trend-bad'}`}
        title={`${up ? '+' : '−'}${formatINR(Math.abs(d))} vs ${prevShort} (${formatINR(prevV)})`}>
        {up ? '▲' : '▼'} {pct >= 10 ? Math.round(pct) : pct.toFixed(1)}% vs {prevShort}
      </span>
    );
  };

  // ---- Payout composition: where the gross goes ----
  const compSum = (f: string) => run.entries.reduce((s: number, e: any) => s + (e[f] || 0), 0);
  const otherDeductions = run.entries.reduce((s: number, e: any) =>
    s + (e.lines || []).filter((l: any) => l.type === 'DEDUCTION').reduce((t: number, l: any) => t + l.amount, 0), 0);
  // tone maps to a .pr-tone-* fill in payroll-runs.css
  const segments = [
    { label: 'Net pay', value: t.net, tone: 'net' },
    { label: 'PF', value: compSum('pfEmployee'), tone: 'pf' },
    { label: 'ESI', value: compSum('esiEmployee'), tone: 'esi' },
    { label: 'Advance', value: compSum('salaryAdvance'), tone: 'advance' },
    { label: 'TDS', value: compSum('tds'), tone: 'tds' },
    { label: 'Professional Tax', value: compSum('professionalTax'), tone: 'pt' },
    { label: 'LWF', value: compSum('lwfEmployee'), tone: 'lwf' },
    { label: 'Loans', value: compSum('loanDeduction'), tone: 'loans' },
    { label: 'Other deductions', value: otherDeductions, tone: 'other' },
  ].filter(s => s.value > 0.5);
  const netShare = t.gross > 0 ? (t.net / t.gross) * 100 : 0;

  return (
    <>
      <PageHeader
        title={monthLabel(run.period)}
        crumbs={<span className="pr-crumbs"><BackButton /><Link to="/payroll">Payroll runs</Link><span className="sep">/</span>{monthLabel(run.period)}</span>}
        badge={<StatusBadge status={run.status === 'FINALIZED' ? 'finalized' : 'draft'} />}
        subtitle={`${t.employees} employee${t.employees === 1 ? '' : 's'} · ${run.totalWorkingDays} working days · FY ${run.financialYear} · ${t.pfCount} PF · ${t.esiCount} ESI${run.notes ? ` · ${run.notes}` : ''}`}
        actions={
          <>
            {!isDraft && (
              <span className={`badge ${run.releasedAt ? 'badge-success' : 'badge-neutral'}`}
                title={run.releasedAt ? 'Employees can see this month\'s payslip in My Pay' : 'Employees cannot see this month\'s payslip yet'}>
                {run.releasedAt ? 'Released to employees' : 'Not released'}
              </span>
            )}
            <Menu label="Reports" wide>
              <div className="menu-heading">Reports for {monthLabel(run.period)}</div>
              {RUN_REPORTS.map(([kind, label]) => (
                <Link key={kind} to={`/payroll/runs/${run.id}/reports/${kind}`} className="menu-item" role="menuitem">{label}</Link>
              ))}
              <div className="menu-heading">Downloads</div>
              <button className="menu-item" role="menuitem" onClick={handleExport}>Salary register (Excel)</button>
              <button className="menu-item" role="menuitem" onClick={() => downloadFile('pf-ecr')}>PF ECR file</button>
              <button className="menu-item" role="menuitem" onClick={() => downloadFile('esi-upload')}>ESI sheet</button>
              <button className="menu-item" role="menuitem" onClick={() => saveFile(`/payroll/runs/${run.id}/journal-voucher/file`, { format: 'xlsx' })}>Journal voucher (Excel)</button>
              <button className="menu-item" role="menuitem" onClick={() => saveFile(`/payroll/runs/${run.id}/journal-voucher/file`, { format: 'csv' })}>Journal voucher (CSV)</button>
              {!isDraft && (
                <>
                  <div className="menu-heading">Payslips</div>
                  <Link to={`/payroll/runs/${run.id}/email`} className="menu-item" role="menuitem">Email payslips</Link>
                </>
              )}
            </Menu>
            <ButtonLink to={`/payroll/runs/${run.id}/payslips`} icon="receipt">
              All payslips
            </ButtonLink>
            {isDraft ? (
              <>
                {canEdit && (
                  <Button icon="calendar" onClick={() => setAttModal(true)}>
                    Import attendance
                  </Button>
                )}
                {canEdit && (
                  <Button title="Change the working days for everyone in this run"
                    onClick={() => { setRunDays(String(run.monthDays)); setDaysError(''); setDaysModal(true); }}>
                    Working days
                  </Button>
                )}
                <Button onClick={() => act(() => payrollAPI.recalculateRun(run.id))}>
                  Recalculate
                </Button>
                {canEdit ? (
                  <Button title="Freeze attendance and one-offs while the month is reviewed"
                    onClick={() => act(() => payrollAPI.lockInputs(run.id), 'Inputs locked. Attendance and one-offs cannot be edited until unlocked.')}>
                    Lock inputs
                  </Button>
                ) : (
                  <Button onClick={() => act(() => payrollAPI.unlockInputs(run.id), 'Inputs unlocked.')}>
                    Unlock inputs
                  </Button>
                )}
                <Button variant="danger" onClick={handleDeleteRun}>Delete</Button>
                <Button variant="accent" icon="checkCircle" disabled={blocking.length > 0}
                  title={blocking.length ? 'Fix the items marked below first' : undefined}
                  onClick={async () => await confirmDialog('Finalize this run? Entries lock until reopened.')
                    && act(async () => {
                      const res = await payrollAPI.finalizeRun(run.id);
                      return { data: { message: [
                        res.data.nextRun ? `Run finalized. ${monthLabel(res.data.nextRun.period)} has been opened as a draft.` : 'Run finalized.',
                        releaseMailNote(res.data.releaseMail),
                      ].filter(Boolean).join(' ') } };
                    })}>
                  Finalize
                </Button>
              </>
            ) : (
              <>
                <Button icon="history"
                  onClick={async () => await confirmDialog({
                    title: `Reopen ${monthLabel(run.period)}?`,
                    message: 'The run goes back to draft so its entries can be edited. Payslips are withdrawn from employees and loan instalments posted for the month are reversed until it is finalized again.',
                    confirmLabel: 'Reopen',
                  }) && act(() => payrollAPI.reopenRun(run.id), 'Run reopened for edits.')}>
                  Reopen
                </Button>
                {run.releasedAt ? (
                  <Button onClick={() => act(() => payrollAPI.holdRun(run.id), 'Payslips withdrawn from employees.')}>
                    Withdraw payslips
                  </Button>
                ) : (
                  <Button variant="accent"
                    onClick={() => act(async () => {
                      const res = await payrollAPI.releaseRun(run.id);
                      return { data: { message: ['Payslips released. Employees can now see them in My Pay.', releaseMailNote(res.data.releaseMail)].filter(Boolean).join(' ') } };
                    })}>
                    Release payslips
                  </Button>
                )}
                {/* One accent per view: release first, then payout */}
                <ButtonLink to={`/payroll/runs/${run.id}/payout`} icon="banknote"
                  variant={run.releasedAt ? 'accent' : 'secondary'}>Payout</ButtonLink>
              </>
            )}
          </>
        }
      />

      <ErrorAlert message={error} onDismiss={() => setError('')} />
      <SuccessAlert message={success} onDismiss={() => setSuccess('')} />

      {run.stage && (
        <div className="stage-steps" aria-label={`Stage: ${run.stage.label}`}>
          {STAGES.filter(([key]) => key !== 'INPUTS_OPEN' || stageIndex === 0).map(([key, label]) => {
            const index = STAGES.findIndex(s => s[0] === key);
            const done = key === 'RELEASED' ? run.stage.released : key === 'PAID' ? run.stage.paid : index <= stageIndex;
            return (
              <span key={key} className={`stage-step${done ? ' done' : ''}${key === run.stage.key ? ' current' : ''}`}>
                <span className="stage-dot">{done ? '✓' : ''}</span>
                {label}
                {key === 'PAID' && run.stage.finalized && run.stage.payable > 0 && (
                  <span className="text-muted"> {run.stage.paidCount}/{run.stage.payable}</span>
                )}
              </span>
            );
          })}
          {run.stage.heldCount > 0 && <span className="badge badge-warning">{run.stage.heldCount} on hold</span>}
          {run.inputCutoff && canEdit && (
            <span className="text-muted" title="Set in Payroll Settings → Salary & statutory rates → Payroll inputs">
              Inputs lock on their own after {new Date(`${run.inputCutoff}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
            </span>
          )}
        </div>
      )}

      {blocking.length > 0 && (
        <div className="alert alert-error pr-alert-top">
          <Icon name="shield" size={16} className="pr-alert-icon" />
          <div className="pr-grow">
            <strong>Fix before finalizing</strong>
            <ul className="pr-check-list">
              {blocking.map((c: any) => (
                <li key={`${c.entryId}-${c.code}`}><strong>{c.personName}</strong> — {c.message}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {warnings.length > 0 && (
        <details className="alert alert-warning alert-details" open={isDraft}>
          <summary>
            <Icon name="alert" size={16} className="pr-alert-icon" />
            <strong>{isDraft ? 'Check before finalizing' : 'Worth checking'}</strong>
            <span className="alert-count">{warnings.length} {warnings.length === 1 ? 'item' : 'items'}</span>
          </summary>
          <div>
            <ul className="pr-check-list pr-check-list-indent">
              {warnings.filter((c: any) => !GROUPED_CHECKS[c.code]).map((c: any) => (
                <li key={`${c.entryId}-${c.personName}-${c.code}`}><strong>{c.personName}</strong> — {c.message}</li>
              ))}
              {/* One line per kind for checks that repeat across many employees */}
              {Object.entries(GROUPED_CHECKS).map(([code, text]) => {
                const names = warnings.filter((c: any) => c.code === code).map((c: any) => c.personName);
                return names.length > 0 && (
                  <li key={code}><strong>{names.length}</strong> {text}: {names.join(', ')}.</li>
                );
              })}
            </ul>
          </div>
        </details>
      )}

      <KpiGrid columns={5}>
        <KpiTile label="Gross" value={<>{formatINR(t.gross)}{trendChip(t.gross, run.prev?.totals?.gross)}</>}
          sub={`Before deductions · ${t.employees} employee${t.employees === 1 ? '' : 's'}`} />
        <KpiTile label="Deductions" value={<>{formatINR(t.deductions)}{trendChip(t.deductions, run.prev?.totals?.deductions, true)}</>}
          sub="ESI · PF · TDS · advances · other" />
        <KpiTile label="Net payable" tone="primary" value={<>{formatINR(t.net)}{trendChip(t.net, run.prev?.totals?.net)}</>}
          sub={t.gross > 0 ? `${netShare.toFixed(1)}% of gross reaches employees` : 'Nothing computed yet'} />
        <KpiTile label="Employer cost" value={<>{formatINR(employerCost)}{trendChip(employerCost, run.prev?.totals ? (run.prev.totals.ctc > 0 ? run.prev.totals.ctc : run.prev.totals.gross + (run.prev.totals.employerContributions || 0)) : undefined)}</>}
          sub={t.employerContributions > 0 ? `incl. ${formatINR(t.employerContributions)} employer PF, ESI and the like` : 'Gross plus employer contributions'} />
        <KpiTile label="Payslips"
          value={run.releasedAt ? `${t.employees} / ${t.employees}` : `0 / ${t.employees}`}
          sub={run.releasedAt ? `Released to employees on ${formatDate(run.releasedAt)}` : isDraft ? 'Release after finalizing' : 'Finalized, not yet released'} />
      </KpiGrid>

      {comparison && (
        <FactStrip title={`Compared with ${monthLabel(run.prev.period)}`}
          action={comparison.changed > 0 && (
            <button type="button" className="link-btn" onClick={() => setChangedOnly(v => !v)}>
              {changedOnly ? 'Show all rows' : 'Show changed rows only'}
            </button>
          )}>
          <span>
            Net <strong className={comparison.netDelta >= 0 ? 'text-success' : 'text-danger'}>
              {comparison.netDelta >= 0 ? '+' : '−'}{formatINR(Math.abs(comparison.netDelta))}
            </strong> · {comparison.employeesBefore} → {comparison.employeesNow} employees
          </span>
          <span>
            <strong>{comparison.changed} changed</strong>{comparison.changed > 0 ? `: ${describeChanges(comparison.counts)}` : ''}
          </span>
        </FactStrip>
      )}

      {t.gross > 0 && segments.length > 1 && (
        <div className="card payout-card">
          <div className="payout-head">
            <h3>Where the gross goes</h3>
            <span className="text-sm-muted">
              {formatINR(t.gross)} gross{run.prev ? ` · compared with ${monthLabel(run.prev.period)}` : ''}
            </span>
          </div>
          <div className="payout-bar" role="img"
            aria-label={segments.map(s => `${s.label} ${formatINR(s.value)}`).join(', ')}>
            {segments.map(s => (
              <span key={s.label} className={`payout-seg pr-tone-${s.tone}`}
                // width is the segment's share of gross (data-driven)
                style={{ width: `${(s.value / t.gross) * 100}%` }}
                title={`${s.label} — ${formatINR(s.value)} (${((s.value / t.gross) * 100).toFixed(1)}%)`} />
            ))}
          </div>
          <div className="payout-legend">
            {segments.map(s => (
              <span key={s.label} className="payout-key">
                <span className={`payout-dot pr-tone-${s.tone}`} />
                {s.label}
                <strong className="num">{formatINR(s.value)}</strong>
                <span className="text-muted">
                  ({(s.value / t.gross) * 100 < 0.1 ? '<0.1' : ((s.value / t.gross) * 100).toFixed(1)}%)
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {claims?.claims.length > 0 && (
        <div className="card mb-24">
          <div className="card-header">
            <div>
              <h3>Expense claims</h3>
              <span className="text-sm-muted">
                {canEdit
                  ? 'Approved claims can be paid with this month\'s salary: untaxed, shown separately on the payslip, and added to the transfer.'
                  : `${formatINR(claims.attachedTotal)} of claims ${isDraft ? 'will be' : 'were'} paid with this month's salary.`}
              </span>
            </div>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Claim</th><th>Employee</th><th className="num">Amount</th><th>With this salary</th><th /></tr></thead>
              <tbody>
                {claims.claims.filter((c: any) => canEdit || c.attached).map((c: any) => (
                  <tr key={c.id}>
                    <td><span className="pr-strong num">{c.reportNumber}</span><div className="pr-sub">{c.title}</div></td>
                    <td>{c.person.name}</td>
                    <td className="num">{formatINR(c.amount)}</td>
                    <td><span className={`badge ${c.attached ? 'badge-success' : 'badge-neutral'}`}>{c.attached ? 'Yes' : 'No'}</span></td>
                    <td>
                      <div className="row-actions">
                        {canEdit && (
                          <Button size="sm"
                            onClick={() => act(() => payrollAPI.setRunClaim(run.id, c.id, !c.attached),
                              c.attached ? `${c.reportNumber} removed from this salary.` : `${c.reportNumber} will be paid with this salary.`)}>
                            {c.attached ? 'Remove' : 'Pay with salary'}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <TableCard
        title="Salary register"
        toolbar={
          <>
            <span className="spacer" />
            {departments.length > 1 && (
              <>
                <label className="tool-label" htmlFor="reg-dept">Department</label>
                <select id="reg-dept" className="select" value={dept} onChange={e => setDept(e.target.value)}>
                  <option value="">All departments</option>
                  {departments.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              </>
            )}
            <label className="tool-label" htmlFor="reg-order">Order</label>
            <select id="reg-order" className="select" value={order} onChange={e => setOrder(e.target.value as RegisterOrder)}>
              {REGISTER_ORDERS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <SortChip active={grouped} icon={KitIcon.group} onClick={() => setGrouped(g => !g)}>Group by designation</SortChip>
            {hasPrevRun && (
              <SortChip active={changedOnly} onClick={() => setChangedOnly(v => !v)}>Changed only</SortChip>
            )}
          </>
        }
        footer={
          <>
            <span>
              {visibleEntries.length === entries.length ? `${entries.length} employee${entries.length === 1 ? '' : 's'}` : `${visibleEntries.length} of ${entries.length} employees`}
              {' · '}{grouped ? `grouped by designation, ${order === 'desig' ? 'longest serving first within each group' : `${orderLabel} within each group`}` : orderLabel}
              {dept ? ` · ${dept}` : ''}{changedOnly ? ' · changed rows only' : ''}
            </span>
            <span>
              {canEdit ? 'Click Edit to adjust attendance and one-offs; the row recomputes instantly.'
                : isDraft ? 'Inputs are locked. Unlock to edit.' : 'Finalized. Reopen to edit.'}
            </span>
          </>
        }>
        <table className="table">
          <thead>
            <tr>
              <th className="pr-col-employee">Employee</th>
              <th>Joined</th>
              <th className="num">Pay days</th>
              <th className="num">Package</th>
              <th className="num">Gross</th>
              <th className="num">PF</th>
              <th className="num">ESI</th>
              <th className="num">TDS</th>
              <th className="num">Advance</th>
              <th className="num">Deductions</th>
              <th className="num">Net payable</th>
              <th>Change</th>
              <th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {registerRows.map(r => (r.kind === 'group'
              ? <GroupRow key={r.key} label={r.label} count={r.count} colSpan={registerCols} />
              : (() => {
                const e = r.entry;
                return (
                  <tr key={r.key}>
                    <td>
                      <span className="pr-strong">{e.person.name}</span>
                      {e.payStatus === 'HOLD' && (
                        <span className="badge badge-warning pr-badge-gap" title={e.holdReason}>On hold</span>
                      )}
                      {e.paidOn && <span className="badge badge-success pr-badge-gap">Paid</span>}
                      <div className="pr-sub">
                        {[e.person.employeeNo, grouped ? null : e.person.designation].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </td>
                    <td className="pr-nowrap">{e.person.joinDate ? formatDate(e.person.joinDate) : '—'}</td>
                    <td className={`num${e.lopDays > 0 ? ' pay-days-short' : ''}`}>
                      {e.payDays} / {e.totalWorkingDays}
                    </td>
                    <td className="num text-muted">{formatINR(e.monthlyPackage)}</td>
                    <td className="num">{formatINR(e.grossSalary)}</td>
                    <td className="num text-muted">{e.pfEmployee ? formatINR(e.pfEmployee) : '—'}</td>
                    <td className="num text-muted">{e.esiEmployee ? formatINR(e.esiEmployee) : '—'}</td>
                    <td className="num text-muted">{e.tds ? formatINR(e.tds) : '—'}</td>
                    <td className={`num${e.salaryAdvance ? ' text-danger' : ' text-muted'}`}>{e.salaryAdvance ? formatINR(e.salaryAdvance) : '—'}</td>
                    <td className="num text-warning">{formatINR(e.totalDeductions)}</td>
                    <td className={`num pr-net${e.netPayable < 0 ? ' text-danger' : ''}`}>
                      {formatINR(e.netPayable)}
                      {e.reimbursement > 0 && (
                        <div className="pr-sub">+ {formatINR(e.reimbursement)} claims</div>
                      )}
                    </td>
                    <td><ChangePills pills={pillsOf(e)} /></td>
                    <td>
                      <div className="row-actions">
                        <ButtonLink to={`/payroll/payslips/${e.id}`} size="sm">Payslip</ButtonLink>
                        {canEdit && (
                          <Button size="sm" onClick={() => openEntry(e)}>Edit</Button>
                        )}
                        {e.payStatus === 'HOLD' ? (
                          <Button size="sm"
                            onClick={() => act(() => payrollAPI.releaseSalary(e.id), `${e.person.name}'s salary is released for payment.`)}>
                            Release
                          </Button>
                        ) : !e.paidOn && !e.payoutBatchId && (
                          <Button variant="ghost" size="sm" title="Compute the salary but do not pay it yet"
                            onClick={() => { setHoldReason(''); setHoldModal(e); }}>
                            Hold
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })()))}
            {registerRows.length === 0 && (
              <tr>
                <td colSpan={registerCols}>
                  <EmptyState icon="▦" title={changedOnly ? 'No changed rows' : dept ? `Nobody in ${dept}` : 'No entries in this run'}
                    message={changedOnly ? 'Every row matches last month.' : dept ? 'Pick another department.' : 'Recalculate to add the active employees.'} />
                </td>
              </tr>
            )}
            {visibleEntries.length > 0 && (
              <tr className="total-row">
                <td colSpan={3}>Total · {visibleTotals.employees} employee{visibleTotals.employees === 1 ? '' : 's'}</td>
                <td className="num">{formatINR(visibleTotals.monthlyPackage)}</td>
                <td className="num">{formatINR(visibleTotals.gross)}</td>
                <td className="num">{visibleTotals.pf ? formatINR(visibleTotals.pf) : '—'}</td>
                <td className="num">{visibleTotals.esi ? formatINR(visibleTotals.esi) : '—'}</td>
                <td className="num">{visibleTotals.tds ? formatINR(visibleTotals.tds) : '—'}</td>
                <td className="num">{visibleTotals.advance ? formatINR(visibleTotals.advance) : '—'}</td>
                <td className="num">{formatINR(visibleTotals.deductions)}</td>
                <td className="num">{formatINR(visibleTotals.net)}</td>
                <td colSpan={2} />
              </tr>
            )}
          </tbody>
        </table>
      </TableCard>

      {isDraft ? (
        <Notice tone="warning"
          action={comparison && comparison.changed > 0 && (
            <button type="button" className="link-btn" onClick={() => { setChangedOnly(true); document.getElementById('reg-order')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }}>
              Review changed rows
            </button>
          )}>
          Finalizing locks every figure and snapshots each monthly package.
          {comparison && (comparison.counts.advance > 0 || comparison.counts.lop > 0) && (
            <> {[comparison.counts.advance > 0 ? `${comparison.counts.advance} row${comparison.counts.advance === 1 ? ' has' : 's have'} an advance recovery` : '',
              comparison.counts.lop > 0 ? `${comparison.counts.lop} ${comparison.counts.lop === 1 ? 'has' : 'have'} loss of pay` : ''].filter(Boolean).join(' and ')}; confirm they are intended before locking.</>
          )}
          {blocking.length > 0 && <> {blocking.length} item{blocking.length === 1 ? '' : 's'} marked above must be fixed first.</>}
        </Notice>
      ) : (
        <Notice tone="success">
          Finalized{run.finalizedAt ? ` on ${formatDate(run.finalizedAt)}` : ''}. Every figure and monthly package is locked; reopen the run to change anything.
          {run.releasedAt ? ` Payslips have been visible to employees since ${formatDate(run.releasedAt)}.` : ' Payslips are not released to employees yet.'}
        </Notice>
      )}

      {/* Entry edit modal */}
      <Modal size="lg" title={entryModal ? `${entryModal.person.name} — ${monthLabel(run.period)}` : ''}
        open={Boolean(entryModal)} onClose={() => setEntryModal(null)}>
        {entryModal && (
          <form onSubmit={handleSaveEntry}>
            <div className="form-section">
              <div className="form-section-title"><span className="step-dot">1</span> Attendance</div>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="ent-working-days">Working days</label>
                  <input id="ent-working-days" className="input" type="number" min={1} max={31} value={form.totalWorkingDays}
                    onChange={e => setForm({ ...form, totalWorkingDays: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="ent-leave-days">Leave days</label>
                  <input id="ent-leave-days" className="input" type="number" min={0} step="0.5" value={form.empLeaveDays}
                    onChange={e => setForm({ ...form, empLeaveDays: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="ent-lop-days">LOP days</label>
                  <input id="ent-lop-days" className="input" type="number" min={0} max={Number(form.totalWorkingDays) || undefined} step="0.5" value={form.lopDays}
                    onChange={e => setForm({ ...form, lopDays: e.target.value })} />
                  <span className="hint">Loss of pay — reduces the basic proportionally.</span>
                </div>
              </div>
            </div>

            <div className="form-section">
              <div className="form-section-title"><span className="step-dot">2</span> One-offs</div>
              <div className="form-grid">
                {[
                  ['internetAllowance', 'Internet allowance'],
                  ['salaryArrearAllowance', 'Salary arrear'],
                  ['salaryAdvance', 'Salary advance (deduct)'],
                  ['tds', run.tdsAuto ? `TDS — ${entryModal.tdsOverridden ? 'entered by hand' : 'computed'}` : 'TDS (deduct)'],
                ].map(([k, label]) => (
                  <div key={k} className="field">
                    <label htmlFor={`ent-${k}`}>{label}</label>
                    <div className="input-unit"><span className="unit">₹</span>
                      <input id={`ent-${k}`} className="input" type="number" min={0} step="0.01" value={form[k]}
                        onChange={e => setForm({ ...form, [k]: e.target.value, ...(k === 'tds' ? { tdsTouched: true } : {}) })} />
                    </div>
                    {k === 'tds' && run.tdsAuto && (
                      <span className="hint">
                        Worked out from the year's income. Type an amount to override it; clear the box to go back.{' '}
                        <Link to={`/payroll/reports/tax-statement?fy=${run.period.slice(5) >= '04' ? run.period.slice(0, 4) : Number(run.period.slice(0, 4)) - 1}&personId=${entryModal.person.id}`}>See the working</Link>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {entryModal.loanDeduction > 0 && (
              <div className="alert alert-warning">
                <Icon name="banknote" size={16} className="pr-alert-icon" />
                <span>
                  A loan instalment of <strong>{formatINR(entryModal.loanDeduction)}</strong> is deducted this month.
                  To skip or change it, open the loan from the <Link to="/payroll/loans">Loans</Link> page.
                </span>
              </div>
            )}

            <div className="form-section">
              <div className="form-section-title"><span className="step-dot">3</span> Other earnings &amp; deductions</div>
              {(entryModal.lines || []).filter((l: any) => l.source).map((l: any) => (
                <div key={l.componentId} className="line-row pr-line-fixed">
                  <span>{l.name} <span className="text-muted">({l.type === 'DEDUCTION' ? 'deduction' : 'earning'})</span></span>
                  <strong className="num">{formatINR(l.amount)}</strong>
                  <Link to={l.source === 'ARREAR' ? '/payroll/adjustments' : '/payroll/adjustments?tab=settlements'}
                    className="pr-sub">
                    from {l.source === 'ARREAR' ? 'arrears' : 'the final settlement'}
                  </Link>
                </div>
              ))}
              {(form.lines || []).map((line: any, i: number) => {
                const taken = new Set([
                  ...(form.lines || []).map((l: any) => l.componentId),
                  ...(entryModal.lines || []).filter((l: any) => l.source).map((l: any) => l.componentId),
                ]);
                const setLine = (patch: any) => setForm({
                  ...form, lines: form.lines.map((l: any, j: number) => (j === i ? { ...l, ...patch } : l)),
                });
                return (
                  <div key={i} className="line-row">
                    <select className="select" aria-label="Component" value={line.componentId}
                      onChange={e => setLine({ componentId: e.target.value })}>
                      <option value="">Pick a component…</option>
                      {['EARNING', 'DEDUCTION'].map(type => (
                        <optgroup key={type} label={type === 'EARNING' ? 'Earnings' : 'Deductions'}>
                          {components
                            .filter(c => c.type === type && (c.isActive || c.id === line.componentId)
                              && (c.id === line.componentId || !taken.has(c.id)))
                            .map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </optgroup>
                      ))}
                    </select>
                    <div className="input-unit"><span className="unit">₹</span>
                      <input className="input" type="number" min={0} step="0.01" aria-label="Amount" value={line.amount}
                        onChange={e => setLine({ amount: e.target.value })} />
                    </div>
                    <Button variant="ghost" size="sm" aria-label="Remove line"
                      onClick={() => setForm({ ...form, lines: form.lines.filter((_: any, j: number) => j !== i) })}>
                      ✕
                    </Button>
                  </div>
                );
              })}
              <Button size="sm" icon="plus"
                onClick={() => setForm({ ...form, lines: [...(form.lines || []), { componentId: '', amount: '' }] })}>
                Add line
              </Button>
              <span className="hint pr-hint-block">
                Bonus, incentive, other deduction and the like. PF and ESI are not calculated on these.
              </span>
            </div>

            <div className="form-section">
              <div className="form-section-title"><span className="step-dot">4</span> Overrides</div>
              <div className="form-grid pr-mb-12">
                <div className="field">
                  <label htmlFor="ent-package">Monthly package (snapshot)</label>
                  <div className="input-unit"><span className="unit">₹</span>
                    <input id="ent-package" className="input" type="number" min={0} step="0.01" value={form.monthlyPackage}
                      onChange={e => setForm({ ...form, monthlyPackage: e.target.value })} />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="ent-pt">Professional Tax{entryModal.ptOverridden ? ' (entered by hand)' : ''}</label>
                  <div className="input-unit"><span className="unit">₹</span>
                    <input id="ent-pt" className="input" type="number" min={0} step="0.01" value={form.professionalTax}
                      onChange={e => setForm({ ...form, professionalTax: e.target.value, ptTouched: true })} />
                  </div>
                  <span className="hint">Worked out from the state policy. Type an amount to override it; clear the box to go back.</span>
                </div>
                <div className="field">
                  <label htmlFor="ent-remarks">Remarks</label>
                  <input id="ent-remarks" className="input" value={form.remarks || ''}
                    onChange={e => setForm({ ...form, remarks: e.target.value })} />
                </div>
              </div>
              <div className="cluster pr-gap-20">
                <label className="checkbox-field">
                  <input type="checkbox" checked={form.isPfApplicable}
                    onChange={e => setForm({ ...form, isPfApplicable: e.target.checked })} />
                  PF applicable
                </label>
                <label className="checkbox-field">
                  <input type="checkbox" checked={form.isEsiEligible}
                    onChange={e => setForm({ ...form, isEsiEligible: e.target.checked })} />
                  ESI eligible
                </label>
              </div>
            </div>

            <div className="form-actions pr-actions-between">
              <Button variant="danger"
                onClick={async () => await confirmDialog(`Remove ${entryModal.person.name} from this run?`)
                  && act(() => payrollAPI.removeEntry(entryModal.id)).then(() => setEntryModal(null))}>
                Remove from run
              </Button>
              <div className="cluster pr-gap-10">
                <Button variant="ghost" onClick={() => setEntryModal(null)}>Cancel</Button>
                <Button type="submit" variant="primary" loading={saving}>
                  {saving ? 'Saving…' : 'Save and recompute'}
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>

      {/* Hold a salary */}
      <Modal title={holdModal ? `Hold salary — ${holdModal.person.name}` : ''} open={Boolean(holdModal)}
        onClose={() => setHoldModal(null)}>
        {holdModal && (
          <form onSubmit={handleHold}>
            <p className="modal-lede">
              The salary of {formatINR(holdModal.netPayable)} stays on the register and in the statutory returns,
              but is left out of payment batches and hidden from the employee until you release it.
            </p>
            <div className="field pr-mb-16">
              <label>Reason *</label>
              <ListSelect listType="HOLD_REASON" required autoFocus value={holdReason} onChange={setHoldReason} placeholder="Pick a reason" />
            </div>
            <div className="form-actions">
              <Button variant="ghost" onClick={() => setHoldModal(null)}>Cancel</Button>
              <Button type="submit" variant="primary">Hold salary</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Working days for the whole run */}
      <Modal title={`Working days — ${monthLabel(run.period)}`} open={daysModal} onClose={() => setDaysModal(false)}>
        <form onSubmit={handleWorkingDays}>
          <p className="modal-lede">
            Sets the same working days for all {t.employees} employees and recalculates their pay.
            Leave, LOP and one-offs stay as they are.
          </p>
          {daysError && <ErrorAlert message={daysError} />}
          <div className="field pr-mb-16">
            <label htmlFor="run-working-days">Working days *</label>
            <input id="run-working-days" className="input" type="number" min={1} max={run.monthDays} step={1} required autoFocus
              value={runDays} onChange={e => setRunDays(e.target.value)} />
            <span className="hint">{monthLabel(run.period)} has {run.monthDays} days. Most of this run is on {run.totalWorkingDays} now.</span>
          </div>
          <div className="form-actions">
            <Button variant="ghost" onClick={() => setDaysModal(false)}>Cancel</Button>
            <Button type="submit" variant="primary" loading={saving}>{saving ? 'Recalculating…' : 'Set for everyone'}</Button>
          </div>
        </form>
      </Modal>

      {/* Attendance import */}
      <Modal title={`Import attendance — ${monthLabel(run.period)}`} open={attModal}
        onClose={() => { setAttModal(false); setAttResult(null); }}>
        <p className="modal-lede">
          Download the template (prefilled with this run's current values), fill in
          <strong> Leave Days, LOP Days, Working Days, Advance, TDS</strong> in Excel,
          then upload it back. Every touched row is recalculated by the salary engine.
        </p>
        <div className="cluster pr-gap-10 mb-14">
          <Button onClick={downloadAttTemplate}>
            Download template
          </Button>
          <label className="btn btn-secondary">
            {attFileName || 'Choose filled file…'}
            <input type="file" accept=".xlsx" onChange={handleAttFile} hidden />
          </label>
        </div>
        <div className="cluster pr-gap-10 pr-mb-12">
          <Button disabled={!attFile} loading={attBusy}
            onClick={() => runAttImport(true)}>
            {attBusy ? 'Working…' : 'Preview'}
          </Button>
          <Button variant="primary" disabled={!attFile} loading={attBusy}
            onClick={() => runAttImport(false)}>
            {attBusy ? 'Working…' : 'Import now'}
          </Button>
        </div>
        {attResult && (
          <>
            <p className="pr-result-line">
              {attResult.dryRun ? 'Preview' : 'Imported'}: {attResult.summary.updated} to update
              · {attResult.summary.skipped} unchanged · {attResult.summary.errors} errors
            </p>
            <div className="table-wrap pr-scroll-260">
              <table className="table">
                <thead>
                  <tr><th>Employee</th><th>Action</th><th className="num">Leave</th><th className="num">LOP</th><th className="num">New net</th></tr>
                </thead>
                <tbody>
                  {attResult.results.map((r: any) => (
                    <tr key={r.row}>
                      <td className="pr-strong">{r.name}</td>
                      <td>
                        <span className={`badge ${String(r.action).startsWith('error') ? 'badge-danger' : String(r.action).startsWith('skip') ? 'badge-neutral' : 'badge-success'}`}>
                          {r.action}
                        </span>
                      </td>
                      <td className="num">{r.leave ?? '—'}</td>
                      <td className="num">{r.lop ?? '—'}</td>
                      <td className="num">{r.net != null ? formatINR(r.net) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Modal>
    </>
  );
}
