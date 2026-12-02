// Student placement sheet: the columns of the export / import workbook and
// the row-by-row check of an import. Pure, so it is tested without a database.
import { dateCell, textCell } from './importCalc';

// The four qualifications every student sheet carries, in order
export const QUALIFICATIONS = ['SSLC', 'HSC', 'UG', 'PG'] as const;

export interface StudentColumn {
  key: string; // field on Person
  header: string;
  type?: 'date';
  required?: boolean;
  example?: string;
}

export const STUDENT_COLUMNS: StudentColumn[] = [
  { key: 'name', header: 'Name', required: true, example: 'Priya Raman' },
  { key: 'rollNumber', header: 'Roll Number', required: true, example: '21CS045' },
  { key: 'dateOfBirth', header: 'Date of Birth', type: 'date', example: '2003-05-14' },
  { key: 'startDate', header: 'Date of Joining', type: 'date', example: '2026-01-05' },
  { key: 'technologies', header: 'Technology Known', example: 'React, Node.js' },
  { key: 'fatherName', header: 'Parent Name', example: 'S. Raman' },
  { key: 'gender', header: 'Gender', example: 'Female' },
  { key: 'phone', header: 'Contact Number', example: '9876543210' },
  { key: 'placementCoordinator', header: 'Placement Coordinator Name' },
  { key: 'placementCoordinatorNo', header: 'Placement Coordinator Contact' },
  { key: 'maritalStatus', header: 'Marital Status', example: 'Single' },
  { key: 'panNumber', header: 'PAN Number', example: 'ABCDE1234F' },
  { key: 'aadharNo', header: 'Aadhaar Number', example: '123412341234' },
  { key: 'email', header: 'Email ID', example: 'priya@example.com' },
  { key: 'emergencyNo', header: 'Emergency Number' },
  { key: 'bloodGroup', header: 'Blood Group', example: 'B+' },
  { key: 'permanentAddress', header: 'Permanent Address' },
  { key: 'tempAddress', header: 'Temporary Address' },
  { key: 'collegeName', header: 'College Name', required: true },
  { key: 'collegeAddress', header: 'College Address' },
  { key: 'hodName', header: 'HOD Name' },
  { key: 'collegePhone', header: 'College Contact Number' },
  { key: 'collegeEmail', header: 'College Email ID' },
  { key: 'course', header: 'Course', example: 'B.E. CSE' },
];

// Columns kept as text so numbers keep their leading zeros
export const STUDENT_TEXT_KEYS = ['rollNumber', 'phone', 'aadharNo', 'emergencyNo', 'placementCoordinatorNo', 'collegePhone'];

// Per qualification: institution, board, year of passing, percentage
export const EDU_FIELDS = [
  { suffix: 'Institution', key: 'institute' },
  { suffix: 'Board', key: 'board' },
  { suffix: 'Year of Passing', key: 'toYear' },
  { suffix: '%', key: 'grade' },
] as const;
export const eduHeader = (q: string, suffix: string) => `${q} ${suffix}`;

export const INTERNSHIP_FIELDS = [
  { header: 'Internship Company', key: 'company' },
  { header: 'Internship Domain', key: 'domain' },
  { header: 'Internship Technology', key: 'technology' },
  { header: 'Internship Duration', key: 'duration' },
] as const;

export function studentHeaders(): string[] {
  return [
    ...STUDENT_COLUMNS.map(c => c.header),
    ...QUALIFICATIONS.flatMap(q => EDU_FIELDS.map(f => eduHeader(q, f.suffix))),
    ...INTERNSHIP_FIELDS.map(f => f.header),
  ];
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9%]+/g, '');

export interface StudentRow {
  row: number;
  name: string;
  rollNumber: string;
  result: 'NEW' | 'UPDATE' | 'ERROR';
  messages: string[];
  person?: Record<string, any>;
  education?: { qualification: string; institute: string; board: string; toYear: number | null; grade: string }[];
  internship?: { company: string; domain: string; technology: string; duration: string } | null;
}

