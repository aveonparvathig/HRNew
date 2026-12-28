import { useState } from 'react';
import { expensesAPI } from '../../api/expenses';
import { ErrorAlert, Modal } from '../../components/ui';
import { Button } from '../../components/Button';
import { emptyLine, errorText, isBlankRow, lineErrors, money } from '../../utils/expense';
import type { LineErrors, LineForm } from '../../utils/expense';

const START_ROWS = 5;
const MAX_ROWS = 50;
const blankRows = (n: number) => Array.from({ length: n }, () => emptyLine());

// Several expenses typed in one table and saved together. Receipts are
// added afterwards, on each expense.
export default function BulkExpenseGrid({ reportId, meta, onClose, onSaved }: {
  reportId: string; meta: any; onClose: () => void; onSaved: (message: string) => void;
}) {
  const [rows, setRows] = useState<LineForm[]>(() => blankRows(START_ROWS));
  const [errors, setErrors] = useState<Record<number, LineErrors>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof LineForm>(i: number, key: K, value: LineForm[K]) => {
    setRows(rs => rs.map((r, n) => (n === i ? { ...r, [key]: value } : r)));
    setErrors(e => ({ ...e, [i]: { ...e[i], [key]: undefined } }));
  };

  const filled = rows.map((r, i) => ({ r, i })).filter(x => !isBlankRow(x.r));
  const total = filled.reduce((s, x) => s + Number(x.r.amount || 0), 0);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (filled.length === 0) { setError('Fill in at least one row.'); return; }
    const found: Record<number, LineErrors> = {};
    for (const { r, i } of filled) {
      const rowErrors = lineErrors(r, null);
      if (Object.keys(rowErrors).length > 0) found[i] = rowErrors;
    }
    setErrors(found);
    const bad = Object.keys(found).map(i => Number(i) + 1);
    if (bad.length > 0) {
      setError(`Each expense needs a date, category and amount. Check row ${bad.join(', ')}.`);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await expensesAPI.addLines(reportId, filled.map(({ r, i }) => ({ ...r, row: i + 1 })));
      onSaved(res.data.message);
      onClose();
    } catch (err) {
      setError(errorText(err, 'The expenses could not be saved'));
    } finally {
      setSaving(false);
    }
  };

  const bad = (i: number, key: keyof LineForm) => (errors[i]?.[key] ? { 'aria-invalid': true, title: errors[i]?.[key] } : {});

  return (
    <Modal title="Add several expenses" open onClose={onClose} size="xl">
      <form noValidate onSubmit={save}>
        <ErrorAlert message={error} onDismiss={() => setError('')} />
        <p className="text-sm-muted mb-14">Empty rows are ignored. Add receipts afterwards by editing each expense.</p>
        <div className="table-wrap ef-bulk">
          <table className="table">
            <thead>
              <tr>
                <th>#</th><th>Date *</th><th>Category *</th><th>Merchant</th><th>Amount *</th>
                <th>Claim</th><th>Client</th><th>Description</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="num text-muted">{i + 1}</td>
                  <td><input className="input" type="date" aria-label={`Row ${i + 1} date`} value={r.date} {...bad(i, 'date')}
                    onChange={e => set(i, 'date', e.target.value)} /></td>
                  <td>
                    <select className="select" aria-label={`Row ${i + 1} category`} value={r.category} {...bad(i, 'category')}
                      onChange={e => set(i, 'category', e.target.value)}>
                      <option value="">Select</option>
                      {meta.categories.filter((c: any) => c.value !== 'MILEAGE')
                        .map((c: any) => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                  </td>
                  <td><input className="input" list="ef-bulk-merchants" autoComplete="off" aria-label={`Row ${i + 1} merchant`}
                    value={r.merchant} onChange={e => set(i, 'merchant', e.target.value)} /></td>
                  <td><input className="input num" type="number" inputMode="decimal" min={0} step="0.01" aria-label={`Row ${i + 1} amount`}
                    value={r.amount} {...bad(i, 'amount')} onChange={e => set(i, 'amount', e.target.value)} /></td>
                  <td className="ef-bulk-check"><input type="checkbox" aria-label={`Row ${i + 1} claim reimbursement`} checked={r.reimbursable}
                    onChange={e => set(i, 'reimbursable', e.target.checked)} /></td>
                  <td>
                    <select className="select" aria-label={`Row ${i + 1} client`} value={r.clientId} onChange={e => set(i, 'clientId', e.target.value)}>
                      <option value="">None</option>
                      {meta.clients.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </td>
                  <td><input className="input" aria-label={`Row ${i + 1} description`} value={r.description}
                    onChange={e => set(i, 'description', e.target.value)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <datalist id="ef-bulk-merchants">{meta.merchants.map((m: string) => <option key={m} value={m} />)}</datalist>
        <div className="form-actions re-actions-between">
          <div className="cluster re-actions-group">
            <Button size="sm" icon="plus" disabled={rows.length >= MAX_ROWS}
              onClick={() => setRows(rs => [...rs, ...blankRows(Math.min(START_ROWS, MAX_ROWS - rs.length))])}>Add more rows</Button>
            <span className="text-sm-muted">{filled.length} filled · <span className="num">{money(total)}</span></span>
          </div>
          <div className="cluster re-actions-group">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="accent" loading={saving}>Save all</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
