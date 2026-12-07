// Product catalog for the proposal builder: one entry per product on
// aveoninfotech.com/products. Hand-written (unlike proposalCatalog.ts, which is
// generated and must not be edited). College ERP, COE and HR & Payroll map onto
// the bundles that already exist in CATALOG; every other product defines its
// own modules, bundle and presentation here, and FULL_CATALOG merges the two.
import { CATALOG } from './proposalCatalog';

export interface ProductNarrative {
  salutation?: string;
  whyNow?: { challenge: string; opportunity: string; bottom_line: string };
  beforeAfter?: [string, string][];
  fivePillars?: { title: string; desc: string }[];
  benefits?: { title: string; items: string[] }[];
  implementationComponents?: { title: string; desc: string }[];
  nextSteps?: { title: string; desc: string }[];
}

export interface Product {
  code: string;
  name: string;
  tagline: string;
  icon: string;
  color: string;
  gradientEnd: string;
  /** What one priced unit is called in the per-unit pricing model. */
  unit: 'Student' | 'Employee';
  bundles: string[];
  /** Module categories offered in Custom mode. */
  categories: string[];
  /** Go-live estimate shown on a custom selection's cover; omitted when unknown. */
  weeks?: string;
  labels: { subscriptionFull: string; subscriptionCustom: string; implementationFee: string };
  narrative: ProductNarrative;
}

export const DEFAULT_PRODUCT = 'COLLEGE_ERP';

const implLabel = (noun: string) =>
  `Server setup, installation, implementation, data migration, data cleansing & ${noun} configuration - Per Institution (One-time)`;

// ---------------------------------------------------------------------------
// Shared copy for products that are not the full college ERP
// ---------------------------------------------------------------------------
const GENERIC_PILLARS = [
  { title: 'Works Alone or Connected', desc: 'Runs on its own today and connects to the wider Aveon campus ERP whenever you are ready.' },
  { title: 'Future-Ready Technology', desc: "Modern architecture built to scale with your institution's growth." },
  { title: 'Secure, Role-Based Access', desc: 'Every user sees only what their role allows, with a clear record of who did what.' },
  { title: 'User-Centric Design', desc: 'Simple screens that staff can use confidently after a short training.' },
  { title: 'Trusted Partnership', desc: 'A decade of delivering software for educational institutions.' },
];

const GENERIC_IMPLEMENTATION = [
  { title: 'Requirement Analysis & Consultation', desc: 'Detailed discussions with stakeholders to understand your current workflows.' },
  { title: 'Software Configuration', desc: 'Setting up masters, rules, workflows and reports to match the way your institution works.' },
  { title: 'Data Migration', desc: 'Importing your existing records with cleansing and validation.' },
  { title: 'Role & Access Setup', desc: 'Role-based access for management, administrators and staff.' },
  { title: 'Hosting and Deployment', desc: 'Setting up the solution on cloud or on-premise based on your preference, with regular backups.' },
  { title: 'Integration Services', desc: 'Connecting the software to the Aveon campus ERP and to the third-party services it needs.' },
  { title: 'User Training', desc: 'Training sessions for administrators and staff, with user manuals and guides.' },
  { title: 'Testing and Go-Live Support', desc: 'User acceptance testing before launch and hands-on support during go-live.' },
  { title: 'Post-Implementation Support', desc: 'Free online support for queries and issues after go-live.' },
];

const GENERIC_NEXT_STEPS = [
  { title: 'Book a Free Demo', desc: 'See the product on your own workflows.' },
  { title: 'Confirm & Sign Off', desc: 'Approve scope and lock your timeline.' },
  { title: 'Go Live Together', desc: 'We migrate, train and launch with you.' },
];

