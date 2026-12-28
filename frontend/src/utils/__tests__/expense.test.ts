import { describe, it, expect } from 'vitest';
import { applyScan, emptyLine, isBlankRow, isValidGstin, lineErrors, mileageRate } from '../expense';

const good = emptyLine({ date: '2026-12-01', category: 'FOOD', amount: '100' });
const scan = { amount: 450, date: '2026-11-20', merchant: 'HOTEL SARAVANA', gstin: '' };

describe('expense line form', () => {
  it('asks for a date, category and amount', () => {
    expect(Object.keys(lineErrors(emptyLine(), null))).toEqual(['date', 'category', 'amount']);
    expect(lineErrors(good, null)).toEqual({});
  });

  it('asks for km and a rate on mileage, not an amount', () => {
    const m = emptyLine({ date: '2026-12-01', category: 'MILEAGE' });
    expect(Object.keys(lineErrors(m, null))).toEqual(['distanceKm', 'vehicle']);
    expect(lineErrors({ ...m, distanceKm: '12' }, 9)).toEqual({});
  });

  it('checks GST against the amount', () => {
    expect(lineErrors({ ...good, gstAmount: '100' }, null).gstAmount).toBeTruthy();
    expect(lineErrors({ ...good, gstin: '33ABC' }, null).gstin).toBeTruthy();
  });

  it('never replaces what the user typed with what the scan read', () => {
    const next = applyScan({ ...good, merchant: 'My cafe' }, scan, new Set(['merchant', 'amount']));
    expect(next).toMatchObject({ merchant: 'My cafe', amount: '100', date: '2026-11-20' });
  });

  it('uses a scanned GST number only when its check character fits', () => {
    expect(isValidGstin('33AABCU9603R1ZU')).toBe(true);
    expect(applyScan(good, { ...scan, gstin: '33AABCU9603R1ZU' }, new Set()).gstin).toBe('33AABCU9603R1ZU');
    expect(applyScan(good, { ...scan, gstin: '33AABCU9608R1ZU' }, new Set()).gstin).toBe('');
  });

  it('prices a saved mileage line at its own rate until the vehicle changes', () => {
    const saved = { category: 'MILEAGE', vehicle: 'CAR', ratePerKm: 7 };
    const settings = { carRatePerKm: 9, bikeRatePerKm: 4 };
    expect(mileageRate(emptyLine({ vehicle: 'CAR' }), settings, saved)).toBe(7);
    expect(mileageRate(emptyLine({ vehicle: 'BIKE' }), settings, saved)).toBe(4);
    expect(mileageRate(emptyLine(), null)).toBeNull();
  });

  it('knows an untouched grid row', () => {
    expect(isBlankRow(emptyLine())).toBe(true);
    expect(isBlankRow(emptyLine({ description: 'x' }))).toBe(false);
  });
});
