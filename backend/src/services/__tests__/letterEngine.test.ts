import { describe, it, expect } from 'vitest';
import { createHash } from 'crypto';
import {
  BUILT_IN_TEMPLATES, LETTER_FIELDS, SAMPLE_DATA, builtInTemplate, fieldsUsed, formFields, renderBody, renderInline,
  renderLetter, templateInput, templateProblems, markLetterhead, letterOnPaper, paperOf, isTypedLetter, RETIRED_WORDINGS,
} from '../letterEngine';
import { DOC_TYPES, renderLetter as legacyLetter } from './fixtures/legacyLetters';

const brand = {
  name: 'Acme Systems', tagline: '', addressLine: '4, Race Course Road, Coimbatore', phone: '0422 4000000', email: 'hr@acme.test',
  website: '', logoData: '', brandPrimary: '#4f46e5', brandAccent: '#312e81', signatoryName: 'R. Kumar',
  signatoryDesignation: 'Director', signatureData: '', logoPosition: 'LEFT',
};

describe('field substitution', () => {
  it('puts a field where its name is', () => {
    expect(renderInline('Dear {{recipientName}},', { recipientName: 'Asha' })).toBe('Dear Asha,');
    expect(renderInline('{{designation}} in {{department}}', { designation: 'Developer', department: 'Engineering' }))
      .toBe('Developer in Engineering');
  });

  it('writes dates in full and money in rupees', () => {
    expect(renderInline('{{joiningDate}}', { joiningDate: '2026-04-01' })).toBe('1 April 2026');
    expect(renderInline('{{annualCtc}} per annum', { annualCtc: 600000 })).toBe('₹6,00,000 per annum');
    expect(renderInline('{{monthlyPackage}}', { monthlyPackage: '45000' })).toBe('₹45,000');
  });

  it('makes bold what is between ** marks', () => {
    expect(renderInline('the position of **{{designation}}** at **Acme**', { designation: 'Developer' }))
      .toBe('the position of <strong>Developer</strong> at <strong>Acme</strong>');
    expect(renderInline('within **{{acceptDays}} days**', { acceptDays: 7 })).toBe('within <strong>7 days</strong>');
  });
});

describe('a field with no value', () => {
  it('leaves nothing, or a line to write on for a date', () => {
    expect(renderInline('Department: {{department}}.', {})).toBe('Department: .');
    expect(renderInline('from {{joiningDate}}', {})).toBe('from _______________');
    expect(renderInline('{{annualCtc}}', { annualCtc: 0 })).toBe('');
    expect(renderInline('**{{designation}}**', { designation: '  ' })).toBe('');
  });

  it('uses the words given after | instead', () => {
    expect(renderInline('we found {{pronoun|them}} to be {{conduct|sincere and hardworking}}', {}))
      .toBe('we found them to be sincere and hardworking');
    expect(renderInline('we found {{pronoun|them}}', { pronoun: 'her' })).toBe('we found her');
  });

  it('drops a [[ ]] stretch when a field inside it is empty', () => {
    const text = 'as **{{designation}}**[[ in the **{{department}}** department]] of Acme';
    expect(renderInline(text, { designation: 'Developer', department: 'Engineering' }))
      .toBe('as <strong>Developer</strong> in the <strong>Engineering</strong> department of Acme');
    expect(renderInline(text, { designation: 'Developer' })).toBe('as <strong>Developer</strong> of Acme');
    expect(renderInline('[[{{probationMonths}} months]]', { probationMonths: 0 })).toBe('');
    expect(renderInline('[[{{probationMonths}} months]]', { probationMonths: 6 })).toBe('6 months');
  });

  it('uses the words after || in place of a dropped stretch', () => {
    expect(renderInline('[[{{stipend}} per month||Unpaid]]', { stipend: 8000 })).toBe('₹8,000 per month');
    expect(renderInline('[[{{stipend}} per month||Unpaid]]', {})).toBe('Unpaid');
  });

  it('judges a stretch inside another on its own fields', () => {
    const text = '**{{recipientName}}**[[, a student of **{{collegeName}}**[[ ({{course}})]],]] has completed';
    expect(renderInline(text, { recipientName: 'Asha', collegeName: 'PSG', course: 'B.E.' }))
      .toBe('<strong>Asha</strong>, a student of <strong>PSG</strong> (B.E.), has completed');
    expect(renderInline(text, { recipientName: 'Asha', collegeName: 'PSG' })).toBe('<strong>Asha</strong>, a student of <strong>PSG</strong>, has completed');
    expect(renderInline(text, { recipientName: 'Asha', course: 'B.E.' })).toBe('<strong>Asha</strong> has completed');
  });

  it('drops a paragraph left empty and a table row with no value', () => {
    const body = 'First paragraph.\n\n[[{{terms}}]]\n\n| Designation | {{designation}} |\n| Department | {{department}} |\n| Joining | {{joiningDate}} |';
    const html = renderBody(body, { designation: 'Developer' });
    expect((html.match(/<p /g) || []).length).toBe(1);
    expect(html).toContain('>Designation</td>');
    expect(html).not.toContain('Department');
    expect(html).toContain('_______________'); // a date is asked for, so its row stays
    expect(renderBody('| Department | {{department}} |', {})).toBe('');
    expect(renderBody(body, { designation: 'Developer', terms: 'Subject to verification.' })).toContain('Subject to verification.');
  });
});

