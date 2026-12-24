import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import { InquiryHeaderForm } from '../inquiry-quotation/InquiryHeaderForm';
import { buildInquiryVersionView } from '../inquiry-quotation/inquiryVersionPresentation';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';
import { buildHeaderFormFromInquiry } from '../../services/inquiryHeaderFormService';
import { INQUIRY_HEADER_FIELDS } from '../../services/inquiryFieldManifest';
import { ICC_INCOTERMS_2020 } from '../../domain/globalIncotermMaster';
import { FLOW_LOCK_META_KEY, flowPricingBlockedReason, flowWriteLockedReason, readFlowLockMeta } from '../../domain/quotationFlow';

const src = path.join(process.cwd(), 'src');

/** Every file a set of entry files pulls in through relative imports (static and lazy). */
function importGraph(entries: string[]): Set<string> {
  const seen = new Set<string>();
  const resolve = (from: string, spec: string): string | null => {
    if (!spec.startsWith('.')) return null;
    const base = path.resolve(path.dirname(from), spec);
    for (const ext of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
      const p = base + ext;
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    }
    return null;
  };
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = fs.readFileSync(file, 'utf8');
    const re = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^import\s+['"]([^'"]+)['"]/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const next = resolve(file, m[1] || m[2] || m[3]);
      if (next) walk(next);
    }
  };
  entries.forEach(walk);
  return seen;
}

const customerPages = fs
  .readdirSync(path.join(src, 'components/customer'), { recursive: true })
  .map((f) => path.join(src, 'components/customer', String(f)))
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));

// An Eland (VIP Fast Track) inquiry as the customer portal sees it.
const elandInquiry = {
  id: 'inq-eland-1',
  inquiryNumber: 'INQ26-77777',
  customerId: 'C-ELAND',
  customerName: 'ELAND Cables',
  inquiryDate: '2026-12-01',
  currency: 'USD',
  status: 'DRAFT',
  incoterms: 'FOB',
  versionNo: 1,
  isCurrent: true,
  commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'SYSTEM_DEFAULT' },
  lines: [],
} as unknown as CommercialInquiryDto;

const TO_PATH_WORDS = /Technical Office|Send to Costing|Market region|Return to Sales|Release/;

/**
 * The plan keeps the Eland (VIP) pages and flow as they were. These checks fail if the Technical Office
 * path for Sales quotations reaches the customer portal. The server side (the path refuses a VIP
 * inquiry and lists none) is in src/server/quotationFlowEland.db.test.ts.
 */
describe('Eland (VIP) pages stay off the Technical Office path', () => {
  it('no customer portal page imports the Technical Office path screens or its API client', () => {
    assert.ok(customerPages.length > 20, 'customer pages were found');
    const reached = [...importGraph(customerPages)].map((f) => path.relative(src, f));
    const leaks = reached.filter((f) => f.startsWith(path.join('components', 'quotation-flow')) || f.endsWith('quotationFlowApiService.ts'));
    assert.deepEqual(leaks, []);
  });

  it('the Technical Office quotation page is routed only under /internal', () => {
    const app = fs.readFileSync(path.join(src, 'App.tsx'), 'utf8');
    const start = app.indexOf('function CustomerPortalPages(');
    const end = app.indexOf('function CustomerBottomNav(');
    assert.ok(start > 0 && end > start);
    const customerPortal = app.slice(start, end);
    assert.doesNotMatch(customerPortal, /TechnicalOfficeQuotationPage|quotation-flow|quotationFlow/);
    // The internal pages live in their own module; the TO quotation page is routed there only.
    assert.doesNotMatch(app, /TechnicalOfficeQuotationPage/);
    const internal = fs.readFileSync(path.join(src, 'app', 'InternalPortalPages.tsx'), 'utf8');
    assert.match(internal, /useMatch\('\/internal\/technical-office\/quotations\/:id'\)/);
  });

  it('the customer header of an Eland inquiry shows nothing of the path', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <AuthProvider>
          <InquiryHeaderForm
            form={buildHeaderFormFromInquiry(elandInquiry)}
            inquiry={elandInquiry}
            visibleFields={INQUIRY_HEADER_FIELDS}
            isEditable
            isCustomer
            onChange={() => undefined}
            incotermMasters={ICC_INCOTERMS_2020.map((row) => ({ code: row.code, name: row.name, active: true }))}
          />
        </AuthProvider>
      </MemoryRouter>
    );
    assert.match(html, /INQ26-77777|ELAND/);
    assert.doesNotMatch(html, TO_PATH_WORDS);
  });

  it('an Eland inquiry has no path lock, so nothing is locked or held back from pricing', () => {
    const meta = elandInquiry.commercialMetadata;
    assert.equal(readFlowLockMeta(meta, elandInquiry.id), null);
    assert.equal(flowWriteLockedReason(readFlowLockMeta(meta, elandInquiry.id), { id: 'u', roles: ['SALES_REPRESENTATIVE'] }), null);
    assert.equal(flowPricingBlockedReason(readFlowLockMeta(meta, elandInquiry.id)), null);
  });

  it('the customer keeps the same version rules: a Draft is edited in place, a sent one is copied', () => {
    const row = elandInquiry as unknown as Parameters<typeof buildInquiryVersionView>[0]['inquiry'] & object;
    const draft = buildInquiryVersionView({ inquiry: row, versions: [], isCustomer: true });
    assert.equal(draft?.canCopyToNewVersion, false);
    // Even a lock written into the metadata does not change what the customer may do.
    const locked = { ...row, commercialMetadata: { ...(row.commercialMetadata as object), [FLOW_LOCK_META_KEY]: { inquiryId: row.id, stage: 'SALES', toStatus: 'RETURNED_TO_SALES', holderUserId: null, sentOnce: true } } };
    assert.equal(buildInquiryVersionView({ inquiry: locked, versions: [], isCustomer: true })?.canCopyToNewVersion, false);
    const submitted = { ...row, status: 'SUBMITTED' };
    assert.equal(buildInquiryVersionView({ inquiry: submitted, versions: [], isCustomer: true })?.canCopyToNewVersion, true);
  });
});
