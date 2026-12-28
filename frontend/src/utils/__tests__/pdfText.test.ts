import { describe, it, expect } from 'vitest';
import { parseReceipt } from '../ocr';
import { piecesToLines } from '../pdfText';

const at = (str: string, x: number, y: number) => ({ str, x, y, height: 10 });

describe('words of a PDF bill', () => {
  it('puts scattered pieces back into lines', () => {
    expect(piecesToLines([
      at('450.00', 400, 100.8), at('HOTEL ANANDA', 50, 700), at(' ', 90, 700), at('Grand Total', 50, 100), at('Date: 05/12/2026', 50, 650),
    ])).toEqual(['HOTEL ANANDA', 'Date: 05/12/2026', 'Grand Total 450.00']);
  });

  it('gives the parser what it needs', () => {
    const text = piecesToLines([
      at('TAX INVOICE', 200, 760), at('Skyline Residency', 50, 740), at('Invoice date 14 Nov 2026', 50, 720), at('Room charges', 50, 500),
      at('4,000.00', 400, 500), at('Total (INR)', 50, 400), at('4,480.00', 400, 400), at('CGST 6%', 50, 450), at('240.00', 400, 450),
    ]).join('\n');
    expect(parseReceipt(text)).toMatchObject({ merchant: 'Skyline Residency', date: '2026-11-14', amount: 4480 });
  });
});
