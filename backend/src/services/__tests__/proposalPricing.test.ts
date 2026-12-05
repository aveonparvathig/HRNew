import { describe, it, expect } from 'vitest';
import { computePricing, perYearTerms, renderProposalHtml, resolveSelection } from '../proposalService';
import { CATALOG } from '../../data/proposalCatalog';
import { FULL_CATALOG, PRODUCTS, productFor } from '../../data/proposalProducts';

describe('resolveSelection', () => {
  it('bundle mode expands to the bundle module list', () => {
    const modules = resolveSelection('BUNDLE', 'CMS_FULL', []);
    expect(modules.length).toBe(25);
    expect(modules[0].name).toBe('Admission & Enrollment Management');
  });

  it('custom mode keeps only known module codes', () => {
    const modules = resolveSelection('CUSTOM', null, ['CMS_SIS', 'NOT_A_MODULE', 'CMS_LMS']);
    expect(modules.map((m: any) => m.code)).toEqual(['CMS_SIS', 'CMS_LMS']);
  });
});

describe('computePricing — per-student model', () => {
  it('rate × commitment + GST, implementation fee waived', () => {
    const p = computePricing({
      bundle: 'CMS_FULL', pricingModel: 'PER_STUDENT',
      pricePerUnit: 500, minimumStudentCommitment: 1000,
      oneTimeImplementationFee: 500000, waiveOneTimeFee: true,
      gstPercent: 18,
    });
    expect(p.annual.amount).toBe(500000);
    expect(p.implementation.amount).toBe(0);
    expect(p.implementation.waived).toBe(true);
    expect(p.implementation.originalAmount).toBe(500000);
    expect(p.subtotal).toBe(500000);
    expect(p.gstAmount).toBe(90000);
    expect(p.grandTotal).toBe(590000);
  });

  it('unwaived implementation fee joins the subtotal', () => {
    const p = computePricing({
      bundle: null, pricingModel: 'PER_STUDENT',
      pricePerUnit: 250, minimumStudentCommitment: 400,
      oneTimeImplementationFee: 50000, waiveOneTimeFee: false,
      gstPercent: 18,
    });
    expect(p.subtotal).toBe(150000);        // 100000 + 50000
    expect(p.grandTotal).toBe(177000);
  });
});

describe('computePricing — one-time + AMC model', () => {
  it('AMC carries its own GST line and stays out of year-1 total', () => {
    const p = computePricing({
      bundle: 'CMS_FULL', pricingModel: 'ONE_TIME',
      oneTimePrice: 850000, amcAmount: 100000, amcPercent: null,
      oneTimeImplementationFee: 0, waiveOneTimeFee: false,
      gstPercent: 18,
    });
    expect(p.model).toBe('ONE_TIME');
    expect(p.oneTime.amount).toBe(850000);
    expect(p.subtotal).toBe(850000);
    expect(p.grandTotal).toBe(1003000);     // 850000 × 1.18
    expect(p.amc.amount).toBe(100000);
    expect(p.amc.gstAmount).toBe(18000);
    expect(p.amc.totalWithGst).toBe(118000);
  });
});