describe('a template with markup in it', () => {
  it('shows markup typed in the template as text', () => {
    const html = renderBody('Welcome <b>aboard</b> <script>alert(1)</script> & enjoy.', {});
    expect(html).toContain('&lt;b&gt;aboard&lt;/b&gt;');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; enjoy.');
    expect(html).not.toContain('<script');
    expect(renderInline('<img src=x onerror=alert(1)>', {})).toBe('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('shows markup typed into a field as text', () => {
    const html = renderLetter(builtInTemplate('APPOINTMENT')!, brand, {
      recipientName: '<i>Asha</i>', designation: '<script>x</script>', terms: '<a href="javascript:x">click</a>', letterDate: '2026-10-01',
      recipientAddress: '<b>12</b>, Lake Road', refNo: '<u>1</u>',
    });
    expect(html).not.toMatch(/<script|<a |<i>|<b>|<u>/);
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(html).toContain('&lt;a href=&quot;javascript:x&quot;&gt;click&lt;/a&gt;');
  });

  it('keeps the lines of what was typed on several lines', () => {
    expect(renderInline('{{terms}}', { terms: 'One.\nTwo <b>.' })).toBe('One.<br/>Two &lt;b&gt;.');
    expect(renderBody('Line one\nLine two', {})).toContain('Line one<br/>Line two');
  });

  it('cannot reach anything that is not a listed field', () => {
    expect(templateProblems({ subject: '', salutation: '', body: 'Pay {{bankAccountNumber}} to {{constructor}}' }))
      .toEqual(['{{bankAccountNumber}} is not a field that can be used', '{{constructor}} is not a field that can be used']);
    expect(renderInline('{{constructor}}|{{__proto__}}|{{toString}}', {})).not.toMatch(/function|object/);
  });
});

describe('checking a template', () => {
  const ok = { subject: 'OFFER — {{designation}}', salutation: 'Dear {{recipientName}},', body: 'We offer you **{{designation}}**[[ at {{workLocation}}]].' };

  it('accepts what is well formed', () => {
    expect(templateProblems(ok)).toEqual([]);
    for (const t of BUILT_IN_TEMPLATES) expect(templateProblems(t)).toEqual([]);
  });

  it('names what is left open', () => {
    const problem = (body: string) => templateProblems({ ...ok, body });
    expect(problem('Dear {{recipientName')[0]).toMatch(/not closed with }}/);
    expect(problem('a **bold start')[0]).toMatch(/not closed with \*\*/);
    expect(problem('[[ in {{department}}')[0]).toMatch(/not closed with ]]/);
    expect(problem('department]] here')[0]).toMatch(/no \[\[ before it/);
    expect(problem('[[a||b||c]]')[0]).toMatch(/one \|\| at most/);
    expect(problem('{{first name}}')[0]).toMatch(/is not a field/);
    expect(problem('   ')[0]).toMatch(/no text/);
  });

  it('shows a template that cannot be read as it was typed', () => {
    expect(renderInline('a **bold <start>', {})).toBe('a **bold &lt;start&gt;');
  });

  it('lists the fields used, in order, and the form they need', () => {
    expect(fieldsUsed(ok)).toEqual(['designation', 'recipientName', 'workLocation']);
    expect(formFields(ok).map(f => f.key))
      .toEqual(['refNo', 'letterDate', 'recipientAddress', 'designation', 'workLocation', 'signatoryName', 'signatoryTitle']);
    expect(formFields(builtInTemplate('EXPERIENCE_EMPLOYEE')!).map(f => f.key))
      .toEqual(['refNo', 'letterDate', 'recipientAddress', 'designation', 'joinDate', 'leavingDate', 'workSummary', 'pronoun', 'conduct', 'signatoryName', 'signatoryTitle']);
  });

  it('takes a template as typed, tidied, or says what is wrong', () => {
    expect(templateInput({ name: '  Warning   Letter ', audience: 'CANDIDATE', subject: ' WARNING ', salutation: '', body: 'Dear {{recipientName}}\r\nPlease note.' }))
      .toEqual({ name: 'Warning Letter', audience: 'CANDIDATE', subject: 'WARNING', salutation: '', body: 'Dear {{recipientName}}\nPlease note.' });
    expect(templateInput({ name: '', body: 'x' })).toMatch(/name/);
    expect(templateInput({ name: 'X', body: '{{salary}}' })).toMatch(/\{\{salary\}\} is not a field/);
    expect(templateInput({ name: 'X', audience: 'INTERN', body: 'x' })).toMatchObject({ audience: 'INTERN' });
  });

  it('has one definition for each field', () => {
    const keys = LETTER_FIELDS.map(f => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of Object.keys(SAMPLE_DATA)) expect(keys).toContain(key);
  });
});

