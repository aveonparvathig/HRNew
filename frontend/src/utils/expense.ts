// Expense forms: what a line looks like while it is typed, and the checks
// made before it is sent. The server checks again and has the last word.
import { parseReceipt } from './ocr';

export interface LineForm {
  date: string; category: string; merchant: string; amount: string; reimbursable: boolean; clientId: string;
  description: string; gstin: string; gstAmount: string; billNumber: string; vehicle: string; distanceKm: string;
}

export const MAX_RECEIPT_BYTES = 8 * 1024 * 1024;

export const money = (n: number) =>
  '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(Number(n || 0)) ? 0 : 2, maximumFractionDigits: 2 });

// Today where the user is, not in UTC
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const emptyLine = (keep: Partial<LineForm> = {}): LineForm => ({
  date: '', category: '', merchant: '', amount: '', reimbursable: true, clientId: '', description: '',
  gstin: '', gstAmount: '', billNumber: '', vehicle: 'CAR', distanceKm: '', ...keep,
});

export const lineToForm = (l: any): LineForm => ({
  date: l.date || '', category: l.category || '', merchant: l.merchant || '', amount: l.amount ? String(l.amount) : '',
  reimbursable: l.reimbursable !== false, clientId: l.clientId || '', description: l.description || '',
  gstin: l.gstin || '', gstAmount: l.gstAmount != null ? String(l.gstAmount) : '', billNumber: l.billNumber || '',
  vehicle: l.vehicle || 'CAR', distanceKm: l.distanceKm ? String(l.distanceKm) : '',
});

// The rate a mileage line is priced at: its own if it was saved with one
export function mileageRate(form: LineForm, settings: any, saved?: any): number | null {
  if (saved?.category === 'MILEAGE' && saved.vehicle === form.vehicle && saved.ratePerKm > 0) return saved.ratePerKm;
  return (form.vehicle === 'BIKE' ? settings?.bikeRatePerKm : settings?.carRatePerKm) || null;
}

// Same check as the server's: the pattern, and the check character at the
// end, which catches a digit misread by a scan or mistyped.
export function isValidGstin(value: string): boolean {
  const gstin = value.trim().toUpperCase();
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[\dA-Z]$/.test(gstin)) return false;
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = chars.indexOf(gstin[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return chars[(36 - (sum % 36)) % 36] === gstin[14];
}

export type LineErrors = Partial<Record<keyof LineForm, string>>;

export function lineErrors(form: LineForm, rate: number | null): LineErrors {
  const e: LineErrors = {};
  if (!form.date) e.date = 'Pick the date on the bill';
  if (!form.category) e.category = 'Pick a category';
  if (form.category === 'MILEAGE') {
    if (!(Number(form.distanceKm) > 0)) e.distanceKm = 'Enter the distance in km';
    if (!rate) e.vehicle = 'No rate is set for this vehicle yet. Ask HR to add it.';
    return e;
  }
  if (!(Number(form.amount) > 0)) e.amount = 'Enter an amount above zero';
  if (form.gstAmount && !(Number(form.gstAmount) >= 0 && Number(form.gstAmount) < Number(form.amount))) {
    e.gstAmount = 'GST must be less than the amount';
  }
  if (form.gstin && !isValidGstin(form.gstin)) e.gstin = 'This GST number is not valid. Check it, or leave it empty.';
  return e;
}

// Take back what an earlier receipt filled in, before another is read or when
// it is removed. What the user typed stays.
export const clearScan = (form: LineForm, date: string, touched: ReadonlySet<string>): LineForm => ({
  ...form,
  date: touched.has('date') ? form.date : date,
  merchant: touched.has('merchant') ? form.merchant : '',
  amount: touched.has('amount') ? form.amount : '',
  gstin: touched.has('gstin') ? form.gstin : '',
});

// Put what a scan found into the form, leaving alone anything the user typed.
export function applyScan(form: LineForm, parsed: ReturnType<typeof parseReceipt>, touched: ReadonlySet<string>): LineForm {
  const next = { ...form };
  if (parsed.date && !touched.has('date')) next.date = parsed.date;
  if (parsed.merchant && !touched.has('merchant')) next.merchant = parsed.merchant;
  if (parsed.amount && !touched.has('amount')) next.amount = String(parsed.amount);
  if (isValidGstin(parsed.gstin) && !touched.has('gstin')) next.gstin = parsed.gstin;
  return next;
}

// A row of the bulk grid nobody typed in
export const isBlankRow = (r: LineForm) =>
  !r.date && !r.category && !r.merchant.trim() && !r.amount && !r.description.trim();

export const readAsDataUri = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(new Error('The file could not be read'));
  reader.readAsDataURL(file);
});

// "date, category and amount"
export const listOf = (words: string[]) =>
  (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

export const errorText = (err: any, fallback: string): string => err?.response?.data?.error || fallback;