// ---------------------------------------------------------------------------
// The three products that already exist as bundles in CATALOG
// ---------------------------------------------------------------------------
const LEGACY_PRODUCTS: Product[] = [
  {
    code: 'COLLEGE_ERP',
    name: 'College ERP',
    tagline: 'Campus management from admission to graduation - 25 integrated modules.',
    icon: '🏛️', color: '#1565C0', gradientEnd: '#E65100', unit: 'Student', weeks: '5-6',
    bundles: ['CMS_FULL'],
    // Custom mode keeps offering every legacy category, exactly as before.
    categories: ['CMS_CORE', 'CMS_FINANCE', 'CMS_STUDENT', 'COE_CORE', 'COE_RESULTS', 'ADDON', 'STANDALONE'],
    labels: {
      subscriptionFull: 'Annual Subscription – Complete CMS Suite (All Modules)',
      subscriptionCustom: 'Annual Subscription – CMS Suite (Selected Modules)',
      implementationFee: implLabel('ERP'),
    },
    narrative: {}, // the global CATALOG copy is written for this product
  },
  {
    code: 'COE',
    name: 'Controller of Examination (COE)',
    tagline: 'The complete examination lifecycle - from question paper to results.',
    icon: '📝', color: '#1565C0', gradientEnd: '#2E7D32', unit: 'Student', weeks: '5-6',
    bundles: ['COE_FULL', 'COE_CLASSIC'],
    categories: ['COE_CORE', 'COE_RESULTS', 'ADDON'],
    labels: {
      subscriptionFull: 'Annual Subscription – Complete COE Suite (All Modules)',
      subscriptionCustom: 'Annual Subscription – COE Suite (Selected Modules)',
      implementationFee: implLabel('COE'),
    },
    narrative: {
      salutation: "Thank you for the opportunity to present Aveon's Controller of Examination (COE) system. This proposal shows how your institution can run the complete examination lifecycle - planning, registration, hall tickets, valuation, results and transcripts - on a single modern platform.",
      whyNow: {
        challenge: 'Examinations involve registrations, fees, question papers, timetables, seating, valuation, moderation and results - often handled across spreadsheets and manual registers. Every hand-off adds delay and the risk of error, and result publication depends on a few people working late.',
        opportunity: "Aveon COE brings the whole lifecycle onto one platform. Students register online, hall tickets and seating plans are generated automatically, marks flow straight into result processing, and mark sheets and transcripts are produced from the same verified data.",
        bottom_line: 'The bottom line: accurate results published faster, with a clear audit trail for every examination.',
      },
      beforeAfter: [
        ['Exam registrations and fees tracked by hand', 'Online registration with automatic fee generation'],
        ['Seating plans and hall tickets prepared manually', 'Automatic seating and hall tickets in minutes'],
        ['Marks re-keyed from sheets into result files', 'Marks entered once and carried through to results'],
        ['Result analysis compiled after the fact', 'Result analysis and reports available on demand'],
      ],
      benefits: [
        { title: 'For the Controller & Exam Cell', items: ['One system for the whole examination cycle, from regulation setup to transcripts.', 'Less manual work at every stage and fewer errors to correct.'] },
        { title: 'For Evaluators & Faculty', items: ['Simple mark entry with moderation built in.', 'Clear schedules for question papers, valuation and results.'] },
        { title: 'For Students & Parents', items: ['Online registration, hall tickets and results.', 'Revaluation and supplementary requests without paperwork.'] },
      ],
    },
  },
  {
    code: 'HRM_PAYROLL',
    name: 'HR Management & Payroll',
    tagline: 'Manage your workforce and simplify every HR process.',
    icon: '👥', color: '#2E7D32', gradientEnd: '#1565C0', unit: 'Employee', weeks: '3-4',
    bundles: ['HR_PAYROLL_STANDALONE'],
    categories: ['STANDALONE'],
    labels: {
      subscriptionFull: 'Annual Subscription – HR Management & Payroll (All Modules)',
      subscriptionCustom: 'Annual Subscription – HR Management & Payroll (Selected Modules)',
      implementationFee: implLabel('HR & Payroll'),
    },
    narrative: {
      salutation: "Thank you for the opportunity to present Aveon's HR Management & Payroll. This proposal shows how your institution can manage staff records, attendance, leave and payroll on a single modern platform.",
      whyNow: {
        challenge: 'Staff records, attendance, leave and payroll are often kept in separate registers and spreadsheets. Salary processing means collecting attendance, checking leave and applying deductions by hand every month, and one mistake affects both the employee and compliance.',
        opportunity: 'Aveon HR Management & Payroll keeps every employee record in one place. Attendance and leave feed payroll automatically, allowances and deductions follow the rules you set, and payslips are ready on time every month.',
        bottom_line: 'The bottom line: accurate, on-time payroll and one reliable record for every employee.',
      },
      beforeAfter: [
        ['Staff records spread across files and spreadsheets', 'One complete digital record per employee'],
        ['Attendance and leave collected by hand for payroll', 'Biometric attendance and leave flow straight into payroll'],
        ['Salary calculations checked manually each month', 'Rule-based salary, allowances and deductions'],
        ['Payslips prepared and handed out one by one', 'Payslips generated and shared in one step'],
      ],
      fivePillars: GENERIC_PILLARS,
      benefits: [
        { title: 'For Management', items: ['A clear view of staff strength, attendance and salary cost.', 'Confidence that payroll follows institutional policy every month.'] },
        { title: 'For the HR & Accounts Team', items: ['Payroll processed in a fraction of the time.', 'Fewer corrections, with every change recorded.'] },
        { title: 'For Employees', items: ['Payslips on time, every month.', 'Simple leave and permission requests.'] },
      ],
      implementationComponents: GENERIC_IMPLEMENTATION,
    },
  },
];

// ---------------------------------------------------------------------------
// New products. Each module is [name, icon, short description, features].
// ---------------------------------------------------------------------------
type ModuleSpec = [name: string, icon: string, desc: string, features: string[]];

interface NewProductSpec {
  code: string;
  name: string;
  tagline: string;
  icon: string;
  color: string;
  gradientEnd: string;
  /** Noun phrase completing "…covering <scope>". */
  scope: string;
  /** Short phrase completing "one reliable record for <focus>". */
  focus: string;
  title: string;      // hero title_template (may use {client} and <em>)
  subtitle: string;
  configNoun: string; // "…& <noun> configuration" on the setup-fee line
  modules: ModuleSpec[];
  /** Reuse modules that already exist in CATALOG instead of defining new ones. */
  existingModules?: string[];
  existingCategories?: string[];
  challenge: string;
  opportunity: string;
  beforeAfter: [string, string][];
  benefits: { title: string; items: string[] }[];
  /** Keep the college-ERP pillars / implementation copy (full ERP products). */
  erpNarrative?: boolean;
}

const PALETTE = ['#1565C0', '#2E7D32', '#E65100', '#6A1B9A', '#00838F', '#AD1457'];
const slug = (s: string) => s.toUpperCase().replace(/&/g, 'AND').replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');

const CMS_MODULES: string[] = CATALOG.bundles.CMS_FULL.modules;
const COE_MODULES: string[] = CATALOG.bundles.COE_CLASSIC.modules;

