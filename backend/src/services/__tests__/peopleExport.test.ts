import { describe, it, expect } from 'vitest';
import {
  DEFAULT_FIELD_KEYS, EXPORT_FIELDS, buildRows, csvCell, exportFieldGroups, pickFields, toCsv,
} from '../peopleExport';

const person = {
  employeeNo: 'E001', name: 'Asha, R', employmentStatus: 'RESIGNED',
  isPfApplicable: true, isEsiEligible: false, noticePeriodDays: null,
  manager: { name: 'Kumar' }, workLocation: null, phone: '+91 98400 12345',
};

describe('people export fields', () => {
  it('has unique keys, and defaults that exist', () => {
    const keys = EXPORT_FIELDS.map(f => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of DEFAULT_FIELD_KEYS) expect(keys).toContain(k);
  });

  it('groups every field once, in order', () => {
    const groups = exportFieldGroups();
    expect(groups[0].name).toBe('Basic');
    expect(groups.flatMap(g => g.fields.map(f => f.key))).toEqual(EXPORT_FIELDS.map(f => f.key));
  });

  it('keeps the order asked for and drops unknown or repeated keys', () => {
    const fields = pickFields(['name', 'nope', 'employeeNo', 'name', 42]);
    expect(fields.map(f => f.key)).toEqual(['name', 'employeeNo']);
    expect(pickFields('name')).toEqual([]);
  });

  it('builds rows with labels, Yes/No and blanks', () => {
    const fields = pickFields(['name', 'active', 'isPfApplicable', 'isEsiEligible', 'manager', 'workLocation', 'noticePeriodDays']);
    const { headers, rows } = buildRows([person], fields);
    expect(headers).toEqual(['Name', 'Active', 'PF Applicable', 'ESI Eligible', 'Reporting Manager', 'Work Location', 'Notice Period (days)']);
    expect(rows).toEqual([['Asha, R', 'No', 'Yes', 'No', 'Kumar', '', '']]);
  });
});

describe('people export CSV', () => {
  it('quotes commas, quotes and line breaks', () => {
    expect(csvCell('Asha, R')).toBe('"Asha, R"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('a\nb')).toBe('"a\nb"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(25000)).toBe('25000');
  });

  it('stops a cell being read as a formula, but leaves phone numbers alone', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('@cmd')).toBe("'@cmd");
    expect(csvCell('+cmd|x')).toBe("'+cmd|x");
    expect(csvCell('+91 98400 12345')).toBe('+91 98400 12345');
    expect(csvCell('-5')).toBe('-5');
  });

  it('writes a UTF-8 file with a header line', () => {
    const { headers, rows } = buildRows([person], pickFields(['employeeNo', 'name']));
    expect(toCsv(headers, rows)).toBe('\uFEFFEmployee Code,Name\r\nE001,"Asha, R"');
  });
});