// The letters that were fixed in the program must come out the same from
// their starting templates, whatever is and is not filled in. The internship
// offer has since been reworded to follow the Word sample.
describe('starting templates against the letters as they were', () => {
  const flat = (html: string) => html.replace(/\s+/g, ' ').replace(/<strong>\s*<\/strong>/g, '').replace(/\s+/g, ' ')
    .replace(/> </g, '><').replace(/ <\/p>/g, '</p>').trim();

  const full = { ...SAMPLE_DATA, letterDate: '2026-10-02', terms: 'Subject to background verification.' };
  const cases: Record<string, any> = {
    'everything filled': full,
    'only the name': { recipientName: 'Asha', letterDate: '2026-10-02' },
    'no department, location, mentor or optional remarks': {
      ...full, department: '', workLocation: '', mentor: '', terms: '', acceptDays: '', probationMonths: '', noticeDays: '',
      workSummary: '', pronoun: '', conduct: '', performance: '', course: '', stipend: '', annualCtc: '', reportingTo: '',
    },
    'no college': { ...full, collegeName: '' },
    'another signatory, no reference': { ...full, refNo: '', signatoryName: 'S. Priya', signatoryTitle: 'HR Manager', recipientAddress: '' },
  };

  for (const code of Object.keys(DOC_TYPES).filter(c => c !== 'INTERNSHIP_OFFER')) {
    for (const [label, data] of Object.entries(cases)) {
      it(`${code}: ${label}`, () => {
        expect(flat(renderLetter(builtInTemplate(code)!, brand, data))).toBe(flat(legacyLetter(code, brand, data)));
      });
    }
  }

  it('keeps the names and audiences of the five', () => {
    for (const [code, type] of Object.entries(DOC_TYPES)) {
      expect(builtInTemplate(code)).toMatchObject({ name: type.label, audience: type.kinds[0] });
    }
    expect(BUILT_IN_TEMPLATES.map(t => t.code)).toEqual(expect.arrayContaining(['CONFIRMATION', 'RELIEVING']));
  });

  it('writes the employee offer letter as the Word sample, with one salary', () => {
    const html = renderLetter(builtInTemplate('EMPLOYEE_OFFER')!, brand, {
      recipientName: 'Vimal S', designation: 'Implementation Engineer Trainee', monthlyPackage: 18000, joiningDate: '2026-05-04',
      letterDate: '2026-04-27', recipientAddress: '12, Lake View Road', refNo: 'HR/1',
    });
    expect(html).toContain('Your salary will be Rs. 18,000/- (Rupees Eighteen Thousand only per month) all-inclusive at your position');
    expect(html).not.toContain('During the first');
    expect(html).toContain('the position of Implementation Engineer Trainee at Acme Systems.');
    expect(html).toContain('your joining date will be 4th May 2026.');
    expect(html).toContain('within 2 days');
    // No date, reference or address block, and no sign-off of the program's own
    expect(html).not.toContain('27 April 2026');
    expect(html).not.toContain('HR/1');
    expect(html).not.toContain('Lake View Road');
    expect(html).not.toContain('Yours sincerely');
    // Plain black table, no shading
    expect(html).toContain('border:1px solid #000');
    expect(html).not.toContain('#f4f4fb');
  });

  it('writes the employee offer letter with a probation salary', () => {
    const html = renderLetter(builtInTemplate('EMPLOYEE_OFFER')!, brand, {
      recipientName: 'Bharaneedharan C', designation: 'Application Support Engineer', probationMonths: 3, probationSalary: 15000,
      monthlyPackage: 18000, joiningDate: '2026-09-02', acceptDays: 5,
    });
    expect(html).toContain('During the first 3 months of probation period, your salary will be Rs. 15,000/- (Rupees Fifteen Thousand only per month). After a probation period of 3 months your salary will be Rs. 18,000/- (Rupees Eighteen Thousand only per month)');
    expect(html).toContain('your joining date will be 2nd September 2026');
    expect(html).toContain('within 5 days');
  });

  it('signs where the letter says, and prints what follows --- after it', () => {
    const html = renderLetter(builtInTemplate('EMPLOYEE_OFFER')!, brand, { recipientName: 'Vimal S', monthlyPackage: 18000 });
    const regards = html.indexOf('Regards,');
    const documents = html.indexOf('List of documents');
    const sincerely = html.indexOf('Sincerely,');
    expect(regards).toBeGreaterThan(0);
    expect(documents).toBeGreaterThan(regards);
    expect(sincerely).toBeGreaterThan(documents);
    expect(html.indexOf('ACKNOWLEDGEMENT')).toBeGreaterThan(sincerely);
    expect(html.match(/<div>R\. Kumar<\/div>\s*<div>Director<\/div>/g)).toHaveLength(2);
    expect(html).not.toContain('>---<');
    expect(html).toContain('Signature: ______________________________ Date:');
  });

  it('asks a typed letter only for what it prints', () => {
    expect(isTypedLetter(builtInTemplate('EMPLOYEE_OFFER')!)).toBe(true);
    expect(isTypedLetter(builtInTemplate('EMPLOYMENT_OFFER')!)).toBe(false);
    const keys = formFields(builtInTemplate('EMPLOYEE_OFFER')!).map(f => f.key);
    expect(keys).not.toContain('refNo');
    expect(keys).not.toContain('recipientAddress');
    expect(keys).toEqual(expect.arrayContaining(['designation', 'probationMonths', 'probationSalary', 'monthlyPackage', 'joiningDate', 'acceptDays']));
    expect(keys.slice(-2)).toEqual(['signatoryName', 'signatoryTitle']);
  });

  describe('the internship offer letter, as the Word sample', () => {
    const offer = builtInTemplate('INTERNSHIP_OFFER')!;
    const student = {
      recipientName: 'Priya R', rollNumber: '21CS042', course: 'Master of Business Administration', collegeName: 'City College',
      internshipRole: 'Accounts Intern', startDate: '2026-07-01',
    };

    it('is addressed to the student, with every field filled', () => {
      const html = renderLetter(offer, brand, student);
      expect(html).toContain('Priya R<br/>Roll No- 21CS042<br/>Master of Business Administration<br/>City College</p>');
      expect(html.indexOf('Dear Priya R')).toBeGreaterThan(html.indexOf('City College'));
      expect(html).toContain('an internship at our company Acme Systems as Accounts Intern. Your internship starts on 1st July 2026.');
      expect(html).toContain('cannot be construed as an employment offer with Acme Systems.');
      expect(html).not.toMatch(/\{\{|\[\[|\|\||undefined|_{5}/);
    });

    it('leaves no gap for what is not on record', () => {
      const html = renderLetter(offer, brand, { ...student, rollNumber: '', course: '', internshipRole: '' });
      expect(html).toContain('Priya R<br/>City College</p>');
      expect(html).toContain('at our company Acme Systems. Your internship');
    });

    it('has the student sign beside the signatory', () => {
      const html = renderLetter(offer, brand, student);
      expect(html).toMatch(/<div[^>]*>Sincerely,<\/div><div>Accepted by,<\/div>/);
      expect(html).toMatch(/<div>R\. Kumar<\/div>\s*<div>Director<\/div>/);
    });

    it('asks only for what it prints', () => {
      expect(formFields(offer).map(f => f.key))
        .toEqual(['rollNumber', 'course', 'collegeName', 'internshipRole', 'startDate', 'terms', 'signatoryName', 'signatoryTitle']);
    });

    it('replaces the earlier wording where HR has not changed it', () => {
      expect(RETIRED_WORDINGS.INTERNSHIP_OFFER).toHaveLength(1);
      expect(RETIRED_WORDINGS.INTERNSHIP_OFFER).not.toContain(createHash('sha256').update(offer.body).digest('hex'));
    });
  });

  it('leaves a || inside [[ ]] of a sign-off alone', () => {
    expect(renderBody('[[{{mentor}}||Regards]],\n{{signature}}', {})).toContain('<div>Regards,</div>');
  });

  it('remembers the wordings it replaced', () => {
    const now = createHash('sha256').update(builtInTemplate('EMPLOYEE_OFFER')!.body).digest('hex');
    expect(RETIRED_WORDINGS.EMPLOYEE_OFFER).toHaveLength(2);
    expect(RETIRED_WORDINGS.EMPLOYEE_OFFER).not.toContain(now);
  });

  it('starts a new page at ===, and shows nothing for it', () => {
    const html = renderBody('One\n\n===\n\nTwo', {});
    expect(html.match(/data-page-break/g)).toHaveLength(1);
    expect(html).toContain('break-before:page');
    expect(html).not.toContain('===');
  });

  it('puts the documents list of the employee offer letter on page 2, as the Word sample', () => {
    const html = renderLetter(builtInTemplate('EMPLOYEE_OFFER')!, brand, { recipientName: 'Vimal S', monthlyPackage: 18000 });
    const pageBreak = html.indexOf('data-page-break');
    expect(html.indexOf('Regards,')).toBeLessThan(pageBreak);
    expect(html.indexOf('List of documents')).toBeGreaterThan(pageBreak);
    expect(html.match(/data-page-break/g)).toHaveLength(1);
  });

  it('keeps table rows, sign-offs and the acknowledgement of a typed letter whole on a page', () => {
    const html = renderLetter(builtInTemplate('EMPLOYEE_OFFER')!, brand, { recipientName: 'Vimal S', monthlyPackage: 18000 });
    expect(html.match(/<tr style="break-inside:avoid;/g)).toHaveLength(9);
    expect(html.match(/break-inside:avoid;page-break-inside:avoid;">\s*<div>(Regards|Sincerely),/g)).toHaveLength(2);
    expect(html).toMatch(/break-inside:avoid;page-break-inside:avoid;"><p[^>]*><strong>ACKNOWLEDGEMENT/);
  });

  it('marks the heading once, and blanks it for the printed letterhead', () => {
    const html = renderLetter(builtInTemplate('EMPLOYEE_OFFER')!, brand, { recipientName: 'Vimal S' });
    const marked = markLetterhead(html);
    expect(marked.match(/data-letterhead/g)).toHaveLength(1);
    expect(markLetterhead(marked)).toBe(marked);
    expect(letterOnPaper(html, 'plain')).toBe(marked);
    const blank = letterOnPaper(html, 'letterhead');
    expect(blank).toContain('<div data-letterhead style="visibility:hidden;border-bottom:3px solid');
    expect(blank).toContain('Acme Systems'); // still there, only hidden, so the space is kept
    expect(paperOf('letterhead')).toBe('letterhead');
    expect(paperOf('anything else')).toBe('plain');
    expect(paperOf(undefined)).toBe('plain');
  });

  it('writes the two new letters', () => {
    const confirmation = renderLetter(builtInTemplate('CONFIRMATION')!, brand, full);
    expect(confirmation).toContain('are confirmed with effect from <strong>1 October 2026</strong>');
    expect(confirmation).toContain('60 days');
    const relieving = renderLetter(builtInTemplate('RELIEVING')!, brand, { ...full, resignationDate: '' });
    expect(relieving).toContain('reference to your resignation from the position of <strong>Software Engineer</strong>');
    expect(relieving).toContain('close of working hours on <strong>30 September 2026</strong>');
  });
});
