// Expense lines: checking what was entered, mileage, totals and the
// warnings an approver sees. Pure, DB-independent.
import { cleanGstin, isValidGstin } from './masters';

export const EXPENSE_CATEGORIES = [
  { value: 'TRAVEL', label: 'Travel / Fuel', icon: '⛟' },
  { value: 'MILEAGE', label: 'Mileage (own vehicle)', icon: '⇄' },
  { value: 'LODGING', label: 'Lodging', icon: '⌂' },
  { value: 'FOOD', label: 'Food & Meals', icon: '✚' },
  { value: 'LOCAL', label: 'Local Transport', icon: '➜' },
  { value: 'TOLL', label: 'Toll / Parking', icon: '▣' },
  { value: 'OTHER', label: 'Other', icon: '◌' },
];

export const VEHICLES = [
  { value: 'CAR', label: 'Car' },
  { value: 'BIKE', label: 'Bike' },
];

export const categoryLabel = (v: string) => EXPENSE_CATEGORIES.find(c => c.value === v)?.label || v;
export const vehicleLabel = (v: string) => VEHICLES.find(x => x.value === v)?.label || v;

const MAX_AMOUNT = 100_000_000;
const MAX_RECEIPT_CHARS = 11_000_000; // 8 MB of file as base64
const RECEIPT_HEAD = /^data:(image\/(?:jpeg|png|webp|gif)|application\/pdf);base64,/;

