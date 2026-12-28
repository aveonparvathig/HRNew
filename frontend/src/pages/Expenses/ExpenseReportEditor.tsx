import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { expensesAPI } from '../../api/expenses';
import {
  PageHeader, StatCard, EmptyState, LoadingBlock, ErrorAlert, Modal, BackButton, SuccessAlert,
} from '../../components/ui';
import { Button, ButtonLink } from '../../components/Button';
import { Icon } from '../../components/Layout/nav';
import { preprocessImage, ocrImage, parseReceipt } from '../../utils/ocr';
import { formatDate } from '../../utils/format';
import { MAX_RECEIPT_BYTES, errorText, listOf, money, readAsDataUri } from '../../utils/expense';
import BulkExpenseGrid from './BulkExpenseGrid';
import ExpenseLineForm from './ExpenseLineForm';
import ReceiptPreview from './ReceiptPreview';
import ReportFormModal from './ReportFormModal';
import { EXPENSE_STATUS_TONES } from './ExpensesList';
import { confirmDialog } from '../../components/feedback';

const ACTION_LABELS: Record<string, { label: string; icon?: string; danger?: boolean; confirm?: string }> = {
  submit: { label: 'Submit', icon: 'send' },
  approve: { label: 'Approve', icon: 'checkCircle' },
  reject: { label: 'Reject', danger: true },
  reimburse: { label: 'Mark reimbursed', icon: 'banknote', confirm: 'Mark this report as reimbursed?' },
};

// Distance, client, bill and GST, under the description
const lineExtras = (l: any) => [
  l.distanceKm ? `${l.distanceKm} km at ${money(l.ratePerKm)}` : '',
  l.client?.name || '',
  l.billNumber ? `Bill ${l.billNumber}` : '',
  l.gstin ? `GSTIN ${l.gstin}` : '',
  l.gstAmount ? `GST ${money(l.gstAmount)}` : '',
].filter(Boolean).join(' · ');

interface OcrJob {
  id: number;
  name: string;
  status: 'preprocessing' | 'recognizing' | 'done' | 'error';
  progress: number;
  message?: string;
}

