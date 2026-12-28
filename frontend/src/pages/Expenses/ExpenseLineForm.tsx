import { useEffect, useRef, useState } from 'react';
import { expensesAPI } from '../../api/expenses';
import { ErrorAlert, Modal } from '../../components/ui';
import { Button } from '../../components/Button';
import { CheckCard, Field, FieldGrid } from '../../components/form';
import { Icon } from '../../components/Layout/nav';
import { toast } from '../../components/feedback';
import { ocrImage, parseReceipt, preprocessImage } from '../../utils/ocr';
import {
  MAX_RECEIPT_BYTES, applyScan, emptyLine, errorText, isValidGstin, lineErrors, lineToForm, mileageRate, money, readAsDataUri, today,
} from '../../utils/expense';
import type { LineErrors, LineForm } from '../../utils/expense';
import ReceiptPreview from './ReceiptPreview';

interface Props {
  reportId: string;
  line: any | null; // null = a new expense
  meta: any;
  onClose: () => void;
  onSaved: () => void;
}

const FIELD_ORDER: (keyof LineForm)[] = ['date', 'category', 'vehicle', 'distanceKm', 'merchant', 'amount', 'gstin', 'gstAmount'];

// One expense: its receipt on the left, its details on the right. A photo is
// read as soon as it is added and fills in whatever has not been typed yet.
export default function ExpenseLineForm({ reportId, line, meta, onClose, onSaved }: Props) {
  const [form, setForm] = useState<LineForm>(() => (line ? lineToForm(line) : emptyLine({ date: today() })));
  const [errors, setErrors] = useState<LineErrors>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState<'' | 'close' | 'new'>('');
  const [receipt, setReceipt] = useState<{ data: string; name: string } | null>(null);
  const [receiptChanged, setReceiptChanged] = useState(false);
  const [loadingReceipt, setLoadingReceipt] = useState(Boolean(line?.hasReceipt));
  const [scan, setScan] = useState<{ pct: number } | null>(null);
  const [scanNote, setScanNote] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [showGst, setShowGst] = useState(Boolean(line?.gstin || line?.gstAmount || line?.billNumber));
  // Fields the user has filled in; a scan leaves these alone
  const touched = useRef(new Set<string>(line
    ? Object.entries(lineToForm(line)).filter(([, v]) => v !== '').map(([k]) => k) : []));
  const ocrText = useRef('');
  const scanId = useRef(0); // a newer receipt, or a closed form, makes an older scan stale
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => { scanId.current++; }, []);

  const lineId = line?.id;
  const savedReceipt = Boolean(line?.hasReceipt);
  useEffect(() => {
    if (!lineId || !savedReceipt) return;
    let live = true;
    expensesAPI.getReceipt(lineId)
      .then(res => { if (live) setReceipt(r => r || { data: res.data.dataUri, name: res.data.filename }); })
      .catch(err => { if (live) setError(errorText(err, 'The receipt could not be opened')); })
      .finally(() => { if (live) setLoadingReceipt(false); });
    return () => { live = false; };
  }, [lineId, savedReceipt]);

  const set = <K extends keyof LineForm>(key: K, value: LineForm[K]) => {
    touched.current.add(key);
    setForm(f => ({ ...f, [key]: value }));
    setErrors(e => ({ ...e, [key]: undefined }));
  };

  const addReceipt = async (file: File | undefined) => {
    if (!file) return;
    const id = ++scanId.current;
    setScan(null);
    setScanNote('');
    setError('');
    if (file.type === 'application/pdf') {
      if (file.size > MAX_RECEIPT_BYTES) { setError('The PDF must be under 8 MB.'); return; }
      try {
        const data = await readAsDataUri(file);
        if (id !== scanId.current) return;
        ocrText.current = '';
        setReceipt({ data, name: file.name });
        setReceiptChanged(true);
        setScanNote('PDF attached. Fill in the details yourself: only photos are read automatically.');
      } catch (err: any) { setError(err.message); }
      return;
    }
    if (!file.type.startsWith('image/')) { setError('Add a photo or a PDF.'); return; }
    try {
      setScan({ pct: 0 });
      const { processed, original } = await preprocessImage(file);
      if (id !== scanId.current) return;
      ocrText.current = '';
      setReceipt({ data: original, name: file.name });
      setReceiptChanged(true);
      try {
        const { text } = await ocrImage(processed, pct => { if (id === scanId.current) setScan({ pct }); });
        if (id !== scanId.current) return;
        const parsed = parseReceipt(text);
        ocrText.current = text;
        setForm(f => applyScan(f, parsed, touched.current));
        setErrors({});
        if (isValidGstin(parsed.gstin)) setShowGst(true);
        setScanNote(parsed.amount
          ? 'Filled in from the receipt. Check the details before saving.'
          : 'The amount could not be read. Please type it in.');
      } catch {
        if (id === scanId.current) setScanNote('The photo is attached, but could not be read. Please type the details in.');
      }
    } catch {
      if (id === scanId.current) setError('This photo could not be opened. Try a JPG or PNG.');
    } finally {
      if (id === scanId.current) setScan(null);
    }
  };

  const removeReceipt = () => {
    scanId.current++;
    setScan(null);
    setScanNote('');
    setReceipt(null);
    setReceiptChanged(true);
    ocrText.current = '';
  };

  const mileage = form.category === 'MILEAGE';
  const rate = mileageRate(form, meta.settings, line);

  const save = async (then: 'close' | 'new') => {
    const found = lineErrors(form, rate);
    setErrors(found);
    const first = FIELD_ORDER.find(k => found[k]);
    if (first) {
      if (first === 'gstin' || first === 'gstAmount') setShowGst(true);
      window.setTimeout(() => document.getElementById(`ef-${first}`)?.focus(), 0);
      return;
    }
    setSaving(then);
    setError('');
    try {
      const payload: any = { ...form };
      if (receiptChanged) {
        Object.assign(payload, { receiptData: receipt?.data || '', receiptFilename: receipt?.name || '', ocrText: ocrText.current });
      }
      if (line) await expensesAPI.updateLine(line.id, payload);
      else await expensesAPI.addLine(reportId, payload);
      onSaved();
      if (then === 'close') { onClose(); return; }
      toast.success('Expense added');
      removeReceipt();
      setReceiptChanged(false);
      touched.current = new Set(form.clientId ? ['clientId'] : []);
      setForm(emptyLine({ date: form.date, clientId: form.clientId }));
      setShowGst(false);
      window.setTimeout(() => document.getElementById('ef-category')?.focus(), 0);
    } catch (err) {
      setError(errorText(err, 'The expense could not be saved'));
    } finally {
      setSaving('');
    }
  };

  // A client that is no longer active still shows on the expense it was set on
  const clients = line?.client && !meta.clients.some((c: any) => c.id === line.client.id)
    ? [line.client, ...meta.clients] : meta.clients;
  const invalid = (k: keyof LineForm) => (errors[k] ? { 'aria-invalid': true } : {});

  return (
    <Modal title={line ? 'Edit expense' : 'Add expense'} open onClose={onClose} size="xl">
      <form className="ef" noValidate onSubmit={e => { e.preventDefault(); save('close'); }}>
        <ErrorAlert message={error} onDismiss={() => setError('')} />
        <div className="ef-grid">
          <section className={`ef-receipt${dragOver ? ' is-over' : ''}`} aria-label="Receipt"
            onDragOver={e => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={e => { e.preventDefault(); setDragOver(false); addReceipt(e.dataTransfer.files[0]); }}>
            {receipt ? (
              <>
                <div className="ef-preview"><ReceiptPreview dataUri={receipt.data} name={receipt.name} /></div>
                <div className="ef-receipt-bar">
                  <span className="ef-receipt-name">{receipt.name}</span>
                  <Button size="sm" onClick={() => fileRef.current?.click()}>Replace</Button>
                  <Button size="sm" variant="ghost" onClick={removeReceipt}>Remove</Button>
                </div>
              </>
            ) : loadingReceipt ? (
              <p className="text-sm-muted">Opening the receipt…</p>
            ) : (
              <div className="ef-drop">
                <Icon name="receipt" size={30} className="re-dropzone-icon" />
                <div className="re-strong">{mileage ? 'Attach a map or log (optional)' : 'Drop the receipt here'}</div>
                <p className="text-sm-muted">A photo fills in the details for you. PDFs are attached as they are. Up to 8 MB.</p>
                <div className="ef-drop-actions">
                  <Button size="sm" onClick={() => fileRef.current?.click()}>Choose a file</Button>
                  <Button size="sm" className="ef-camera" onClick={() => cameraRef.current?.click()}>Take a photo</Button>
                </div>
              </div>
            )}
            {scan && (
              <div className="ef-scan" role="status">
                Reading the receipt… <span className="num">{scan.pct}%</span>
                <div className="bar-track re-job-bar"><div className="bar-fill" style={{ width: `${scan.pct}%` }} /></div>
              </div>
            )}
            {!scan && scanNote && <p className="ef-scan" role="status">{scanNote}</p>}
            <input ref={fileRef} type="file" accept="image/*,application/pdf" hidden aria-label="Receipt file"
              onChange={e => { addReceipt(e.target.files?.[0]); e.target.value = ''; }} />
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden aria-label="Receipt photo"
              onChange={e => { addReceipt(e.target.files?.[0]); e.target.value = ''; }} />
          </section>

          <div className="ef-fields">
            <FieldGrid>
              <Field label="Date" htmlFor="ef-date" required error={errors.date}>
                <input id="ef-date" className="input" type="date" value={form.date} {...invalid('date')}
                  onChange={e => set('date', e.target.value)} />
              </Field>
              <Field label="Category" htmlFor="ef-category" required error={errors.category}>
                <select id="ef-category" className="select" value={form.category} {...invalid('category')}
                  onChange={e => set('category', e.target.value)}>
                  <option value="">Select a category</option>
                  {meta.categories.map((c: any) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              </Field>

              {mileage ? (
                <>
                  <Field label="Vehicle" htmlFor="ef-vehicle" required error={errors.vehicle}
                    help={rate ? `${money(rate)} per km` : 'No rate is set for this vehicle yet'}>
                    <select id="ef-vehicle" className="select" value={form.vehicle} {...invalid('vehicle')}
                      onChange={e => set('vehicle', e.target.value)}>
                      {meta.vehicles.map((v: any) => <option key={v.value} value={v.value}>{v.label}</option>)}
                    </select>
                  </Field>
                  <Field label="Distance in km" htmlFor="ef-distanceKm" required error={errors.distanceKm}>
                    <input id="ef-distanceKm" className="input num" type="number" inputMode="decimal" min={0} step="0.1"
                      value={form.distanceKm} {...invalid('distanceKm')} onChange={e => set('distanceKm', e.target.value)} />
                  </Field>
                  <div className="full ef-mileage" role="status">
                    <span>Amount</span>
                    <strong className="num">{money(Math.round(Number(form.distanceKm || 0) * (rate || 0) * 100) / 100)}</strong>
                  </div>
                </>
              ) : (
                <>
                  <Field label="Merchant" htmlFor="ef-merchant">
                    <input id="ef-merchant" className="input" list="ef-merchants" autoComplete="off" placeholder="e.g. Hotel Saravana Bhavan"
                      value={form.merchant} onChange={e => set('merchant', e.target.value)} />
                    <datalist id="ef-merchants">
                      {meta.merchants.map((m: string) => <option key={m} value={m} />)}
                    </datalist>
                  </Field>
                  <Field label="Amount" htmlFor="ef-amount" required error={errors.amount}>
                    <div className="input-unit"><span className="unit">₹</span>
                      <input id="ef-amount" className="input num" type="number" inputMode="decimal" min={0} step="0.01"
                        value={form.amount} {...invalid('amount')} onChange={e => set('amount', e.target.value)} />
                    </div>
                  </Field>
                </>
              )}

              <div className="full">
                <CheckCard checked={form.reimbursable} onChange={v => set('reimbursable', v)}
                  title="Claim reimbursement" help="Untick if the company already paid, for example with a company card." />
              </div>
              <Field label="Client" htmlFor="ef-clientId" full>
                <select id="ef-clientId" className="select" value={form.clientId} onChange={e => set('clientId', e.target.value)}>
                  <option value="">Not for a client</option>
                  {clients.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
              <Field label="Description" htmlFor="ef-description" full>
                <textarea id="ef-description" className="input" rows={2} placeholder="e.g. Lunch with the client"
                  value={form.description} onChange={e => set('description', e.target.value)} />
              </Field>
            </FieldGrid>

            {!mileage && (
              <details className="ef-gst" open={showGst} onToggle={e => setShowGst(e.currentTarget.open)}>
                <summary>GST and bill details</summary>
                <FieldGrid>
                  <Field label="Seller's GST number" htmlFor="ef-gstin" error={errors.gstin}>
                    <input id="ef-gstin" className="input" maxLength={15} autoComplete="off" value={form.gstin} {...invalid('gstin')}
                      onChange={e => set('gstin', e.target.value.toUpperCase())} />
                  </Field>
                  <Field label="GST amount" htmlFor="ef-gstAmount" error={errors.gstAmount} help="Already included in the amount">
                    <div className="input-unit"><span className="unit">₹</span>
                      <input id="ef-gstAmount" className="input num" type="number" inputMode="decimal" min={0} step="0.01"
                        value={form.gstAmount} {...invalid('gstAmount')} onChange={e => set('gstAmount', e.target.value)} />
                    </div>
                  </Field>
                  <Field label="Bill number" htmlFor="ef-billNumber">
                    <input id="ef-billNumber" className="input" maxLength={60} value={form.billNumber}
                      onChange={e => set('billNumber', e.target.value)} />
                  </Field>
                </FieldGrid>
              </details>
            )}
          </div>
        </div>

        <div className="form-actions">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          {!line && (
            <Button loading={saving === 'new'} disabled={Boolean(saving)} onClick={() => save('new')}>Save and add another</Button>
          )}
          <Button type="submit" variant="accent" loading={saving === 'close'} disabled={Boolean(saving)}>
            {line ? 'Save changes' : 'Save'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
