import { describe, it, expect } from 'vitest';
import {
  NO_SETTINGS, claimedTotal, lineInput, lineWarnings, listOf, missingFields, receiptProblem, reimbursableTotal, settingsInput,
} from '../expenseCalc';
import { gstinCheckChar } from '../masters';

const settings = { carRatePerKm: 9, bikeRatePerKm: 3.5, receiptAbove: 500, categoryLimits: { FOOD: 1000 } };
const base = { date: '2026-12-01', category: 'FOOD', amount: '250.505', merchant: ' Saravana Bhavan ' };
const GSTIN = '33AABCU9603R1Z' + gstinCheckChar('33AABCU9603R1Z');

describe('expense line input', () => {
  it('cleans a good line and defaults to reimbursable', () => {
    expect(lineInput(base, settings)).toMatchObject({ amount: 250.51, merchant: 'Saravana Bhavan', reimbursable: true, gstAmount: null, clientId: null });
    expect(lineInput({ ...base, reimbursable: false }, settings)).toMatchObject({ reimbursable: false });
  });

  it('needs a date, category and amount', () => {
    expect(lineInput({ ...base, date: '' }, settings)).toBe('Date is required');
    expect(lineInput({ ...base, date: '2026-02-30' }, settings)).toBe('The date is not valid');
    expect(lineInput({ ...base, category: '' }, settings)).toBe('Category is required');
    expect(lineInput({ ...base, category: 'YACHT' }, settings)).toBe('Pick a category from the list');
    for (const amount of ['', 0, -5, 'abc']) expect(lineInput({ ...base, amount }, settings)).toBe('A positive amount is required');
  });

  it('lets a scanned draft be incomplete, and drops a misread GST number', () => {
    const line = lineInput({ amount: null, gstin: '33AABCU9603R1Z0' }, settings, { draft: true });
    expect(line).toMatchObject({ date: null, category: '', amount: 0, gstin: '' });
    expect(missingFields(line as any)).toEqual(['date', 'category', 'amount']);
  });

  it('checks the GST number and amount', () => {
    expect(lineInput({ ...base, gstin: GSTIN.toLowerCase(), gstAmount: 12 }, settings)).toMatchObject({ gstin: GSTIN, gstAmount: 12 });
    expect(lineInput({ ...base, gstin: '33AABCU9603R1Z' }, settings)).toMatch(/not valid/);
    expect(lineInput({ ...base, gstAmount: 300 }, settings)).toMatch(/less than/);
  });

  it('works out mileage itself, whatever amount was sent', () => {
    expect(lineInput({ ...base, category: 'MILEAGE', vehicle: 'CAR', distanceKm: 42.5, amount: 99999 }, settings))
      .toMatchObject({ amount: 382.5, ratePerKm: 9, merchant: '' });
    expect(lineInput({ ...base, category: 'MILEAGE', vehicle: 'CAR', distanceKm: 0 }, settings)).toBe('Enter the distance in km');
    expect(lineInput({ ...base, category: 'MILEAGE', vehicle: 'CAR', distanceKm: 5 }, NO_SETTINGS)).toMatch(/No rate per km/);
  });

  it('keeps the rate of a saved mileage line until the vehicle changes', () => {
    const before = { date: '2026-12-01', category: 'MILEAGE', vehicle: 'CAR', distanceKm: 10, ratePerKm: 7, amount: 70 };
    expect(lineInput({ distanceKm: 20 }, settings, { before })).toMatchObject({ ratePerKm: 7, amount: 140 });
    expect(lineInput({ vehicle: 'BIKE' }, settings, { before })).toMatchObject({ ratePerKm: 3.5, amount: 35 });
  });

  it('keeps fields left out of an edit', () => {
    const before = { ...base, amount: 100, reimbursable: false, billNumber: 'B-1' };
    expect(lineInput({ amount: 120 }, settings, { before })).toMatchObject({ amount: 120, reimbursable: false, billNumber: 'B-1' });
  });
});

describe('receipts', () => {
  it('takes photos and PDFs only', () => {
    expect(receiptProblem('')).toBeNull();
    expect(receiptProblem('data:image/jpeg;base64,AAAA')).toBeNull();
    expect(receiptProblem('data:application/pdf;base64,AAAA')).toBeNull();
    expect(receiptProblem('data:image/jpeg;base64,AA" onerror="x')).toMatch(/photo or a PDF/);
    expect(receiptProblem('data:image/svg+xml;base64,AAAA')).toMatch(/photo or a PDF/);
    expect(receiptProblem('data:image/png;base64,' + 'A'.repeat(11_000_000))).toMatch(/8 MB/);
  });
});

describe('totals and warnings', () => {
  it('leaves company-paid lines out of what is owed', () => {
    const lines = [{ amount: 100.1, reimbursable: true }, { amount: 50, reimbursable: false }, { amount: 0.2, reimbursable: true }];
    expect(claimedTotal(lines)).toBe(150.3);
    expect(reimbursableTotal(lines)).toBe(100.3);
  });

  it('warns about receipts, limits, dates and duplicates', () => {
    const line = { id: 'a', date: '2026-12-10', category: 'FOOD', amount: 1200, hasReceipt: false };
    const report = { periodStart: '2026-12-01', periodEnd: '2026-12-05' };
    expect(lineWarnings(line, settings, report, [
      { id: 'a', date: '2026-12-10', amount: 1200, reportNumber: 'ER-1' },
      { id: 'b', date: '2026-12-10', amount: 1200, reportNumber: 'ER-2' },
    ])).toEqual([
      'No receipt (needed above ₹500)', 'Over the ₹1,000 limit for Food & Meals',
      'Date is outside the report period', 'Possible duplicate: same date and amount in ER-2',
    ]);
    expect(lineWarnings(line, NO_SETTINGS, {})).toEqual([]);
    expect(lineWarnings({ ...line, category: 'MILEAGE' }, settings, {})).toEqual([]);
  });

  it('reads a list out as a sentence', () => {
    expect(listOf(['amount'])).toBe('amount');
    expect(listOf(['date', 'category', 'amount'])).toBe('date, category and amount');
  });

  it('reads settings, blank meaning no rule', () => {
    expect(settingsInput({ carRatePerKm: '9', bikeRatePerKm: '', receiptAbove: 0, categoryLimits: { FOOD: '800', NOPE: 5 } }))
      .toEqual({ carRatePerKm: 9, bikeRatePerKm: null, receiptAbove: 0, categoryLimits: { FOOD: 800 } });
    expect(settingsInput({ carRatePerKm: -1 })).toMatch(/Car rate/);
  });
});
