import { describe, it, expect } from 'vitest';
import {
  periodLines, lineAmounts, draftTotals, advanceFor, previousPendingFor, periodDetail,
  SERVICE_PRESETS, OTHER_SERVICE, serviceOf, serviceLine,
} from '../proformaLines';

const row2526 = {
  id: 'b1', academicYear: '2025-2026', periodLabel: '2025-2026',
  overrideAmounts: false, studentCount: 9263, rate: 250, taxableValue: 2315750, oneTimePayment: 0,
};

describe('periodLines', () => {
  it('bills students × rate per student (the 2025-2026 row)', () => {
    const [l] = periodLines(row2526);
    expect(l).toMatchObject({ billingId: 'b1', qty: '9263', rate: '250', gst: true, detail: 'Academic Year 2025 - 26' });
    expect(lineAmounts(l)).toEqual({ taxable: 2315750, gst: 416835, total: 2732585 });
  });

  it('bills a fixed-fee row as qty 1 at the taxable value', () => {
    const [l] = periodLines({ ...row2526, overrideAmounts: true, taxableValue: 50000 });
    expect(l).toMatchObject({ qty: '1', rate: '50000' });
  });

  it('adds the one-time fee as its own line without GST', () => {
    const lines = periodLines({ ...row2526, oneTimePayment: 25000 });
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({ billingId: 'b1', qty: '1', rate: '25000', gst: false });
  });

  it('labels custom periods by their label', () => {
    expect(periodDetail({ periodType: 'CUSTOM', academicYear: '2026-02-04', periodLabel: '04 Feb 2026 → 03 Feb 2027' }))
      .toBe('Period 04 Feb 2026 → 03 Feb 2027');
  });
});

describe('draftTotals', () => {
  it('reproduces proforma 018: 2092 × 100, advance 1,00,000', () => {
    const t = draftTotals([{ qty: '2092', rate: '100', gst: true }], true, 100000);
    expect(t).toEqual({
      subtotal: 209200, gst: 37656, cgst: 18828, sgst: 18828, igst: 0,
      total: 246856, previousPending: 0, totalDue: 246856, advance: 100000, balanceDue: 146856,
    });
  });

  it('adds previous pending after the grand total, without GST (the 2025-2026 row)', () => {
    const t = draftTotals([{ qty: '9263', rate: '250', gst: true }], true, 1000000, 250000);
    expect(t).toMatchObject({
      subtotal: 2315750, gst: 416835, total: 2732585,
      previousPending: 250000, totalDue: 2982585, advance: 1000000, balanceDue: 1982585,
    });
  });

  it('uses IGST for another state', () => {
    expect(draftTotals([{ qty: '1', rate: '100', gst: true }], false)).toMatchObject({ cgst: 0, sgst: 0, igst: 18 });
  });
});

describe('service lines', () => {
  it('starts as Support, qty 1, with GST', () => {
    expect(serviceLine('k')).toEqual({
      key: 'k', billingId: null, description: 'Support charges', detail: '', qty: '1', rate: '', gst: true,
    });
    expect(serviceLine('k', 'DATA_MIGRATION').description).toBe('Data migration charges');
    expect(serviceLine('k', OTHER_SERVICE).description).toBe('');
  });

  it('reads the service back from the description; own words are Other', () => {
    for (const p of SERVICE_PRESETS) expect(serviceOf(p.text)).toBe(p.value);
    expect(serviceOf(' Training charges ')).toBe('TRAINING');
    expect(serviceOf('Support charges for 2026-27')).toBe(OTHER_SERVICE);
    expect(serviceOf('')).toBe(OTHER_SERVICE);
  });

  it('adds 18% GST on the amount', () => {
    expect(lineAmounts({ ...serviceLine('k'), rate: '50000' })).toEqual({ taxable: 50000, gst: 9000, total: 59000 });
    const t = draftTotals([
      { ...serviceLine('a'), rate: '50000' },
      { ...serviceLine('b', 'DATA_MIGRATION'), rate: '25000' },
    ], true);
    expect(t).toMatchObject({ subtotal: 75000, gst: 13500, cgst: 6750, sgst: 6750, igst: 0, total: 88500 });
  });
});

describe('advanceFor', () => {
  it('sums payments on the ticked periods only', () => {
    const billings = [{ id: 'a', received: 1000000 }, { id: 'b', received: 0 }, { id: 'c', received: 5 }];
    expect(advanceFor(billings, new Set(['a', 'b']))).toBe(1000000);
    expect(advanceFor(billings, new Set())).toBe(0);
  });
});

describe('previousPendingFor', () => {
  it('sums the carry-forward on the ticked periods only', () => {
    const billings = [{ id: 'a', previousPending: 250000 }, { id: 'b', previousPending: 0 }, { id: 'c', previousPending: 7 }];
    expect(previousPendingFor(billings, new Set(['a', 'b']))).toBe(250000);
    expect(previousPendingFor(billings, new Set())).toBe(0);
  });
});