export default function ExpenseReportEditor() {
  const { reportId } = useParams<{ reportId: string }>();
  const navigate = useNavigate();
  const [report, setReport] = useState<any>(null);
  const [meta, setMeta] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [params, setParams] = useSearchParams();
  // line: null = a new expense
  const [lineModal, setLineModal] = useState<{ open: boolean; line: any | null }>({ open: false, line: null });
  const [dialog, setDialog] = useState<'' | 'bulk' | 'details' | 'reject'>('');
  const [reason, setReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [receipt, setReceipt] = useState<{ dataUri: string; filename: string } | null>(null);
  const [jobs, setJobs] = useState<OcrJob[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const jobSeq = useRef(0);

  const fetchData = useCallback(async () => {
    try {
      const [detailRes, metaRes] = await Promise.all([
        expensesAPI.getReportDetail(reportId!),
        expensesAPI.getMeta(),
      ]);
      setReport(detailRes.data);
      setMeta(metaRes.data);
      setError('');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to load report');
    } finally {
      setLoading(false);
    }
  }, [reportId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Arriving from "Add expense" on the list: open the form straight away
  const wantsAdd = params.get('add') === '1';
  const canAdd = Boolean(report?.editable && meta);
  useEffect(() => {
    if (!wantsAdd || !canAdd) return;
    setLineModal({ open: true, line: null });
    setParams({}, { replace: true });
  }, [wantsAdd, canAdd, setParams]);

  // ---- OCR ingestion -----------------------------------------------------
  const processFiles = async (files: File[]) => {
    for (const file of files) {
      const isPdf = file.type === 'application/pdf';
      if (!isPdf && !file.type.startsWith('image/')) {
        setError(`${file.name}: add a photo or a PDF.`);
        continue;
      }
      if (isPdf && file.size > MAX_RECEIPT_BYTES) {
        setError(`${file.name}: the PDF must be under 8 MB.`);
        continue;
      }
      const jobId = ++jobSeq.current;
      const updateJob = (patch: Partial<OcrJob>) =>
        setJobs(js => js.map(j => (j.id === jobId ? { ...j, ...patch } : j)));
      setJobs(js => [...js, { id: jobId, name: file.name, status: 'preprocessing', progress: 0 }]);
      try {
        if (isPdf) {
          await expensesAPI.addLine(reportId!, { draft: true, receiptData: await readAsDataUri(file), receiptFilename: file.name });
          updateJob({ status: 'done', progress: 100, message: 'PDF attached. Edit the line to fill in its details' });
          fetchData();
          continue;
        }
        const { processed, original } = await preprocessImage(file);
        updateJob({ status: 'recognizing' });
        const { text } = await ocrImage(processed, pct => updateJob({ progress: pct }));
        const parsed = parseReceipt(text);
        await expensesAPI.addLine(reportId!, {
          // What could not be read is left empty and asked for before submitting
          draft: true,
          date: parsed.date,
          gstin: parsed.gstin,
          merchant: parsed.merchant,
          amount: parsed.amount,
          receiptData: original,
          receiptFilename: file.name,
          ocrText: text,
        });
        updateJob({
          status: 'done', progress: 100,
          message: `${parsed.merchant || 'receipt'} · ${parsed.amount ? money(parsed.amount) : 'amount not found, edit the line'}`,
        });
        fetchData();
      } catch (err: any) {
        updateJob({ status: 'error', message: err.response?.data?.error || err.message || 'OCR failed' });
      }
    }
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (report?.editable) processFiles(Array.from(e.dataTransfer.files));
  };

  // ---- Line CRUD ---------------------------------------------------------
  const openLine = (line: any | null) => setLineModal({ open: true, line });

  const handleDeleteLine = async (line: any) => {
    if (!await confirmDialog(`Remove this ${money(line.amount)} expense?`)) return;
    try {
      await expensesAPI.deleteLine(line.id);
      fetchData();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to remove line');
    }
  };

  const viewReceipt = async (line: any) => {
    try {
      const res = await expensesAPI.getReceipt(line.id);
      setReceipt(res.data);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to open receipt');
    }
  };

  const doAction = async (action: string) => {
    if (action === 'reject') { setReason(''); setDialog('reject'); return; }
    const cfg = ACTION_LABELS[action];
    if (cfg.confirm && !await confirmDialog(cfg.confirm)) return;
    try {
      const res = await expensesAPI.changeStatus(report.id, action);
      setSuccess(res.data.message);
      setError('');
      fetchData();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Action failed');
    }
  };

  const reject = async (e: React.FormEvent) => {
    e.preventDefault();
    setRejecting(true);
    try {
      const res = await expensesAPI.changeStatus(report.id, 'reject', reason.trim());
      setSuccess(res.data.message);
      setError('');
      fetchData();
    } catch (err) {
      setError(errorText(err, 'The report could not be rejected'));
    } finally {
      setRejecting(false);
      setDialog('');
    }
  };

  const handleDeleteReport = async () => {
    if (!await confirmDialog(`Delete ${report.reportNumber}?`)) return;
    try {
      await expensesAPI.deleteReport(report.id);
      navigate('/expenses');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to delete');
    }
  };

  if (loading) return <LoadingBlock label="Loading report…" />;
  if (!report || !meta) {
    return <EmptyState icon="⌯" title="Report not found"
      action={<ButtonLink to="/expenses">Back to expenses</ButtonLink>} />;
  }

  const catOf = (v: string) => meta.categories.find((c: any) => c.value === v);
  // One accent per view: the first forward action (submit / approve / reimburse).
  const accentAction = report.actions.find((a: string) => a !== 'reject');
  const pickFiles = () => fileRef.current?.click();

  return (
    <>
      <div className="breadcrumb"><BackButton />
        <Link to="/expenses">Expenses</Link>
        <span>/</span>
        <span>{report.reportNumber}</span>
      </div>

      <PageHeader
        title={report.title}
        subtitle={`${report.reportNumber} · ${report.person.name}${report.periodStart ? ` · ${formatDate(report.periodStart)} – ${report.periodEnd ? formatDate(report.periodEnd) : '…'}` : ''}`}
        actions={
          <>
            <span className={`badge ${EXPENSE_STATUS_TONES[report.status]}`}>{report.status.toLowerCase()}</span>
            <ButtonLink to={`/expenses/${report.id}/print`} icon="printer">Print report</ButtonLink>
            {report.editable && <Button icon="pen" onClick={() => setDialog('details')}>Edit details</Button>}
            {report.status === 'DRAFT' && (
              <Button variant="danger" onClick={handleDeleteReport}>Delete</Button>
            )}
            {report.actions.map((a: string) => {
              const cfg = ACTION_LABELS[a];
              return (
                <Button key={a} icon={cfg.icon}
                  variant={cfg.danger ? 'danger' : a === accentAction ? 'accent' : 'secondary'}
                  onClick={() => doAction(a)}>
                  {cfg.label}
                </Button>
              );
            })}
          </>
        }
      />

      <ErrorAlert message={error} onDismiss={() => setError('')} />
      <SuccessAlert message={success} onDismiss={() => setSuccess('')} />

      {report.businessPurpose && <p className="ef-purpose"><span className="re-strong">Purpose:</span> {report.businessPurpose}</p>}

      <div className="stat-grid">
        <StatCard label="Total spent" value={money(report.total)} icon="receipt" tone="primary" />
        <StatCard label="To reimburse" value={money(report.reimbursable)} icon="banknote" tone="success"
          sub={report.reimbursable !== report.total ? `${money(report.total - report.reimbursable)} paid by the company` : undefined} />
        <StatCard label="Expense lines" value={report.lines.length}
          sub={`${report.lines.filter((l: any) => l.hasReceipt).length} with receipts`} icon="layers" tone="info" />
      </div>

      {report.approvals?.length > 0 && (
        <div className="card card-pad mb-24">
          <div className="cluster between re-chain-head">
            <h3 className="re-card-title re-flush">Approval chain</h3>
            {report.canApproveNow && <span className="badge badge-warning">Awaiting your approval</span>}
          </div>
          <div className="approval-chain">
            {report.approvals.map((s: any) => {
              const state = s.decision === 'APPROVED' ? 'done' : s.decision === 'REJECTED' ? 'rejected'
                : (s.level === report.approvalLevel && report.status === 'SUBMITTED') ? 'current' : 'pending';
              return (
                <div key={s.level} className={`approval-step ${state}`}>
                  <span className="step-mark">{state === 'done' ? '✓' : state === 'rejected' ? '✗' : s.level}</span>
                  <div className="re-min0">
                    <div className="step-name">{s.approverName}</div>
                    <div className="step-sub">
                      {s.decision === 'APPROVED' ? `Approved${s.decidedAt ? ' · ' + formatDate(s.decidedAt) : ''}`
                        : s.decision === 'REJECTED' ? 'Rejected' : state === 'current' ? 'Awaiting' : 'Waiting'}
                      {s.note ? ` — ${s.note}` : ''}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* OCR drop zone */}
      {report.editable && (
        <div
          className={`card card-pad mb-24 re-dropzone${dragOver ? ' is-over' : ''}`}
          role="button"
          tabIndex={0}
          aria-label="Add receipt photos"
          onDragOver={e => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          onClick={pickFiles}
          onKeyDown={e => {
            if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pickFiles(); }
          }}
        >
          <Icon name="receipt" size={28} className="re-dropzone-icon" />
          <div className="re-strong">Drop receipts here, or click to choose</div>
          <div className="text-sm-muted re-dropzone-hint">
            Each photo or PDF becomes an expense. Photos are read for the amount, date and merchant.
          </div>
          <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple hidden
            onChange={e => { processFiles(Array.from(e.target.files || [])); e.target.value = ''; }} />
        </div>
      )}

      {jobs.length > 0 && (
        <div className="card card-pad mb-24">
          {jobs.map(j => (
            <div key={j.id} className="list-row">
              <div className="re-job">
                <span className="re-job-name">{j.name}</span>
                <span className={`re-job-status${j.status === 'done' ? ' is-done' : j.status === 'error' ? ' is-error' : ''}`}>
                  {j.status === 'preprocessing' && 'enhancing image…'}
                  {j.status === 'recognizing' && <>reading text… <span className="num">{j.progress}%</span></>}
                  {j.status === 'done' && <><Icon name="checkCircle" size={14} className="re-inline-icon" />{j.message}</>}
                  {j.status === 'error' && <><Icon name="alert" size={14} className="re-inline-icon" />{j.message}</>}
                </span>
                {j.status === 'recognizing' && (
                  <div className="bar-track re-job-bar">
                    {/* width is the live OCR progress */}
                    <div className="bar-fill" style={{ width: `${j.progress}%` }} />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Lines */}
      <div className="card">
        <div className="card-header">
          <h3>Expenses</h3>
          {report.editable && (
            <div className="cluster re-actions-group">
              <Button size="sm" onClick={() => setDialog('bulk')}>Add several</Button>
              <Button size="sm" variant="primary" icon="plus" onClick={() => openLine(null)}>Add expense</Button>
            </div>
          )}
        </div>
        {report.lines.length === 0 ? (
          <EmptyState icon="🧾" title="No expenses yet"
            message="Drop receipts above, or add an expense yourself." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th><th>Category</th><th>Description</th>
                  <th>Merchant</th><th>Receipt</th><th className="num">Amount</th>
                  <th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {report.lines.map((l: any) => (
                  <tr key={l.id}>
                    <td className="re-date">{l.date ? formatDate(l.date) : '—'}</td>
                    <td>
                      {l.category ? (
                        <span className="badge badge-neutral">
                          {catOf(l.category)?.icon} {catOf(l.category)?.label || l.category}
                        </span>
                      ) : '—'}
                    </td>
                    <td className="text-muted ef-desc">
                      {l.description || (l.distanceKm || l.client ? '' : '—')}
                      {lineExtras(l) && <div className="re-sub">{lineExtras(l)}</div>}
                      {(l.missing.length > 0 || l.warnings.length > 0) && (
                        <ul className="ef-flags">
                          {l.missing.length > 0 && <li className="is-missing">Needs {listOf(l.missing)}</li>}
                          {l.warnings.map((w: string) => <li key={w}>{w}</li>)}
                        </ul>
                      )}
                    </td>
                    <td>{l.merchant || '—'}</td>
                    <td>
                      {l.hasReceipt ? (
                        <Button variant="ghost" size="sm" icon="receipt" onClick={() => viewReceipt(l)}>View</Button>
                      ) : <span className="text-muted">—</span>}
                    </td>
                    <td className="num re-strong">
                      {l.amount > 0 ? money(l.amount) : '—'}
                      {!l.reimbursable && <div className="re-sub">Company paid</div>}
                    </td>
                    <td>
                      {report.editable && (
                        <div className="row-actions">
                          <Button size="sm" onClick={() => openLine(l)}>Edit</Button>
                          <Button variant="danger" size="sm" aria-label="Remove line" onClick={() => handleDeleteLine(l)}>✕</Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="totals-row">
                  <td colSpan={5}>Total ({report.currency})</td>
                  <td className="num">{money(report.total)}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>

      {lineModal.open && (
        <ExpenseLineForm key={lineModal.line?.id || 'new'} reportId={report.id} line={lineModal.line} meta={meta}
          onClose={() => setLineModal({ open: false, line: null })} onSaved={fetchData} />
      )}
      {dialog === 'bulk' && (
        <BulkExpenseGrid reportId={report.id} meta={meta} onClose={() => setDialog('')}
          onSaved={message => { setSuccess(message); fetchData(); }} />
      )}
      {dialog === 'details' && (
        <ReportFormModal mode="edit" report={report} meta={meta} onClose={() => setDialog('')}
          onDone={() => { setDialog(''); setSuccess('Report details saved'); fetchData(); }} />
      )}
      <Modal title="Reject this report" open={dialog === 'reject'} onClose={() => setDialog('')}>
        <form onSubmit={reject}>
          <div className="field">
            <label htmlFor="re-reason">What needs to be corrected? *</label>
            <textarea id="re-reason" className="input" rows={3} required autoFocus maxLength={300} value={reason}
              onChange={e => setReason(e.target.value)} />
          </div>
          <p className="text-sm-muted">The employee sees this, and can edit the report and submit it again.</p>
          <div className="form-actions">
            <Button variant="ghost" onClick={() => setDialog('')}>Cancel</Button>
            <Button type="submit" variant="danger" loading={rejecting} disabled={!reason.trim()}>Reject report</Button>
          </div>
        </form>
      </Modal>
      <Modal title={receipt?.filename || 'Receipt'} open={Boolean(receipt)} onClose={() => setReceipt(null)} size="xl">
        {receipt && <div className="ef-preview ef-preview-full"><ReceiptPreview dataUri={receipt.dataUri} name={receipt.filename} /></div>}
      </Modal>
    </>
  );
}