const str = (v: any) => String(v ?? '').trim();
const round2 = (n: number) => Math.round(n * 100) / 100;
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const isDate = (v: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

export interface ExpenseSettingsLike {
  carRatePerKm: number | null;
  bikeRatePerKm: number | null;
  receiptAbove: number | null;
  categoryLimits: Record<string, number>;
}

export const NO_SETTINGS: ExpenseSettingsLike = {
  carRatePerKm: null, bikeRatePerKm: null, receiptAbove: null, categoryLimits: {},
};

export const rateFor = (s: ExpenseSettingsLike, vehicle: string) =>
  (vehicle === 'CAR' ? s.carRatePerKm : vehicle === 'BIKE' ? s.bikeRatePerKm : null);

export const mileageAmount = (km: number, rate: number) => round2(km * rate);

// ---- One line, checked -------------------------------------------------------

export interface LineData {
  date: string | null; category: string; description: string; merchant: string; amount: number;
  reimbursable: boolean; billNumber: string; gstin: string; gstAmount: number | null; clientId: string | null;
  distanceKm: number | null; vehicle: string; ratePerKm: number | null;
}

// The line as it will be saved, or what is wrong with it. `before` is the
// saved line when editing: fields left out of the input keep their value.
// A `draft` line (straight from a scan) may still lack its date, category
// or amount; the report cannot be submitted until they are filled in.
export function lineInput(
  input: any, settings: ExpenseSettingsLike, opts: { before?: any; draft?: boolean } = {},
): LineData | string {
  const b = { ...(opts.before || {}), ...input };
  const draft = Boolean(opts.draft);

  const date = str(b.date);
  if (!date && !draft) return 'Date is required';
  if (date && !isDate(date)) return 'The date is not valid';

  const category = str(b.category);
  if (!category && !draft) return 'Category is required';
  if (category && !EXPENSE_CATEGORIES.some(c => c.value === category)) return 'Pick a category from the list';

  const data: LineData = {
    date: date || null, category, description: str(b.description), merchant: str(b.merchant), amount: 0,
    reimbursable: b.reimbursable !== false, billNumber: str(b.billNumber).slice(0, 60),
    gstin: '', gstAmount: null, clientId: str(b.clientId) || null, distanceKm: null, vehicle: '', ratePerKm: null,
  };

  if (category === 'MILEAGE') {
    const km = Number(b.distanceKm);
    if (!(km > 0) || km > 10_000) return 'Enter the distance in km';
    if (!VEHICLES.some(v => v.value === b.vehicle)) return 'Pick car or bike';
    // An already priced line keeps its rate unless the vehicle changed
    const before = opts.before;
    const rate = before?.category === 'MILEAGE' && before.vehicle === b.vehicle && before.ratePerKm > 0
      ? before.ratePerKm : rateFor(settings, b.vehicle);
    if (!rate) return `No rate per km is set for a ${vehicleLabel(b.vehicle).toLowerCase()}. Ask HR to add it in expense settings`;
    data.distanceKm = round2(km);
    data.vehicle = b.vehicle;
    data.ratePerKm = rate;
    data.amount = mileageAmount(data.distanceKm, rate);
    data.merchant = '';
    data.billNumber = '';
    return data;
  }

  const amount = round2(Number(b.amount));
  if (!(amount > 0) && !draft) return 'A positive amount is required';
  if (amount > MAX_AMOUNT) return 'The amount is too large';
  data.amount = amount > 0 ? amount : 0;

  const gstin = cleanGstin(b.gstin);
  if (gstin && !isValidGstin(gstin)) {
    // A misread scan is dropped, a typed number is questioned
    if (!draft) return 'The GST number is not valid. Check it, or leave it empty';
  } else data.gstin = gstin;

  if (b.gstAmount !== null && str(b.gstAmount) !== '') {
    const gst = round2(Number(b.gstAmount));
    if (!(gst >= 0) || gst >= data.amount) return 'The GST amount must be less than the total amount';
    data.gstAmount = gst;
  }
  return data;
}

// A receipt as stored: a photo or a PDF, nothing else. The value ends up in
// pages other people open.
export function receiptProblem(dataUri: any): string | null {
  const v = String(dataUri ?? '');
  if (!v) return null;
  if (v.length > MAX_RECEIPT_CHARS) return 'Receipts must be under 8 MB';
  const head = RECEIPT_HEAD.exec(v.slice(0, 60));
  if (!head || /[^A-Za-z0-9+/=]/.test(v.slice(head[0].length))) return 'A receipt must be a photo or a PDF';
  return null;
}

// What still has to be filled in before a report can be submitted.
export function missingFields(line: { date?: string | null; category?: string; amount?: number }): string[] {
  return [
    ...(line.date ? [] : ['date']),
    ...(line.category ? [] : ['category']),
    ...(Number(line.amount) > 0 ? [] : ['amount']),
  ];
}

// "date, category and amount"
export const listOf = (words: string[]) =>
  (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

export const lineName = (line: any, index: number) =>
  `line ${index + 1}${line.merchant || line.description ? ` (${line.merchant || line.description})` : ''}`;

// ---- Totals ------------------------------------------------------------------

export const claimedTotal = (lines: { amount: number }[]) =>
  round2(lines.reduce((s, l) => s + Number(l.amount || 0), 0));

// What the employee is owed: lines the company paid itself are left out.
export const reimbursableTotal = (lines: { amount: number; reimbursable: boolean }[]) =>
  claimedTotal(lines.filter(l => l.reimbursable));

// ---- Warnings ----------------------------------------------------------------

export interface OtherLine { id: string; date: string | null; amount: number; reportNumber: string }

// Things worth a look. They never stop a report from being submitted.
export function lineWarnings(
  line: any, settings: ExpenseSettingsLike, report: { periodStart?: string | null; periodEnd?: string | null }, others: OtherLine[] = [],
): string[] {
  const out: string[] = [];
  const amount = Number(line.amount || 0);
  if (settings.receiptAbove != null && amount > settings.receiptAbove && !line.hasReceipt && line.category !== 'MILEAGE') {
    out.push(`No receipt (needed above ${inr(settings.receiptAbove)})`);
  }
  const limit = settings.categoryLimits[line.category];
  if (limit > 0 && amount > limit) out.push(`Over the ${inr(limit)} limit for ${categoryLabel(line.category)}`);
  if (line.date && ((report.periodStart && line.date < report.periodStart) || (report.periodEnd && line.date > report.periodEnd))) {
    out.push('Date is outside the report period');
  }
  const twin = amount > 0 && line.date
    ? others.find(o => o.id !== line.id && o.date === line.date && round2(o.amount) === round2(amount)) : undefined;
  if (twin) out.push(`Possible duplicate: same date and amount in ${twin.reportNumber}`);
  return out;
}

// ---- Settings ----------------------------------------------------------------

export function settingsInput(b: any): ExpenseSettingsLike | string {
  const optional = (v: any, label: string, max: number): number | null | string => {
    if (v === null || v === undefined || str(v) === '') return null;
    const n = round2(Number(v));
    return n >= 0 && n <= max ? n : `${label} must be a number from 0 to ${max.toLocaleString('en-IN')}`;
  };
  const car = optional(b?.carRatePerKm, 'Car rate', 1000);
  if (typeof car === 'string') return car;
  const bike = optional(b?.bikeRatePerKm, 'Bike rate', 1000);
  if (typeof bike === 'string') return bike;
  const receiptAbove = optional(b?.receiptAbove, 'The receipt amount', MAX_AMOUNT);
  if (typeof receiptAbove === 'string') return receiptAbove;
  const categoryLimits: Record<string, number> = {};
  for (const c of EXPENSE_CATEGORIES) {
    const limit = optional(b?.categoryLimits?.[c.value], `The ${c.label} limit`, MAX_AMOUNT);
    if (typeof limit === 'string') return limit;
    if (limit) categoryLimits[c.value] = limit;
  }
  return { carRatePerKm: car || null, bikeRatePerKm: bike || null, receiptAbove, categoryLimits };
}
