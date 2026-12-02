import { describe, it, expect } from 'vitest';
import { checkStudentImport, studentHeaders } from '../studentCalc';

const headers = studentHeaders();
const sheetRow = (row: number, cells: Record<string, any>) => ({ row, cells });

describe('checkStudentImport', () => {
  it('asks for the required columns', () => {
    const r = checkStudentImport(['Name'], [], new Set());
    expect(r.problem).toMatch(/Roll Number/);
  });

  it('reads a new student with qualifications and an internship', () => {
    const r = checkStudentImport(headers, [sheetRow(2, {
      Name: 'Priya', 'Roll Number': '21CS045', 'College Name': 'ABC College', 'Date of Birth': '14-05-2003',
      'PAN Number': 'abcde1234f', 'Aadhaar Number': '1234 1234 1234',
      'SSLC Board': 'State', 'SSLC Year of Passing': 2019, 'SSLC %': 88,
      'Internship Company': 'Acme', 'Internship Duration': '3 months',
    })], new Set());
    const row = r.rows[0];
    expect(row.result).toBe('NEW');
    expect(row.person?.dateOfBirth).toBe('2003-05-14');
    expect(row.person?.panNumber).toBe('ABCDE1234F');
    expect(row.person?.aadharNo).toBe('123412341234');
    expect(row.education).toEqual([{ qualification: 'SSLC', institute: '', board: 'State', toYear: 2019, grade: '88' }]);
    expect(row.internship?.company).toBe('Acme');
  });

  it('marks a known roll number as an update', () => {
    const r = checkStudentImport(headers, [sheetRow(2, { Name: 'P', 'Roll Number': '21cs045', 'College Name': 'C' })], new Set(['21cs045']));
    expect(r.rows[0].result).toBe('UPDATE');
  });

  it('flags bad values and repeated roll numbers', () => {
    const r = checkStudentImport(headers, [
      sheetRow(2, { Name: 'A', 'Roll Number': '1', 'College Name': 'C', 'PAN Number': 'bad', 'HSC Year of Passing': 1800 }),
      sheetRow(3, { Name: 'B', 'Roll Number': '1', 'College Name': 'C' }),
      sheetRow(4, { Name: '', 'Roll Number': '2', 'College Name': 'C', 'Internship Domain': 'Web' }),
    ], new Set());
    expect(r.rows[0].result).toBe('ERROR');
    expect(r.rows[0].messages.join(' ')).toMatch(/PAN/);
    expect(r.rows[0].messages.join(' ')).toMatch(/HSC Year/);
    expect(r.rows[1].messages.join(' ')).toMatch(/repeated/);
    expect(r.rows[2].messages.join(' ')).toMatch(/Name is empty/);
    expect(r.rows[2].messages.join(' ')).toMatch(/Internship Company/);
  });
});