const NEW_PRODUCT_SPECS: NewProductSpec[] = [
  {
    code: 'UNIVERSITY_ERP', name: 'University ERP', icon: '🎓', color: '#283593', gradientEnd: '#1565C0',
    tagline: 'One university, one connected digital ecosystem.',
    scope: 'admissions, academics, examinations, finance, HR, campus operations, research and accreditation',
    focus: 'the whole university',
    title: 'One <em>University</em>. One Connected Digital Ecosystem.',
    subtitle: 'Academics, examinations, administration and institutional development for {client} - on a single platform.',
    configNoun: 'ERP',
    modules: [],
    existingModules: [...CMS_MODULES, ...COE_MODULES],
    existingCategories: ['CMS_CORE', 'CMS_FINANCE', 'CMS_STUDENT', 'COE_CORE', 'COE_RESULTS'],
    erpNarrative: true,
    challenge: 'A university runs admissions, academics, examinations, fees, HR, hostels, transport, research and accreditation across many departments - often on disconnected systems. The same data is entered several times, reports are compiled by hand and the examination office works separately from academics.',
    opportunity: 'Aveon University ERP connects every department on one platform. Student, academic and examination data is entered once and shared everywhere, leadership sees live dashboards, and accreditation data is ready when it is needed.',
    beforeAfter: [
      ['Departments working on separate systems', 'One connected platform across the university'],
      ['Examination office disconnected from academics', 'Academic and examination data in one record'],
      ['Accreditation data collected at the last minute', 'NAAC and ranking data available on demand'],
      ['Leadership decides on stale reports', 'Live dashboards and analytics'],
    ],
    benefits: [
      { title: 'For University Management', items: ['A single, real-time view across departments.', 'Compliance and accreditation data available on demand.'] },
      { title: 'For Faculty & Staff', items: ['Less administrative work and no duplicate data entry.', 'Academic, examination and administrative tasks in one login.'] },
      { title: 'For Students & Parents', items: ['Transparent access to academic progress, fees and results.', 'Self-service for requests, payments and certificates.'] },
    ],
  },
  {
    code: 'SCHOOL_ERP', name: 'School ERP', icon: '🏫', color: '#00838F', gradientEnd: '#2E7D32',
    tagline: 'Smarter school management for better learning and stronger engagement.',
    scope: 'admissions, academics, attendance, examinations, fees, staff and parent communication',
    focus: 'every student and every class',
    title: 'Smarter <em>School Management</em> for {client}',
    subtitle: 'Academics, examinations, administration and a parent and student portal - built for CBSE, ICSE, state-board and matriculation schools.',
    configNoun: 'ERP',
    modules: [
      ['Student & Academic Management', '🧑‍🎓', 'Admissions to daily classroom activity, in one student record.', ['Admissions', 'Student Information', 'Class & Section Management', 'Academics', 'Timetable', 'Attendance', 'Assignments', 'Teacher Management']],
      ['Examinations & Report Cards', '📝', 'Exam planning through to report cards.', ['Exam Scheduling', 'Marks Entry', 'Result Processing', 'Report Cards']],
      ['Administration & Finance', '🏢', 'The school office, fees and staff on one platform.', ['Fees Management', 'Staff Management', 'Payroll', 'Library', 'Transport', 'Communication', 'Dashboards']],
      ['Parent & Student Portal', '👨‍👩‍👧', 'Keeps parents and students connected with the school.', ['Parent Portal', 'Student Portal']],
    ],
    challenge: 'A school day generates attendance, homework, marks, fee payments and messages to parents - often tracked in separate registers and apps. Teachers spend time on paperwork, the office chases fee dues by hand and parents wait for updates.',
    opportunity: 'Aveon School ERP brings academics, examinations, fees, staff and communication onto one platform. Teachers record once, the office works from the same data and parents stay informed through their own portal.',
    beforeAfter: [
      ['Attendance and marks kept in registers', 'Attendance and marks recorded once, available to all'],
      ['Report cards prepared by hand each term', 'Report cards generated from entered marks'],
      ['Fee dues followed up manually', 'Fee status visible to the office and to parents'],
      ['Parents rely on diaries and phone calls', 'A parent portal with timely updates'],
    ],
    benefits: [
      { title: 'For School Management', items: ['One view across classes, sections and branches.', 'Dashboards for attendance, academics and fee collection.'] },
      { title: 'For Teachers & Staff', items: ['Less paperwork and more time for teaching.', 'Timetable, attendance, assignments and marks in one place.'] },
      { title: 'For Parents & Students', items: ['Clear visibility of progress, attendance and fees.', 'Direct, timely communication with the school.'] },
    ],
  },
  {
    code: 'LMS_AI_CHATBOT', name: 'LMS & AI Chatbot', icon: '💡', color: '#6A1B9A', gradientEnd: '#1565C0',
    tagline: 'Smarter digital learning and course management.',
    scope: 'course authoring, digital learning, assessments, learning analytics and AI-assisted student support',
    focus: 'every course and every learner',
    title: 'Powering Smarter <em>Digital Learning</em> at {client}',
    subtitle: 'Course management, online assessments and an AI chatbot for student support - on one learning platform.',
    configNoun: 'LMS',
    modules: [
      ['Course Authoring & Digital Learning', '📚', 'Create courses and deliver learning content online.', []],
      ['AI Chatbot for Student Support', '🤖', 'An AI assistant that answers student queries.', []],
      ['Assignments & Online Assessments', '📝', 'Set, collect and evaluate assignments and tests online.', []],
      ['Learning Progress & Analytics', '📊', 'Track how each learner and each course is progressing.', []],
      ['Discussion Forums & Collaboration', '💬', 'Spaces for students and faculty to discuss and work together.', []],
      ['Certificates & Gamification', '🏅', 'Recognise completion and keep learners engaged.', []],
    ],
    challenge: 'Course material, assignments and student questions are often spread across classrooms, messaging groups and email. Faculty answer the same queries repeatedly, and there is no clear picture of how each learner is progressing.',
    opportunity: 'Aveon LMS & AI Chatbot puts courses, assessments and discussions on one platform. Students get answers from an AI chatbot at any time, and faculty see learning progress course by course.',
    beforeAfter: [
      ['Course material shared across many channels', 'Every course organised on one platform'],
      ['Faculty answer the same student queries repeatedly', 'An AI chatbot handles routine student questions'],
      ['Assignments collected and tracked by hand', 'Online submission, assessment and tracking'],
      ['Little visibility of learner progress', 'Progress and analytics for every learner and course'],
    ],
    benefits: [
      { title: 'For Management', items: ['A clear view of digital learning across courses.', 'Analytics to support academic decisions.'] },
      { title: 'For Faculty', items: ['Simple course authoring and online assessment.', 'Fewer routine queries to handle.'] },
      { title: 'For Students', items: ['Learning material and assessments in one place.', 'Support whenever they need it.'] },
    ],
  },
  {
    code: 'LIBRARY', name: 'Library Management', icon: '📖', color: '#4E342E', gradientEnd: '#E65100',
    tagline: 'Cataloguing, circulation, OPAC search and stock verification in one digital library.',
    scope: 'cataloguing, accession, patrons, circulation, periodicals, stock verification and OPAC search',
    focus: 'every title and every patron',
    title: 'One <em>Digital Library</em> for {client}',
    subtitle: 'Catalogue, accession, patrons, circulation rules, subscriptions, stock verification and OPAC online search.',
    configNoun: 'library software',
    modules: [
      ['Library Resources', '📚', 'The catalogue and everything on the shelves.', ['Catalogue Management', 'Accession Management', 'Author Management', 'Book Quantity', 'Supplier Management', 'Catalogue Import', 'Stock Verification']],
      ['Periodicals & Academic Resources', '📰', 'Subscriptions and academic material.', ['Subscription Management', 'Journals', 'Newspapers', 'Magazines', 'Question Papers', 'Project Materials']],
      ['Patron Management', '🧑‍🤝‍🧑', 'Members, borrowing rules and library visits.', ['Patron Categories', 'Circulation Rules', 'Gate Register']],
      ['Digital Search', '🔎', 'Find any title from anywhere.', ['OPAC', 'Online Book Search']],
    ],
    challenge: 'Accession registers, issue and return entries, periodical subscriptions and stock verification take up most of a library team\'s day when they are done by hand. Members cannot easily find what the library holds, and overdue or missing books are hard to trace.',
    opportunity: 'Aveon Library Management puts the catalogue, patrons and circulation rules on one system. Members search the collection online through OPAC, and stock verification becomes a routine task.',
    beforeAfter: [
      ['Accession and issue registers kept by hand', 'A digital catalogue with accession records'],
      ['Members ask staff to locate a title', 'OPAC online search for every member'],
      ['Borrowing limits applied from memory', 'Circulation rules applied by patron category'],
      ['Stock verification takes weeks', 'Stock verification from the system'],
    ],
    benefits: [
      { title: 'For Librarians', items: ['Catalogue, circulation and subscriptions in one place.', 'Faster stock verification and fewer manual registers.'] },
      { title: 'For Students, Faculty & Researchers', items: ['Search the collection online at any time.', 'Clear borrowing rules and records.'] },
      { title: 'For Management', items: ['A reliable record of library resources and usage.', 'Library data available alongside the campus ERP.'] },
    ],
  },
  {
    code: 'HOSTEL_MESS', name: 'Hostel & Mess', icon: '🏠', color: '#00695C', gradientEnd: '#1565C0',
    tagline: 'Smarter hostel operations and better student living.',
    scope: 'hostel admissions, room allocation, attendance and movement, mess services and mess billing',
    focus: 'every resident and every room',
    title: 'Smarter <em>Hostel Operations</em>. Better Student Living.',
    subtitle: 'Hostel admissions, room allocation, occupancy, student records, mess services and daily residential operations for {client}.',
    configNoun: 'hostel software',
    modules: [
      ['Accommodation', '🛏️', 'From hostel application to room and bed allocation.', ['Hostel Application', 'Building & Wing', 'Room & Bed', 'Room Allocation', 'Vacancy Management', 'Student & Guardian Records']],
      ['Attendance & Movement', '🚪', 'Know who is in, who is out and why.', ['Hostel Attendance', 'Biometric Attendance', 'Leave', 'Permission', 'Gate Pass & Outing', 'Complaints']],
      ['Mess Members & Meals', '🍽️', 'Mess membership, meal timings and menus.', ['Mess Members', 'Mess Attendance', 'Meal Timing', 'Menu Calendar', 'Recipe Cards']],
      ['Mess Billing & Stock', '🧾', 'Mess bills, purchases and raw-material stock.', ['Billing Cycle', 'Bill Calculation', 'Extra Sales', 'Raw-Material Stock', 'Purchase', 'Payments']],
    ],
    challenge: 'Room allocation, hostel attendance, outing permissions and mess bills are usually managed in registers by wardens and mess staff. Vacancies are hard to see, student movement is hard to track and mess bills take days to calculate.',
    opportunity: 'Aveon Hostel & Mess brings accommodation, attendance, gate passes and the mess onto one platform. Wardens see occupancy at a glance, movement is recorded as it happens and mess bills are calculated by the system.',
    beforeAfter: [
      ['Room allocation tracked in registers', 'Room and bed allocation with live vacancy'],
      ['Outing and leave slips on paper', 'Leave, permission and gate pass on record'],
      ['Mess bills calculated by hand', 'Mess bills calculated for each billing cycle'],
      ['Mess stock known only to the storekeeper', 'Raw-material stock and purchases on record'],
    ],
    benefits: [
      { title: 'For Wardens & Hostel Administrators', items: ['Occupancy, attendance and movement in one view.', 'Complaints recorded and followed up.'] },
      { title: 'For Mess Administrators & Accounts', items: ['Accurate mess billing every cycle.', 'Control over purchases and raw-material stock.'] },
      { title: 'For Students & Management', items: ['A transparent record of stay, leave and mess charges.', 'Reliable information on hostel operations.'] },
    ],
  },
  {
    code: 'ONLINE_EXAM', name: 'Online Examination', icon: '💻', color: '#1565C0', gradientEnd: '#6A1B9A',
    tagline: 'Secure online examinations with proctoring, auto-evaluation and analytics.',
    scope: 'question banks, exam scheduling, proctoring, auto-evaluation, result processing and analytics',
    focus: 'every online examination',
    title: 'Secure <em>Online Examinations</em> for {client}',
    subtitle: 'Question banks, scheduling, proctoring, auto-evaluation, result processing and analytics - connected to your campus ERP.',
    configNoun: 'online examination',
    modules: [
      ['Question Bank', '🗂️', 'Course-wise, reusable question banks.', []],
      ['Randomised Test Creation', '🔀', 'Build tests with randomised questions.', []],
      ['Scheduled & On-Demand Exams', '🗓️', 'Run exams on a schedule or on demand.', []],
      ['Live & AI-Assisted Proctoring', '🎥', 'Monitor exams live, with AI assistance.', []],
      ['Auto-Evaluation & Instant Scoring', '✅', 'Answers evaluated and scored automatically.', []],
      ['Result Processing & Mark Sheets', '📄', 'Process results and produce mark sheets.', []],
      ['Exam Analytics', '📊', 'Analyse performance by exam, course and student.', []],
      ['Campus ERP Connection', '🔗', 'Works with the Aveon campus ERP.', []],
    ],
    challenge: 'Conducting tests on paper means printing question papers, arranging halls, invigilating, valuing answer scripts and compiling marks. It is slow, costly and leaves little data to learn from.',
    opportunity: 'Aveon Online Examination lets faculty build tests from a question bank, run them securely with proctoring and get scores automatically, with results and analytics available straight away.',
    beforeAfter: [
      ['Question papers set afresh for every test', 'Reusable, course-wise question banks'],
      ['Answer scripts valued by hand', 'Auto-evaluation with instant scoring'],
      ['Invigilation limited to the exam hall', 'Live and AI-assisted proctoring'],
      ['Marks compiled after the exam', 'Results, mark sheets and analytics from one system'],
    ],
    benefits: [
      { title: 'For the Exam Cell & Management', items: ['Secure exams without the logistics of paper.', 'Results and analytics as soon as the exam ends.'] },
      { title: 'For Faculty', items: ['Tests built quickly from question banks.', 'No manual valuation for objective tests.'] },
      { title: 'For Students', items: ['A simple, consistent exam experience.', 'Faster scores and results.'] },
    ],
  },
  {
    code: 'FEES', name: 'Fees Management', icon: '💳', color: '#2E7D32', gradientEnd: '#1565C0',
    tagline: 'Fee structures, online payments, receipts, dues and financial reports.',
    scope: 'fee structures, online payments, digital receipts, dues tracking, scholarships and financial reports',
    focus: 'every fee and every payment',
    title: 'One Digital Platform for <em>Fee Collection</em> at {client}',
    subtitle: 'Fee structures, online payments, digital receipts, dues tracking, scholarships and financial reports - connected to your campus ERP.',
    configNoun: 'fees software',
    modules: [
      ['Fee Structures & Installment Plans', '🧮', 'Define fees and installments for every course and category.', []],
      ['Online Payments', '💳', 'Collect fees online through the web portal and mobile app.', ['Multiple payment gateways', 'Multiple bank accounts', 'Mobile app fee payment']],
      ['Receipts & Reminders', '🧾', 'Receipts issued instantly and dues followed up automatically.', ['Digital receipts', 'Automated fee reminders', 'Dues tracking']],
      ['Scholarships, Concessions & Refunds', '🎓', 'Handle every adjustment to a student\'s fee.', ['Scholarships, concessions & waivers', 'Refunds & fee adjustments']],
      ['Accounting Integration', '🔗', 'Fee data flows to accounts and the campus ERP.', ['Tally integration', 'One record with the rest of the ERP']],
      ['Financial Reports & Dashboards', '📊', 'Collections, dues and transactions at a glance.', ['Collection reports (day, month, year, course and department-wise)', 'Outstanding dues and defaulter lists', 'Payment and transaction reports (gateway, bank and mode-wise)', 'Concession, scholarship and refund reports']],
    ],
    challenge: 'Fee collection involves many fee heads, installments, concessions and payment modes. When it is managed at the counter and in spreadsheets, queues build up, dues are followed up by hand and reconciling collections with the bank takes days.',
    opportunity: 'Aveon Fees Management lets students and parents pay online, issues digital receipts instantly and reminds defaulters automatically. The accounts office sees collections and dues in real time.',
    beforeAfter: [
      ['Queues at the fee counter', 'Online payment from web and mobile'],
      ['Receipts written and filed by hand', 'Digital receipts issued instantly'],
      ['Dues followed up manually', 'Automated reminders and dues tracking'],
      ['Collections reconciled at month end', 'Collection and dues reports on demand'],
    ],
    benefits: [
      { title: 'For the Accounts & Fee Office', items: ['Less counter work and quicker reconciliation.', 'Concessions, scholarships and refunds on record.'] },
      { title: 'For Principal & Management', items: ['Collections and outstanding dues visible in real time.', 'Reliable financial reports by course and department.'] },
      { title: 'For Students & Parents', items: ['Pay from anywhere, with an instant receipt.', 'A clear view of what is paid and what is due.'] },
    ],
  },
  {
    code: 'IQAC', name: 'IQAC / NAAC / NBA', icon: '🏅', color: '#AD1457', gradientEnd: '#283593',
    tagline: 'Quality assurance and accreditation compliance on one platform.',
    scope: 'IQAC activities, NAAC and NBA accreditation, NIRF, AICTE and UNSDG reporting',
    focus: 'quality and accreditation data',
    title: 'A Unified Platform for <em>Quality & Accreditation</em> at {client}',
    subtitle: 'Manage IQAC, NAAC, NBA, NIRF, AICTE and UNSDG data for institutional quality assurance and continuous improvement.',
    configNoun: 'accreditation software',
    modules: [
      ['IQAC', '📋', 'IQAC cell activities and annual quality reporting.', ['IQAC cell activities', 'Meetings', 'Action plans', 'Annual Quality Assurance Report (AQAR)']],
      ['NAAC', '🏛️', 'Data and documentation across all seven NAAC criteria.', ['All seven NAAC criteria']],
      ['NBA', '🎯', 'Accreditation data for engineering, management, pharmacy and other technical programmes.', []],
      ['NIRF', '📈', 'Ranking data across teaching, research, outreach and perception.', ['Automated data collection']],
      ['AICTE', '📑', 'Approval requirements, mandatory disclosures and annual reporting.', []],
      ['UNSDG', '🌍', 'Mapping institutional activity to the 17 UN Sustainable Development Goals.', []],
    ],
    challenge: 'Accreditation and ranking submissions need data from every department, usually collected in spreadsheets close to the deadline. Formats differ between NAAC, NBA, NIRF and AICTE, and the same information is gathered again for each one.',
    opportunity: 'Aveon IQAC / NAAC / NBA collects quality data through the year in one place, organised for each accrediting body, so the institution is prepared well before a submission is due.',
    beforeAfter: [
      ['Data collected from departments at the last minute', 'Quality data captured through the year'],
      ['Separate spreadsheets for each accrediting body', 'One platform for NAAC, NBA, NIRF, AICTE and UNSDG'],
      ['IQAC minutes and action plans in files', 'IQAC meetings, action plans and AQAR on record'],
      ['Readiness known only near the deadline', 'A continuous view of quality metrics'],
    ],
    benefits: [
      { title: 'For Management', items: ['A continuous view of accreditation readiness.', 'Evidence-based planning for quality improvement.'] },
      { title: 'For the IQAC Team', items: ['One place for criteria-wise data and documents.', 'Far less effort to prepare each submission.'] },
      { title: 'For Departments & Faculty', items: ['Data entered once and reused across bodies.', 'Clear responsibility for each metric.'] },
    ],
  },
  {
    code: 'GRIEVANCE', name: 'Grievance Management', icon: '🗣️', color: '#C62828', gradientEnd: '#283593',
    tagline: 'Register, route, track and resolve grievances from students and staff.',
    scope: 'grievance registration, routing, tracking, escalation and resolution, with reports and analytics',
    focus: 'every grievance, from submission to resolution',
    title: 'A Complete <em>Grievance Resolution</em> Platform for {client}',
    subtitle: 'Anonymous submissions, automatic routing, real-time tracking and data-driven insights for grievances from students, staff and others.',
    configNoun: 'grievance software',
    modules: [
      ['Multi-Channel Submission', '📨', 'Raise a grievance through the web portal, mobile app, SMS, email or QR code.', []],
      ['Anonymous Reporting', '🕶️', 'Report sensitive issues without revealing identity.', []],
      ['Automatic Routing', '🔀', 'Each grievance goes to the right department or committee.', []],
      ['SLA Management', '⏱️', 'Response and resolution timelines, with automatic escalation.', []],
      ['Real-Time Tracking', '📍', 'Follow a grievance from submission to resolution.', []],
      ['Analytics & Reports', '📊', 'See patterns, response times and outcomes.', []],
    ],
    challenge: 'Grievances arrive through letters, emails, complaint boxes and conversations. Without one register they are easy to lose, hard to follow up and impossible to analyse, and people stop raising concerns when they hear nothing back.',
    opportunity: 'Aveon Grievance Management gives everyone a simple way to raise a concern, routes it to the right committee and tracks it to resolution, with escalation when timelines slip.',
    beforeAfter: [
      ['Complaints arrive through many informal channels', 'One platform with web, mobile, SMS, email and QR submission'],
      ['No way to raise a sensitive issue safely', 'Anonymous reporting'],
      ['Follow-up depends on individuals', 'Automatic routing, SLAs and escalation'],
      ['No record of patterns or outcomes', 'Analytics and reports on every grievance'],
    ],
    benefits: [
      { title: 'For Management', items: ['Visibility of grievances and how quickly they are resolved.', 'Records that support regulatory requirements.'] },
      { title: 'For the Grievance Cell & Committees', items: ['Every grievance in one queue with clear ownership.', 'Timelines tracked without manual follow-up.'] },
      { title: 'For Students & Staff', items: ['An easy, safe way to raise a concern.', 'Status updates until the issue is resolved.'] },
    ],
  },
  {
    code: 'INVENTORY', name: 'Inventory Management', icon: '📦', color: '#37474F', gradientEnd: '#E65100',
    tagline: 'Control your inventory and simplify every stock movement.',
    scope: 'purchasing, stock levels, item movements, suppliers and inventory records',
    focus: 'every item in every store',
    title: 'Control Your <em>Inventory</em>. Simplify Every Stock Movement.',
    subtitle: 'Purchasing, stock levels, item movements, suppliers and inventory records for {client} - in one centralised system.',
    configNoun: 'inventory software',
    modules: [
      ['Inventory Setup', '🗃️', 'Items, stores, locations and suppliers.', ['Item Management', 'Item Categories', 'Units', 'Store Management', 'Location Management', 'Supplier Management']],
      ['Stock Operations', '🔄', 'Every movement of stock, recorded.', ['Opening Stock', 'Stock Receipt', 'Stock Issue', 'Stock Transfer', 'Stock Return', 'Stock Adjustment', 'Stock Verification']],
      ['Purchase Management', '🛒', 'From purchase request to receipt.', ['Purchase Requests', 'Purchase Records', 'Supplier Records', 'Purchase Receipts', 'Purchase Tracking']],
      ['Inventory Visibility', '📊', 'Know what you hold and where.', ['Current Stock', 'Stock Movement', 'Item-Wise Reports', 'Store-Wise Reports', 'Department-Wise Reports', 'Inventory Reports']],
    ],
    challenge: 'Stores across departments hold lab consumables, stationery, equipment and supplies, usually tracked in stock registers. It is hard to know what is in stock, what has been issued to whom and when to reorder.',
    opportunity: 'Aveon Inventory Management records every receipt, issue, transfer and return, so current stock is always known and purchases are raised and tracked through the system.',
    beforeAfter: [
      ['Stock registers kept in each store', 'One system across stores and locations'],
      ['Issues and returns hard to trace', 'Every stock movement recorded'],
      ['Purchases raised on paper', 'Purchase requests, records and receipts tracked'],
      ['Stock known only after a physical count', 'Current stock and reports on demand'],
    ],
    benefits: [
      { title: 'For Store Managers & the Purchase Team', items: ['Accurate stock without manual registers.', 'Purchases tracked from request to receipt.'] },
      { title: 'For Department Heads & Staff', items: ['A clear record of items issued and returned.', 'Faster access to what the department needs.'] },
      { title: 'For Finance & Management', items: ['Visibility of stock and purchases across the institution.', 'Item, store and department-wise reports.'] },
    ],
  },
  {
    code: 'CANTEEN', name: 'Canteen Management', icon: '🍴', color: '#EF6C00', gradientEnd: '#2E7D32',
    tagline: 'Menus, online ordering, billing, inventory, vendors and health compliance.',
    scope: 'menu management, online ordering, billing, inventory, vendor management, staff scheduling and health compliance',
    focus: 'every order and every item in the kitchen',
    title: 'A Modern <em>Canteen Operations</em> Platform for {client}',
    subtitle: 'Menu management, online ordering, billing, inventory, vendor management and health compliance - all integrated.',
    configNoun: 'canteen software',
    modules: [
      ['Digital Menu', '📋', 'Menus with nutritional information, allergen details and pricing.', []],
      ['Online Ordering', '📱', 'Order from the mobile app or web portal.', ['Pre-booking', 'Scheduled delivery']],
      ['Billing & Payments', '🧾', 'Fast billing with several ways to pay.', ['Wallet, card and bank transfer payments', 'Monthly statements']],
      ['Inventory Management', '📦', 'Ingredients and stock under control.', ['Ingredient and stock levels', 'Expiry dates', 'Auto-reorder alerts']],
      ['Vendor Management', '🚚', 'Suppliers, orders and deliveries.', ['Purchase orders', 'Invoices', 'Quality ratings', 'Delivery tracking']],
      ['Staff Scheduling', '👩‍🍳', 'Canteen staff schedules and access.', ['Schedules', 'Attendance', 'Roles and permissions']],
      ['Health, Safety & Compliance', '🛡️', 'Food safety and quality, on record.', ['Food Safety', 'Cleanliness Audit', 'Allergen Management', 'Quality Control', 'Compliance Reports', 'Analytics']],
    ],
    challenge: 'A campus canteen serves a large number of people in short breaks. Orders are taken at the counter, billing is manual, stock runs out without warning and food-safety checks are recorded on paper, if at all.',
    opportunity: 'Aveon Canteen Management lets students and staff order ahead, speeds up billing and payments, keeps ingredient stock and vendors under control and puts food-safety records in one place.',
    beforeAfter: [
      ['Long queues at the counter', 'Online ordering and pre-booking'],
      ['Cash billing and manual accounts', 'Digital billing, payments and monthly statements'],
      ['Stock-outs discovered during service', 'Stock levels, expiry dates and reorder alerts'],
      ['Food-safety checks on paper', 'Food safety, audits and compliance reports on record'],
    ],
    benefits: [
      { title: 'For Canteen Management', items: ['Orders, billing, stock and vendors in one system.', 'Food-safety and compliance records ready when needed.'] },
      { title: 'For Students & Staff', items: ['Order ahead and skip the queue.', 'Clear menus with nutritional and allergen information.'] },
      { title: 'For Institution Management', items: ['Visibility of canteen operations and quality.', 'Reports and analytics on sales and compliance.'] },
    ],
  },
];