describe('computePricing — flat fee per year model', () => {
  const base = {
    bundle: 'CMS_FULL', pricingModel: 'PER_YEAR',
    annualFee: 125000, contractYears: 3,
    oneTimeImplementationFee: 350000, waiveOneTimeFee: true,
    gstPercent: 18,
  };

  it('same fee every year, each + GST, with a total for the term', () => {
    const p = computePricing(base);
    expect(p.model).toBe('PER_YEAR');
    expect(p.annual.amount).toBe(125000);
    expect(p.years.map((y: any) => y.total)).toEqual([147500, 147500, 147500]);
    expect(p.years[2]).toEqual({ year: 3, amount: 125000, gstAmount: 22500, total: 147500 });
    expect(p.contractTotal).toBe(442500);
    // subtotal / gst / grandTotal stay the Year-1 payable
    expect(p.subtotal).toBe(125000);
    expect(p.gstAmount).toBe(22500);
    expect(p.grandTotal).toBe(147500);
  });

  it('unwaived implementation fee lands in Year 1 only', () => {
    const p = computePricing({ ...base, contractYears: 2, oneTimeImplementationFee: 50000, waiveOneTimeFee: false });
    expect(p.years.map((y: any) => y.total)).toEqual([206500, 147500]);
    expect(p.grandTotal).toBe(206500);
    expect(p.contractTotal).toBe(354000);
  });

  it('contract term is clamped to 1–10 years and defaults to 3', () => {
    expect(computePricing({ ...base, contractYears: 0 }).contractYears).toBe(1);
    expect(computePricing({ ...base, contractYears: 25 }).contractYears).toBe(10);
    expect(computePricing({ ...base, contractYears: '' }).contractYears).toBe(3);
  });

  it('terms swap the license-escalation clause for a fixed-term one', () => {
    const terms = perYearTerms(3);
    expect(terms).toHaveLength(CATALOG.defaultTerms.length);
    expect(terms.join(' ')).toContain('The annual fee shall remain fixed for the contract term of 3 years.');
    expect(terms.join(' ')).not.toContain('The license fee shall remain fixed');
    expect(perYearTerms(1).join(' ')).toContain('contract term of 1 year.');
  });

  it('document shows the flat-fee label, no year-wise table and no per-student wording', () => {
    const { html, selectionLabel, pricing } = renderProposalHtml({ name: 'Aveon' }, {
      ...base, clientName: 'Flat Fee College', selectionMode: 'BUNDLE',
    });
    expect(selectionLabel).toContain('Flat fee / year');
    expect(pricing.grandTotal).toBe(147500);
    expect(html).not.toContain('Year-wise Commercials');
    expect(html).not.toContain('Total for 3 Years');
    expect(html).toContain('Currently Waived Off');
    expect(html).not.toContain('per student per year + GST');
    expect(html).not.toContain('Total Price Per Student');
  });
});

