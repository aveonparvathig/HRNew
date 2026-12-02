// Student placement sheet: export every intern with their qualifications and
// internships, a template to fill in, and a checked import (new students are
// added, an existing roll number is updated). HR only.
import { Response } from 'express';
import { prisma } from '../config/database';
import { logPayrollAudit } from '../services/payroll/audit';
import { readSheet, sendWorkbook, templateWorkbook } from '../services/sheets';
import {
  EDU_FIELDS, INTERNSHIP_FIELDS, QUALIFICATIONS, STUDENT_COLUMNS, STUDENT_TEXT_KEYS,
  checkStudentImport, eduHeader, studentHeaders,
} from '../services/studentCalc';

const today = () => new Date().toISOString().slice(0, 10);

export const studentController = {
  async template(_req: any, res: Response) {
    const columns = [
      ...STUDENT_COLUMNS.map(c => ({
        header: c.header, example: c.example,
        asText: STUDENT_TEXT_KEYS.includes(c.key),
        note: c.required ? 'Required' : c.type === 'date' ? 'A date, e.g. 2026-01-05 or 05-01-2026' : '',
      })),
      ...QUALIFICATIONS.flatMap(q => EDU_FIELDS.map(f => ({
        header: eduHeader(q, f.suffix), example: '',
        note: f.key === 'toYear' ? 'A four-digit year' : '',
      }))),
      ...INTERNSHIP_FIELDS.map(f => ({ header: f.header, example: '', note: '' })),
    ];
    const wb = await templateWorkbook('Students', columns, [columns.map(c => c.example || '')], [
      'One row per student. Roll Number is the key: a roll number already on record updates that student.',
      'Qualification columns are optional. Leave a qualification blank if it does not apply.',
      'Internship columns hold one internship; add more on the student page.',
    ]);
    await sendWorkbook(res, wb, 'students-template.xlsx');
  },

  async exportXlsx(req: any, res: Response) {
    const orgId = req.user?.organizationId;
    const people = await prisma.person.findMany({
      where: { organizationId: orgId, kind: 'INTERN' },
      omit: { photoData: true },
      orderBy: { name: 'asc' },
    });
    const ids = people.map(p => p.id);
    const education = await prisma.education.findMany({ where: { organizationId: orgId, personId: { in: ids } }, orderBy: { sortOrder: 'asc' } });
    const internships = await prisma.internship.findMany({ where: { organizationId: orgId, personId: { in: ids } }, orderBy: { sortOrder: 'asc' } });
    const headers = studentHeaders();
    const Excel = await import('exceljs');
    const wb = new Excel.Workbook();
    const ws = wb.addWorksheet('Students', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.addRow(headers);
    ws.getRow(1).font = { bold: true };
    headers.forEach((h, i) => { ws.getColumn(i + 1).width = Math.max(14, h.length + 3); });
    for (const p of people) {
      const row: any[] = STUDENT_COLUMNS.map(c => {
        const v = (p as any)[c.key];
        return v ?? '';
      });
      for (const q of QUALIFICATIONS) {
        const e = education.find(x => x.personId === p.id && x.qualification.toLowerCase() === q.toLowerCase());
        row.push(e?.institute ?? '', e?.board ?? '', e?.toYear ?? '', e?.grade ?? '');
      }
      const first = internships.find(x => x.personId === p.id);
      row.push(first?.company ?? '', first?.domain ?? '', first?.technology ?? '', first?.duration ?? '');
      ws.addRow(row);
    }
    await sendWorkbook(res, wb, `students-${today()}.xlsx`);
  },

  // dryRun (the default) only checks the sheet; dryRun: false saves it
  async importSheet(req: any, res: Response) {
    const organizationId = req.user?.organizationId;
    const b = req.body || {};
    const dryRun = b.dryRun !== false;
    const sheet = await readSheet(b.fileBase64);
    const existing = await prisma.person.findMany({
      where: { organizationId, kind: 'INTERN', rollNumber: { not: '' } }, select: { id: true, rollNumber: true },
    });
    const idOfRoll = new Map(existing.map(p => [p.rollNumber.toLowerCase(), p.id]));
    const check = checkStudentImport(sheet.headers, sheet.rows, new Set(idOfRoll.keys()));
    const counts: Record<string, number> = {};
    for (const r of check.rows) counts[r.result] = (counts[r.result] || 0) + 1;
    const view = (r: any, saved?: string) => ({ row: r.row, name: r.name, rollNumber: r.rollNumber, result: saved || r.result, messages: r.messages });
    if (check.problem || dryRun) {
      return res.json({ dryRun: true, problem: check.problem, counts, results: check.rows.map(r => view(r)) });
    }

    const results: any[] = [];
    for (const r of check.rows) {
      if (r.result === 'ERROR') { results.push(view(r)); continue; }
      try {
        const data = { ...r.person } as any;
        let personId = idOfRoll.get(r.rollNumber.toLowerCase());
        if (personId) {
          await prisma.person.update({ where: { id: personId }, data });
        } else {
          const created = await prisma.person.create({ data: { ...data, organizationId, kind: 'INTERN' } });
          personId = created.id;
        }
        for (const e of r.education || []) {
          const found = await prisma.education.findFirst({
            where: { organizationId, personId, qualification: { equals: e.qualification, mode: 'insensitive' } },
          });
          if (found) await prisma.education.update({ where: { id: found.id }, data: e });
          else await prisma.education.create({ data: { ...e, organizationId, personId, sortOrder: QUALIFICATIONS.indexOf(e.qualification as any) } });
        }
        if (r.internship) {
          const found = await prisma.internship.findFirst({ where: { organizationId, personId, company: { equals: r.internship.company, mode: 'insensitive' } } });
          if (found) await prisma.internship.update({ where: { id: found.id }, data: r.internship });
          else {
            const n = await prisma.internship.count({ where: { organizationId, personId } });
            await prisma.internship.create({ data: { ...r.internship, organizationId, personId, sortOrder: n } });
          }
        }
        results.push(view(r, r.result === 'NEW' ? 'ADDED' : 'UPDATED'));
      } catch {
        results.push({ ...view(r, 'ERROR'), messages: ['Could not be saved'] });
      }
    }
    const summary: Record<string, number> = {};
    for (const r of results) summary[r.result] = (summary[r.result] || 0) + 1;
    await logPayrollAudit(req, [{
      action: 'IMPORT_RUN', field: `Students · ${String(b.fileName || 'Unnamed file').slice(0, 120)}`,
      newValue: Object.entries(summary).map(([k, n]) => `${n} ${k.toLowerCase()}`).join(', ') || 'nothing',
    }]);
    res.status(201).json({ dryRun: false, counts: summary, results });
  },
};
