import { useState } from 'react';
import { expensesAPI } from '../../api/expenses';
import { ErrorAlert, Modal } from '../../components/ui';
import { Button } from '../../components/Button';
import { Field, FieldGrid } from '../../components/form';
import { errorText } from '../../utils/expense';

const text = (v: any) => (v == null ? '' : String(v));

// Mileage rates, and the limits an approver is warned about.
export default function ExpenseSettingsModal({ meta, onClose, onSaved }: {
  meta: any; onClose: () => void; onSaved: (message: string) => void;
}) {
  const s = meta.settings;
  const [form, setForm] = useState({
    carRatePerKm: text(s.carRatePerKm), bikeRatePerKm: text(s.bikeRatePerKm), receiptAbove: text(s.receiptAbove),
  });
  const [limits, setLimits] = useState<Record<string, string>>(() =>
    Object.fromEntries(meta.categories.map((c: any) => [c.value, text(s.categoryLimits[c.value])])));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const res = await expensesAPI.updateSettings({ ...form, categoryLimits: limits });
      onSaved(res.data.message);
    } catch (err) {
      setError(errorText(err, 'The settings could not be saved'));
      setSaving(false);
    }
  };

  const rupees = (id: string, value: string, onChange: (v: string) => void) => (
    <div className="input-unit"><span className="unit">₹</span>
      <input id={id} className="input num" type="number" inputMode="decimal" min={0} step="0.01" value={value}
        onChange={e => onChange(e.target.value)} />
    </div>
  );

  return (
    <Modal title="Expense settings" open onClose={onClose} size="lg">
      <form onSubmit={save}>
        <ErrorAlert message={error} onDismiss={() => setError('')} />
        <h4 className="re-card-title">Mileage</h4>
        <FieldGrid>
          <Field label="Car, per km" htmlFor="es-car">{rupees('es-car', form.carRatePerKm, v => setForm(f => ({ ...f, carRatePerKm: v })))}</Field>
          <Field label="Bike, per km" htmlFor="es-bike">{rupees('es-bike', form.bikeRatePerKm, v => setForm(f => ({ ...f, bikeRatePerKm: v })))}</Field>
        </FieldGrid>
        <h4 className="re-card-title ef-settings-gap">Warnings for approvers</h4>
        <p className="text-sm-muted mb-14">Nobody is blocked by these. An expense over a limit is marked on the report. Leave a box empty for no limit.</p>
        <FieldGrid>
          <Field label="Receipt needed above" htmlFor="es-receipt" full>{rupees('es-receipt', form.receiptAbove, v => setForm(f => ({ ...f, receiptAbove: v })))}</Field>
          {meta.categories.map((c: any) => (
            <Field key={c.value} label={`${c.label}, most per expense`} htmlFor={`es-${c.value}`}>
              {rupees(`es-${c.value}`, limits[c.value], v => setLimits(l => ({ ...l, [c.value]: v })))}
            </Field>
          ))}
        </FieldGrid>
        <div className="form-actions">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="accent" loading={saving}>Save settings</Button>
        </div>
      </form>
    </Modal>
  );
}