// Checks every row of the sheet. existingRolls: roll numbers already on
// record, which make a row an update rather than a new student.
export function checkStudentImport(
  headers: string[], rows: { row: number; cells: Record<string, any> }[], existingRolls: Set<string>,
): { problem: string; rows: StudentRow[] } {
  const byNorm = new Map(headers.map(h => [norm(h), h]));
  const col = (header: string) => byNorm.get(norm(header));
  const missingHeaders = STUDENT_COLUMNS.filter(c => c.required && !col(c.header)).map(c => c.header);
  if (missingHeaders.length) return { problem: `The sheet needs these columns: ${missingHeaders.join(', ')}`, rows: [] };

  const seen = new Set<string>();
  const out: StudentRow[] = rows.map(sheetRow => {
    const get = (header: string) => { const h = col(header); return h ? sheetRow.cells[h] : undefined; };
    const messages: string[] = [];
    const person: Record<string, any> = {};
    for (const c of STUDENT_COLUMNS) {
      if (!col(c.header)) continue;
      if (c.type === 'date') {
        const d = dateCell(get(c.header));
        if (d === null) messages.push(`${c.header} is not a date`);
        else person[c.key] = d || null;
      } else {
        person[c.key] = textCell(get(c.header));
      }
    }
    const name = String(person.name || '');
    const rollNumber = String(person.rollNumber || '');
    if (!name) messages.push('Name is empty');
    if (!rollNumber) messages.push('Roll Number is empty');
    if (!person.collegeName) messages.push('College Name is empty');
    if (person.panNumber && !/^[A-Z]{5}[0-9]{4}[A-Z]$/i.test(String(person.panNumber))) messages.push('PAN Number should look like ABCDE1234F');
    if (person.aadharNo && !/^\d{12}$/.test(String(person.aadharNo).replace(/\s+/g, ''))) messages.push('Aadhaar Number should be 12 digits');
    if (person.email && !/^\S+@\S+\.\S+$/.test(String(person.email))) messages.push('Email ID is not valid');
    if (person.panNumber) person.panNumber = String(person.panNumber).toUpperCase();
    if (person.aadharNo) person.aadharNo = String(person.aadharNo).replace(/\s+/g, '');
    const key = rollNumber.toLowerCase();
    if (key) {
      if (seen.has(key)) messages.push('This roll number is repeated in the sheet');
      seen.add(key);
    }

    const education: NonNullable<StudentRow['education']> = [];
    for (const q of QUALIFICATIONS) {
      const e = {
        qualification: q,
        institute: textCell(get(eduHeader(q, 'Institution'))),
        board: textCell(get(eduHeader(q, 'Board'))),
        toYear: null as number | null,
        grade: textCell(get(eduHeader(q, '%'))),
      };
      const y = textCell(get(eduHeader(q, 'Year of Passing')));
      if (y) {
        const n = Number(y);
        if (!Number.isInteger(n) || n < 1950 || n > new Date().getFullYear() + 10) messages.push(`${q} Year of Passing is not a valid year`);
        else e.toYear = n;
      }
      if (e.institute || e.board || e.toYear || e.grade) education.push(e);
    }
    const internship = {
      company: textCell(get('Internship Company')), domain: textCell(get('Internship Domain')),
      technology: textCell(get('Internship Technology')), duration: textCell(get('Internship Duration')),
    };
    const hasInternship = Boolean(internship.company || internship.domain || internship.technology || internship.duration);
    if (hasInternship && !internship.company) messages.push('Internship Company is empty');

    return {
      row: sheetRow.row, name, rollNumber,
      result: messages.length ? 'ERROR' : existingRolls.has(key) ? 'UPDATE' : 'NEW',
      messages, person, education, internship: hasInternship ? internship : null,
    };
  });
  return { problem: '', rows: out };
}