// ---------------------------------------------------------------------------
// Build catalog entries for the new products
// ---------------------------------------------------------------------------
const newCategories: Record<string, string> = {};
const newModules: Record<string, any> = {};
const newBundles: Record<string, any> = {};
const newPresentations: Record<string, any> = {};

const NEW_PRODUCTS: Product[] = NEW_PRODUCT_SPECS.map((s) => {
  const moduleCodes: string[] = [...(s.existingModules || [])];
  const categories: string[] = [...(s.existingCategories || [])];
  if (s.modules.length) {
    newCategories[s.code] = `${s.name} - Modules`;
    categories.push(s.code);
    s.modules.forEach(([name, icon, desc, features], i) => {
      const code = `${s.code}_${slug(name)}`;
      newModules[code] = {
        code, name, category: s.code, icon,
        color: PALETTE[i % PALETTE.length],
        short_desc: desc, sub_features: features,
        default_price_per_student: null,
      };
      moduleCodes.push(code);
    });
  }

  const bundleCode = `${s.code}_FULL`;
  newBundles[bundleCode] = {
    code: bundleCode, name: s.name, tagline: s.tagline, modules: moduleCodes,
    bundle_price_per_student: null, standalone_total: null,
    one_time_implementation_fee: 0, waive_one_time_default: true,
    hero_color: s.color, hero_gradient_end: s.gradientEnd,
  };

  const allModules = moduleCodes.map((c) => newModules[c] || CATALOG.modules[c]);
  const featureCount = allModules.reduce((n, m) => n + (m?.sub_features || []).length, 0);
  newPresentations[bundleCode] = {
    kicker: s.name,
    title_template: s.title,
    subtitle: s.subtitle.replace('{client}', 'your institution'),
    stats_template: [
      { value: String(moduleCodes.length), label: 'Integrated Modules' },
      ...(featureCount ? [{ value: `${featureCount}+`, label: 'Features Included' }] : []),
      { value: 'ERP-Ready', label: 'Connects to the Aveon Campus ERP' },
    ],
    executive_title: `${s.name} for Your Institution`,
    executive_paragraphs: [
      `Aveon Infotech proposes the implementation of ${s.name} at {client}, covering ${s.scope}.`,
      'The solution works on its own or connected to the wider Aveon campus ERP, so information is entered once and shared with every team that needs it.',
      'It is designed to reduce manual effort, improve accuracy and give management timely, reliable information.',
    ],
    modules_section_title: `${moduleCodes.length} Integrated Modules`,
    modules_section_desc: `Everything included in ${s.name}.`,
    commercial_line_label: `${s.name} - all modules - Per Student / Per Year`,
  };

  return {
    code: s.code, name: s.name, tagline: s.tagline, icon: s.icon,
    color: s.color, gradientEnd: s.gradientEnd, unit: 'Student',
    bundles: [bundleCode], categories,
    labels: {
      subscriptionFull: `Annual Subscription – ${s.name} (All Modules)`,
      subscriptionCustom: `Annual Subscription – ${s.name} (Selected Modules)`,
      implementationFee: implLabel(s.configNoun),
    },
    narrative: {
      salutation: `Thank you for the opportunity to present ${s.name} from Aveon. This proposal shows how your institution can bring ${s.scope} onto one connected platform.`,
      whyNow: {
        challenge: s.challenge,
        opportunity: s.opportunity,
        bottom_line: `The bottom line: one reliable record for ${s.focus}, less manual effort and clearer information for decisions.`,
      },
      beforeAfter: s.beforeAfter,
      benefits: s.benefits,
      nextSteps: GENERIC_NEXT_STEPS,
      ...(s.erpNarrative ? {} : { fivePillars: GENERIC_PILLARS, implementationComponents: GENERIC_IMPLEMENTATION }),
    },
  };
});

