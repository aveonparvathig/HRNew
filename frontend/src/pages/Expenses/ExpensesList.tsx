import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { expensesAPI } from '../../api/expenses';
import {
  PageHeader, StatCard, EmptyState, LoadingBlock, ErrorAlert, SuccessAlert,
} from '../../components/ui';
import { Button, ButtonLink } from '../../components/Button';
import { Tabs } from '../../components/Tabs';
import { formatDate } from '../../utils/format';
import { money } from '../../utils/expense';
import ExpenseSettingsModal from './ExpenseSettingsModal';
import ReportFormModal from './ReportFormModal';

export const EXPENSE_STATUS_TONES: Record<string, string> = {
  DRAFT: 'badge-neutral', SUBMITTED: 'badge-info', APPROVED: 'badge-warning',
  REJECTED: 'badge-danger', REIMBURSED: 'badge-success',
};

export default function ExpensesList() {
  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [meta, setMeta] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [awaiting, setAwaiting] = useState(false);
  const [awaitingCount, setAwaitingCount] = useState(0);
  const [dialog, setDialog] = useState<'' | 'new' | 'expense' | 'settings'>('');
  const [success, setSuccess] = useState('');

  const fetchData = useCallback(async () => {
    try {
      const [listRes, metaRes, awaitRes] = await Promise.all([
        expensesAPI.getReports(awaiting ? { awaiting: '1' } : { q, status }),
        expensesAPI.getMeta(),
        expensesAPI.getReports({ awaiting: '1' }),
      ]);
      setData(listRes.data);
      setMeta(metaRes.data);
      setAwaitingCount(awaitRes.data.reports.length);
      setError('');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to load expense reports');
    } finally {
      setLoading(false);
    }
  }, [q, status, awaiting]);

  useEffect(() => { fetchData(); }, [fetchData]);

  if (loading && !data) return <LoadingBlock label="Loading expenses…" />;

  const openNew = () => setDialog('new');

  return (
    <>
      <PageHeader
        title="Travel and expenses"
        subtitle="Expense reports per employee — scan receipts, get reimbursed."
        actions={meta && (
          <>
            {!meta.ownOnly && <Button icon="sliders" onClick={() => setDialog('settings')}>Settings</Button>}
            <Button onClick={openNew}>New report</Button>
            <Button variant="accent" icon="plus" onClick={() => setDialog('expense')}>Add expense</Button>
          </>
        )}
      />
      <SuccessAlert message={success} onDismiss={() => setSuccess('')} />

      <ErrorAlert message={error} onDismiss={() => setError('')} />

      {data && (
        <div className="stat-grid">
          <StatCard label="Reports" value={data.reports.length} icon="receipt" tone="primary" />
          <StatCard label="Awaiting reimbursement" value={money(data.pendingTotal)}
            sub="Submitted + approved" icon="clock" tone="warning" />
          <StatCard label="Reimbursed" value={money(data.reimbursedTotal)} icon="checkCircle" tone="success" />
        </div>
      )}

      <Tabs label="Expense reports view" value={awaiting ? 'awaiting' : 'all'}
        onChange={k => setAwaiting(k === 'awaiting')}
        items={[
          { key: 'all', label: 'All reports' },
          { key: 'awaiting', label: 'Awaiting my approval', count: awaitingCount || undefined },
        ]} />

      {!awaiting && (
        <div className="toolbar">
          <div className="search-input">
            <input className="input" aria-label="Search reports" placeholder="Search by title, number or employee…"
              value={q} onChange={e => setQ(e.target.value)} />
          </div>
          <select className="select" aria-label="Status" value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {meta?.statuses.map((s: any) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </div>
      )}

      <div className="card">
        {(data?.reports || []).length === 0 ? (
          <EmptyState icon="⌯" title={awaiting ? 'Nothing awaiting your approval' : q || status ? 'No matching reports' : 'No expense reports yet'}
            message={awaiting ? 'Reports waiting for your sign-off will appear here.' : 'Add an expense with its receipt. A photo or PDF fills in the details for you.'}
            action={!awaiting && !(q || status) && (
              <Button icon="plus" onClick={() => setDialog('expense')}>Add expense</Button>
            )} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Report</th><th>Employee</th><th>Period</th>
                  <th className="num">Lines</th><th className="num">Total</th>
                  <th>Status</th><th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {data.reports.map((r: any) => (
                  <tr key={r.id}>
                    <td>
                      <Link to={`/expenses/${r.id}`} className="re-strong">{r.title}</Link>
                      <div className="re-sub re-mono">{r.reportNumber}</div>
                    </td>
                    <td className="text-muted">{r.person.name}</td>
                    <td className="re-date re-date-cell">
                      {r.periodStart ? `${formatDate(r.periodStart)} – ${r.periodEnd ? formatDate(r.periodEnd) : '…'}` : '—'}
                    </td>
                    <td className="num">{r.lineCount}</td>
                    <td className="num re-strong">
                      {money(r.total)}
                      {r.reimbursable !== r.total && <div className="re-sub">{money(r.reimbursable)} to reimburse</div>}
                    </td>
                    <td>
                      <span className={`badge ${EXPENSE_STATUS_TONES[r.status]}`}>
                        {r.status.toLowerCase()}
                      </span>
                    </td>
                    <td>
                      <div className="row-actions">
                        <ButtonLink to={`/expenses/${r.id}`} size="sm">Open</ButtonLink>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {meta && (dialog === 'new' || dialog === 'expense') && (
        <ReportFormModal mode={dialog} meta={meta} onClose={() => setDialog('')}
          onDone={id => navigate(`/expenses/${id}${dialog === 'expense' ? '?add=1' : ''}`)} />
      )}
      {meta && dialog === 'settings' && (
        <ExpenseSettingsModal meta={meta} onClose={() => setDialog('')}
          onSaved={message => { setDialog(''); setSuccess(message); fetchData(); }} />
      )}
    </>
  );
}
