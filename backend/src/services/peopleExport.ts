// The fields HR can pick for the employee export. One catalogue feeds both
// the picker on the People page and the file that is written, so the two
// can never disagree about what a field is called or holds.

export interface ExportField {
  key: string;
  label: string;
  group: string;
  get: (p: any) => any;
}

const INACTIVE = new Set(['RESIGNED', 'TERMINATED']);
const yesNo = (v: any) => (v ? 'Yes' : 'No');

const group = (name: string, fields: [string, string, (p: any) => any][]): ExportField[] =>
  fields.map(([key, label, get]) => ({ key, label, group: name, get }));

export const EXPORT_FIELDS: ExportField[] = [
  ...group('Basic', [
    ['employeeNo', 'Employee Code', p => p.employeeNo],
    ['name', 'Name', p => p.name],
    ['title', 'Title', p => p.title],
    ['gender', 'Gender', p => p.gender],
    ['designation', 'Designation', p => p.designation],
    ['department', 'Department', p => p.department],
    ['grade', 'Grade', p => p.grade],
    ['workLocation', 'Work Location', p => p.workLocation?.name],
    ['manager', 'Reporting Manager', p => p.manager?.name],
    ['employmentType', 'Employment Type', p => p.employmentType],
    ['employmentStatus', 'Employment Status', p => p.employmentStatus],
    ['active', 'Active', p => (INACTIVE.has(p.employmentStatus) ? 'No' : 'Yes')],
  ]),
  ...group('Dates', [
    ['joinDate', 'Date of Joining', p => p.joinDate],
    ['confirmationDate', 'Confirmation Date', p => p.confirmationDate],
    ['leavingDate', 'Relieving Date', p => p.leavingDate],
    ['firstHireDate', 'First Hire Date', p => p.firstHireDate],
    ['probationMonths', 'Probation (months)', p => p.probationMonths || ''],
    ['noticePeriodDays', 'Notice Period (days)', p => p.noticePeriodDays],
  ]),
  ...group('Contact', [
    ['email', 'Personal Email', p => p.email],
    ['officialEmail', 'Official Email', p => p.officialEmail],
    ['phone', 'Contact Number', p => p.phone],
    ['officialNo', 'Official Number', p => p.officialNo],
    ['address', 'Present Address', p => p.address],
    ['permanentAddress', 'Permanent Address', p => p.permanentAddress],
  ]),
  ...group('Personal', [
    ['dateOfBirth', 'Date of Birth', p => p.dateOfBirth],
    ['bloodGroup', 'Blood Group', p => p.bloodGroup],
    ['maritalStatus', 'Marital Status', p => p.maritalStatus],
    ['fatherName', "Father's Name", p => p.fatherName || p.parentSpouseName],
    ['spouseName', 'Spouse Name', p => p.spouseName],
    ['nationality', 'Nationality', p => p.nationality],
    ['religion', 'Religion', p => p.religion],
    ['aadharNo', 'Aadhaar Number', p => p.aadharNo],
  ]),
  ...group('Emergency contact', [
    ['emergencyName', 'Emergency Contact Name', p => p.emergencyName],
    ['emergencyRelation', 'Emergency Contact Relation', p => p.emergencyRelation],
    ['emergencyNo', 'Emergency Number', p => p.emergencyNo],
  ]),
  ...group('Pay & bank', [
    ['currentMonthlyPackage', 'Monthly Package (₹)', p => p.currentMonthlyPackage],
    ['paymentMode', 'Payment Mode', p => p.paymentMode],
    ['bankName', 'Bank Name', p => p.bankName],
    ['bankBranch', 'Bank Branch', p => p.bankBranch],
    ['bankAccountName', 'Account Holder Name', p => p.bankAccountName],
    ['bankAccountNumber', 'Account Number', p => p.bankAccountNumber],
    ['bankAccountType', 'Account Type', p => p.bankAccountType],
    ['ifscCode', 'IFSC Code', p => p.ifscCode],
  ]),
  ...group('Statutory', [
    ['panNumber', 'PAN Number', p => p.panNumber],
    ['pfNumber', 'PF Number', p => p.pfNumber],
    ['pfUan', 'PF UAN', p => p.pfUan],
    ['pfJoinDate', 'PF Join Date', p => p.pfJoinDate],
    ['esiNumber', 'ESI Number', p => p.esiNumber],
    ['isEsiEligible', 'ESI Eligible', p => yesNo(p.isEsiEligible)],
    ['isPfApplicable', 'PF Applicable', p => yesNo(p.isPfApplicable)],
    ['epsMember', 'EPS Member', p => yesNo(p.epsMember)],
    ['npsPran', 'NPS PRAN', p => p.npsPran],
  ]),
  ...group('Other', [
    ['biometricId', 'Biometric ID', p => p.biometricId],
    ['agreementSigned', 'Agreement Signed', p => yesNo(p.agreementSigned)],
    ['agreementSignDate', 'Agreement Sign Date', p => p.agreementSignDate],
    ['reasonForLeaving', 'Reason for Leaving', p => p.reasonForLeaving],
    ['referredBy', 'Referred By', p => p.referredBy],
    ['notes', 'Notes', p => p.notes],
  ]),
];

// Ticked the first time the picker opens
export const DEFAULT_FIELD_KEYS = [
  'employeeNo', 'name', 'designation', 'department', 'joinDate',
  'employmentStatus', 'officialEmail', 'phone',
];

const BY_KEY = new Map(EXPORT_FIELDS.map(f => [f.key, f]));

// The catalogue as the picker shows it: groups in order, no getters
export function exportFieldGroups() {
  const groups: { name: string; fields: { key: string; label: string }[] }[] = [];
  for (const f of EXPORT_FIELDS) {
    let g = groups.find(x => x.name === f.group);
    if (!g) { g = { name: f.group, fields: [] }; groups.push(g); }
    g.fields.push({ key: f.key, label: f.label });
  }
  return groups;
}

// Columns in the order asked for; unknown and repeated keys are dropped
export function pickFields(keys: unknown): ExportField[] {
  if (!Array.isArray(keys)) return [];
  const seen = new Set<string>();
  const out: ExportField[] = [];
  for (const k of keys) {
    const f = typeof k === 'string' ? BY_KEY.get(k) : undefined;
    if (f && !seen.has(f.key)) { seen.add(f.key); out.push(f); }
  }
  return out;
}

export function buildRows(people: any[], fields: ExportField[]) {
  return {
    headers: fields.map(f => f.label),
    rows: people.map(p => fields.map(f => f.get(p) ?? '')),
  };
}

// Opened as CSV, a spreadsheet runs a cell that starts with = + - or @ as a
// formula, so text that does is written with a leading apostrophe. A phone
// number or a plain signed number ("+91 98400 12345") is left as it is.
export const safeCell = (v: any) => {
  if (typeof v !== 'string') return v;
  if (/^[=@\t\r]/.test(v)) return `'${v}`;
  if (/^[+\-]/.test(v) && !/^[+\-][\d\s().\-]*$/.test(v)) return `'${v}`;
  return v;
};

export const csvCell = (v: any) => {
  const s = v == null ? '' : String(safeCell(v));
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(headers: string[], rows: any[][]) {
  const lines = [headers.map(csvCell).join(',')];
  for (const r of rows) lines.push(r.map(csvCell).join(','));
  // The byte-order mark makes Excel read the file as UTF-8
  return '\uFEFF' + lines.join('\r\n');
}