// Website order: College ERP first, then the rest.
const ORDER = [
  'COLLEGE_ERP', 'UNIVERSITY_ERP', 'SCHOOL_ERP', 'LMS_AI_CHATBOT', 'HRM_PAYROLL', 'LIBRARY', 'HOSTEL_MESS',
  'COE', 'ONLINE_EXAM', 'FEES', 'IQAC', 'GRIEVANCE', 'INVENTORY', 'CANTEEN',
];
const byCode = new Map([...LEGACY_PRODUCTS, ...NEW_PRODUCTS].map((p) => [p.code, p]));
export const PRODUCTS: Product[] = ORDER.map((c) => byCode.get(c)!);

/** CATALOG plus the categories, modules, bundles and presentations defined here. */
export const FULL_CATALOG: any = {
  ...CATALOG,
  categories: { ...CATALOG.categories, ...newCategories },
  modules: { ...CATALOG.modules, ...newModules },
  bundles: { ...CATALOG.bundles, ...newBundles },
  presentations: { ...CATALOG.presentations, ...newPresentations },
};

export const getProduct = (code: any): Product | undefined => byCode.get(String(code || ''));

export const productForBundle = (bundleCode: any): Product | undefined =>
  PRODUCTS.find((p) => p.bundles.includes(String(bundleCode || '')));

/**
 * The product a proposal is for. Proposals saved before products existed carry
 * no `product`, so it is inferred from the bundle, and otherwise falls back to
 * College ERP - which is what every such proposal was written as.
 */
export function productFor(d: any): Product {
  return getProduct(d?.product)
    || (d?.selectionMode === 'BUNDLE' ? productForBundle(d?.bundle) : undefined)
    || byCode.get(DEFAULT_PRODUCT)!;
}