describe('product catalog', () => {
  const brand = { name: 'Aveon' };
  const doc = (d: any) => renderProposalHtml(brand, { clientName: 'Test Institution', selectionMode: 'BUNDLE', ...d });

  it('lists the 14 website products, each with bundles made of existing modules', () => {
    expect(PRODUCTS).toHaveLength(14);
    expect(new Set(PRODUCTS.map(p => p.code)).size).toBe(14);
    for (const p of PRODUCTS) {
      expect(p.bundles.length, p.code).toBeGreaterThan(0);
      for (const b of p.bundles) {
        const bundle = FULL_CATALOG.bundles[b];
        expect(bundle, `${p.code} bundle ${b}`).toBeDefined();
        expect(bundle.modules.length, b).toBeGreaterThan(0);
        expect(new Set(bundle.modules).size, `${b} has duplicate modules`).toBe(bundle.modules.length);
        for (const code of bundle.modules) {
          expect(FULL_CATALOG.modules[code], `${b} references ${code}`).toBeDefined();
          expect(p.categories, `${code} outside ${p.code} categories`).toContain(FULL_CATALOG.modules[code].category);
        }
        expect(FULL_CATALOG.presentations[b], `${b} presentation`).toBeDefined();
      }
      for (const c of p.categories) expect(FULL_CATALOG.categories[c], `${p.code} category ${c}`).toBeDefined();
    }
  });

  it('adds to the generated catalog without changing it', () => {
    for (const key of ['modules', 'bundles', 'categories', 'presentations']) {
      for (const [code, value] of Object.entries<any>(CATALOG[key])) {
        expect(FULL_CATALOG[key][code], `${key}.${code}`).toBe(value);
      }
    }
  });

  it('every bundle belongs to exactly one product', () => {
    for (const code of Object.keys(FULL_CATALOG.bundles)) {
      expect(PRODUCTS.filter(p => p.bundles.includes(code)).map(p => p.code), code).toHaveLength(1);
    }
  });

  it('infers the product of proposals saved before products existed', () => {
    expect(productFor({}).code).toBe('COLLEGE_ERP');
    expect(productFor({ selectionMode: 'BUNDLE', bundle: 'CMS_FULL' }).code).toBe('COLLEGE_ERP');
    expect(productFor({ selectionMode: 'BUNDLE', bundle: 'COE_CLASSIC' }).code).toBe('COE');
    expect(productFor({ selectionMode: 'BUNDLE', bundle: 'HR_PAYROLL_STANDALONE' }).code).toBe('HRM_PAYROLL');
    expect(productFor({ selectionMode: 'CUSTOM', bundle: 'COE_FULL' }).code).toBe('COLLEGE_ERP');
    expect(productFor({ product: 'FEES', bundle: 'CMS_FULL' }).code).toBe('FEES');
  });

  it('a College ERP proposal with no product renders the same as one that names it', () => {
    const d = { bundle: 'CMS_FULL', pricePerUnit: 500, minimumStudentCommitment: 1000, gstPercent: 18 };
    const legacy = doc(d);
    expect(doc({ ...d, product: 'COLLEGE_ERP' }).html).toBe(legacy.html);
    expect(legacy.selectionLabel).toBe('Complete CMS ERP');
    expect(legacy.html).toContain('Annual Subscription – Complete CMS Suite (All Modules)');
    expect(legacy.html).toContain("present Aveon's Complete CMS ERP");
    expect(legacy.html).toContain('A single source of truth across 25 modules');
    expect(legacy.html).toContain('ERP configuration - Per Institution (One-time)');
    expect(legacy.html).toContain('Total Price Per Student (Rs.)');
    expect(legacy.html).toContain('₹500.00 per student per year');
  });

  it('every other product renders its own copy, with no College ERP wording', () => {
    for (const p of PRODUCTS.filter(x => x.code !== 'COLLEGE_ERP')) {
      for (const bundle of p.bundles) {
        const { html } = doc({ product: p.code, bundle, pricePerUnit: 100, minimumStudentCommitment: 10 });
        for (const stale of ['Complete CMS', 'CMS Suite', 'across 25 modules']) {
          expect(html, `${bundle} contains "${stale}"`).not.toContain(stale);
        }
        expect(html, bundle).toContain(p.labels.subscriptionFull.replace(/&/g, '&amp;'));
        expect(html, bundle).not.toContain('undefined');
        expect(html, bundle).not.toContain('null');
      }
    }
  });

  it('new products carry no default rate; the typed rate prices all three models', () => {
    const b = FULL_CATALOG.bundles.SCHOOL_ERP_FULL;
    expect(b.bundle_price_per_student).toBeNull();
    const base = { product: 'SCHOOL_ERP', bundle: 'SCHOOL_ERP_FULL', gstPercent: 18, oneTimeImplementationFee: 0 };

    const perStudent = doc({ ...base, pricingModel: 'PER_STUDENT', pricePerUnit: 200, minimumStudentCommitment: 500 });
    expect(perStudent.pricing.grandTotal).toBe(118000);
    expect(perStudent.selectionLabel).toBe('School ERP');
    expect(perStudent.html).toContain('Annual Subscription – School ERP (All Modules)');
    expect(perStudent.html).not.toContain('per student per year + GST'); // no catalog rate to quote

    expect(doc({ ...base, pricingModel: 'ONE_TIME', oneTimePrice: 300000 }).pricing.grandTotal).toBe(354000);
    const flat = doc({ ...base, pricingModel: 'PER_YEAR', annualFee: 100000, contractYears: 2 });
    expect(flat.pricing.grandTotal).toBe(118000);
    expect(flat.pricing.contractTotal).toBe(236000);
  });

  it('HR & Payroll is priced per employee', () => {
    const { html } = doc({ bundle: 'HR_PAYROLL_STANDALONE', pricePerUnit: 120, minimumStudentCommitment: 50 });
    expect(html).toContain('Total Price Per Employee (Rs.)');
    expect(html).toContain('per employee per year');
  });

  it('a custom selection names the product it was picked from', () => {
    const codes = FULL_CATALOG.bundles.LIBRARY_FULL.modules.slice(0, 2);
    const { html, selectionLabel } = doc({
      product: 'LIBRARY', selectionMode: 'CUSTOM', selectedModules: codes,
      pricePerUnit: 50, minimumStudentCommitment: 100,
    });
    expect(selectionLabel).toBe('Library Management - Custom (2 modules)');
    expect(html).toContain('Annual Subscription – Library Management (Selected Modules)');
    expect(html).not.toContain('Weeks to Go-Live');
  });
});

describe('catalog integrity', () => {
  it('every bundle references only existing modules', () => {
    for (const bundle of Object.values<any>(CATALOG.bundles)) {
      for (const code of bundle.modules) {
        expect(CATALOG.modules[code], `${bundle.code} references ${code}`).toBeDefined();
      }
    }
  });

  it('CMS_FULL bundle price matches the source (₹500/student, 25 modules)', () => {
    const b = CATALOG.bundles.CMS_FULL;
    expect(b.bundle_price_per_student).toBe(500);
    expect(b.modules.length).toBe(25);
  });
});
