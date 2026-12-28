import { useEffect, useState } from 'react';
import { expensesAPI } from '../../api/expenses';
import { ErrorAlert, Modal } from '../../components/ui';
import { Button } from '../../components/Button';
import { Field, FieldGrid } from '../../components/form';
import { errorText } from '../../utils/expense';

const NEW = 'new';

// The details of a report. Three uses: a new report, editing one, and
// "Add expense", which first asks which open report the expense goes on.
export default function ReportFormModal({ mode, report, meta, onClose, onDone }: {
  mode: 'new' | 'edit' | 'expense'; report?: any; meta: any; onClose: () => void; onDone: (reportId: string) => void;
}) {
  const [form, setForm] = useState({
    personId: report?.personId || meta.myPersonId || '', title: report?.title || '', businessPurpose: report?.businessPurpose || '',
    periodStart: report?.periodStart || '', periodEnd: report?.periodEnd || '',
  });
  const [target, setTarget] = useState(NEW);
  const [open, setOpen] = useState<any[] | null>(mode === 'expense' ? null : []);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (mode !== 'expense') return;
    let live = true;
    Promise.all([expensesAPI.getReports({ status: 'DRAFT' }), expensesAPI.getReports({ status: 'REJECTED' })])
      .then(([d, r]) => {
        if (!live) return;
        const reports = [...d.data.reports, ...r.data.reports];
        setOpen(reports);
        const mine = reports.find(x => x.person.id === meta.myPersonId);
        if (mine) setTarget(mine.id);
      })
      .catch(err => { if (live) { setOpen([]); setError(errorText(err, 'Open reports could not be loaded')); } });
    return () => { live = false; };
  }, [mode, meta.myPersonId]);

  const set = (patch: Partial<typeof form>) => setForm(f => ({ ...f, ...patch }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'expense' && target !== NEW) { onDone(target); return; }
    if (form.periodStart && form.periodEnd && form.periodEnd < form.periodStart) {
      setError('The period ends before it starts.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = mode === 'edit' ? await expensesAPI.updateReport(report.id, form) : await expensesAPI.createReport(form);
      onDone(res.data.id);
    } catch (err) {
      setError(errorText(err, 'The report could not be saved'));
      setSaving(false);
    }
  };

  const choosing = mode === 'expense' && target !== NEW;
  const own = meta.employees[0];
  const heading = mode === 'edit' ? 'Edit report details' : mode === 'expense' ? 'Add expense' : 'New expense report';

  return (
    <Modal title={heading} open onClose={onClose}>
      {open === null ? <p className="text-sm-muted">Looking for open reports…</p> : (
        <form onSubmit={submit}>
          <ErrorAlert message={error} onDismiss={() => setError('')} />
          <FieldGrid>
            {mode === 'expense' && (
              <Field label="Put it on" htmlFor="re-target" full>
                <select id="re-target" className="select" value={target} onChange={e => setTarget(e.target.value)}>
                  <option value={NEW}>A new report</option>
                  {open.map(r => (
                    <option key={r.id} value={r.id}>
                      {r.title} ({r.reportNumber}{meta.ownOnly ? '' : `, ${r.person.name}`})
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {!choosing && (
              <>
                {meta.ownOnly ? (
                  <Field label="Employee" full>
                    <div>{own ? `${own.name}${own.employeeNo ? ` (${own.employeeNo})` : ''}` : 'Your login is not linked to an employee record. Ask HR.'}</div>
                  </Field>
                ) : (
                  <Field label="Employee" htmlFor="re-person" required full>
                    <select id="re-person" className="select" required value={form.personId} onChange={e => set({ personId: e.target.value })}>
                      <option value="">Select employee…</option>
                      {meta.employees.map((p: any) => (
                        <option key={p.id} value={p.id}>{p.name}{p.employeeNo ? ` (${p.employeeNo})` : ''}</option>
                      ))}
                    </select>
                  </Field>
                )}
                <Field label="Report title" htmlFor="re-title" required full>
                  <input id="re-title" className="input" required autoFocus placeholder="e.g. Chennai client visit, December"
                    value={form.title} onChange={e => set({ title: e.target.value })} />
                </Field>
                <Field label="From" htmlFor="re-start">
                  <input id="re-start" className="input" type="date" value={form.periodStart} onChange={e => set({ periodStart: e.target.value })} />
                </Field>
                <Field label="To" htmlFor="re-end">
                  <input id="re-end" className="input" type="date" value={form.periodEnd} onChange={e => set({ periodEnd: e.target.value })} />
                </Field>
                <Field label="Business purpose" htmlFor="re-purpose" full>
                  <textarea id="re-purpose" className="input" rows={2} value={form.businessPurpose}
                    onChange={e => set({ businessPurpose: e.target.value })} />
                </Field>
              </>
            )}
          </FieldGrid>
          <div className="form-actions">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="accent" loading={saving}>
              {mode === 'edit' ? 'Save changes' : mode === 'expense' ? 'Continue' : 'Create report'}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
