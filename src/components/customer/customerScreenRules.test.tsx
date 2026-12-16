import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';
import { CustomerHomeHero } from './CustomerHomeHero';
import { CustomerInquiryDetailHero, CustomerInquiryPrimaryActions } from './CustomerInquiryDetailChrome';
import { customerInquiryPrimaryAction } from './customerInquiryDetailPresentation';
import { CustomerOfferDecisionBar, customerOfferDecisionActions, customerOfferDecisionPendingFor } from './CustomerOfferDecisionBar';
import {
  V2CustomerDashboardView,
  V2CustomerInquiryDetailView,
  V2CustomerInquiryListView,
} from '../v2/customer/V2CustomerInquiryViews';
import { portalCanceledSubtitle } from '../../domain/inquiryPortalLifecycle';

/**
 * Item 10 (screen design rules) on the customer pages: the shared PageHeader, one primary action in the
 * shared ActionBar, the shared loading / empty / error pieces, version text only from the shared label,
 * and the large files split into smaller ones in the same folder.
 */

const read = (path: string) => readFileSync(path, 'utf8');
const lineCount = (path: string) => read(path).split('\n').length;
const render = (node: React.ReactElement) =>
  renderToStaticMarkup(React.createElement(MemoryRouter, { initialEntries: ['/customer'] }, node));

/** ActionBar's primary button and the ui Button's primary variant. */
const countPrimaries = (html: string) =>
  (html.match(/border-\[#0050a2\] bg-\[#0050a2\] text-white/g) || []).length + (html.match(/bg-brand-500 hover:bg-brand-400/g) || []).length;

const C = 'src/components/customer';
const V = 'src/components/v2/customer';

const CUSTOMER_REGISTER_FILES = [
  `${C}/CustomerInquiryList.tsx`,
  `${C}/useCustomerInquiryList.ts`,
  `${C}/CustomerInquiryListControls.tsx`,
  `${C}/CustomerInquiryListParts.tsx`,
  `${C}/CustomerInquiryCards.tsx`,
  `${C}/CustomerInquiryTable.tsx`,
  `${C}/CustomerQuotationListViews.tsx`,
  `${C}/CustomerInquiryExpandPanel.tsx`,
];
const CHROME_FILES = [
  `${C}/CustomerInquiryDetailChrome.tsx`,
  `${C}/CustomerInquiryPrimaryActions.tsx`,
  `${C}/CustomerInquiryRails.tsx`,
  `${C}/CustomerInquiryFooterKpis.tsx`,
];
const V2_VIEW_FILES = [
  `${V}/V2CustomerInquiryViews.tsx`,
  `${V}/V2CustomerDashboardView.tsx`,
  `${V}/V2CustomerInquiryListView.tsx`,
  `${V}/V2CustomerInquiryDetailView.tsx`,
];
const IN_SCOPE_FILES = [
  `${C}/CustomerDashboard.tsx`,
  `${C}/CustomerHomeHero.tsx`,
  `${C}/CustomerInquiryDetail.tsx`,
  `${C}/CustomerQuotationView.tsx`,
  `${C}/CustomerActionBar.tsx`,
  ...CUSTOMER_REGISTER_FILES,
  ...CHROME_FILES,
  ...V2_VIEW_FILES,
  `${V}/V2CustomerDashboardPage.tsx`,
  `${V}/V2CustomerInquiryListPage.tsx`,
  `${V}/V2CustomerInquiryDetailPage.tsx`,
  `${V}/V2CustomerQuotationsPage.tsx`,
];

const inquiry = (overrides: Partial<CommercialInquiryDto> = {}): CommercialInquiryDto =>
  ({
    id: 'inq-1',
    inquiryNumber: 'INQ-1001',
    status: 'DRAFT',
    versionNo: 2,
    isCurrent: true,
    inquiryDate: '2026-12-01',
    customerName: 'Customer A',
    projectName: 'Project A',
    currency: 'USD',
    lines: [],
    quotations: [],
    commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW' },
    ...overrides,
  }) as unknown as CommercialInquiryDto;

const primaryActionProps = {
  canEdit: true,
  canSave: false,
  canCalculate: true,
  canApprove: false,
  canCancel: true,
  canCopy: true,
  savingHeader: false,
  costingLoading: false,
  hasLines: true,
  onEdit: () => undefined,
  onSave: () => undefined,
  onCalculate: () => undefined,
  onApprove: () => undefined,
  onCancel: () => undefined,
  onCopy: () => undefined,
};

describe('item 10.1: the customer pages use the shared PageHeader', () => {
  it('Home, the register and the inquiry screen header are built on PageHeader', () => {
    assert.match(read(`${C}/CustomerDashboard.tsx`), /<CustomerHomeHero/);
    for (const file of [`${C}/CustomerHomeHero.tsx`, `${C}/CustomerInquiryList.tsx`, `${C}/CustomerInquiryDetailChrome.tsx`]) {
      const src = read(file);
      assert.match(src, /<PageHeader/, file);
      assert.doesNotMatch(src, /CustomerPageHero/, `${file} has no page-local hero`);
    }
    const home = render(<CustomerHomeHero firstName="Pat" onNewInquiry={() => undefined} />);
    assert.match(home, /class="eq-h1[^"]*">Welcome back, Pat!/);
    assert.match(home, /data-tour="customer-home-welcome"/);

    const hero = render(<CustomerInquiryDetailHero inquiry={inquiry()} />);
    assert.match(hero, /aria-label="Inquiry Header Hero"/);
    assert.match(hero, /class="eq-h1/);
    assert.match(hero, /aria-label="Breadcrumb"/);
    assert.match(hero, /data-testid="version-label">V2 · Current</);
    // The journey panel: phases and a slim progress bar; no total until the inquiry is priced.
    assert.match(hero, /data-testid="inquiry-journey-summary"/);
    assert.match(hero, /role="progressbar" aria-label="Inquiry progress"/);
    assert.doesNotMatch(hero, /data-testid="total-contract-value"/);
    const priced = render(
      <CustomerInquiryDetailHero inquiry={inquiry()} totalContractValue={{ amount: '1,041,953.82 USD', caption: 'Products and freight (CIF), this version' }} />
    );
    // Once priced, the total sits in the same navy panel as the phases, not in a white box inside it.
    assert.match(priced, /data-testid="total-contract-value"[\s\S]*Total contract value[\s\S]*1,041,953\.82 USD[\s\S]*Products and freight \(CIF\), this version/);
    assert.doesNotMatch(priced, /eq-panel eq-panel-pad text-left/);
  });

  it('the V2 customer views render PageHeader; the V2 pages and the detail wrapper are documented wrappers', () => {
    const dashboard = render(
      <V2CustomerDashboardView greetingName="Pat" loadState="ready" total={1} draftTotal={1} submittedTotal={0} quotedTotal={0} recent={[inquiry()]} />
    );
    const list = render(
      <V2CustomerInquiryListView
        loadState="ready"
        rows={[inquiry()]}
        total={1}
        page={1}
        pageSize={25}
        search=""
        status=""
        creating={false}
        projectName=""
        customerReference=""
        onSearchChange={() => undefined}
        onStatusChange={() => undefined}
        onApplyFilters={() => undefined}
        onPageChange={() => undefined}
        onProjectNameChange={() => undefined}
        onCustomerReferenceChange={() => undefined}
        onCreate={() => undefined}
      />
    );
    const detail = render(<V2CustomerInquiryDetailView loadState="ready" inquiry={inquiry()} />);
    for (const [name, html] of [
      ['dashboard', dashboard],
      ['list', list],
      ['detail', detail],
    ] as const) {
      assert.match(html, /class="eq-h1/, name);
    }
    assert.match(read(`${V}/V2CustomerQuotationsPage.tsx`), /<PageHeader/);
    for (const file of [
      `${V}/V2CustomerDashboardPage.tsx`,
      `${V}/V2CustomerInquiryListPage.tsx`,
      `${V}/V2CustomerInquiryDetailPage.tsx`,
      `${C}/CustomerInquiryDetail.tsx`,
    ]) {
      assert.match(read(file), /Wrapper \(item 10\)/, `${file} is documented as a wrapper`);
    }
    assert.match(read(`${C}/CustomerQuotationView.tsx`), /not a page of its own/);
    assert.match(read('src/components/inquiry-quotation/CommercialInquiryDetail.tsx'), /<CustomerInquiryDetailHero/);
  });
});

describe('item 10.2: one primary action per customer screen, in the shared ActionBar', () => {
  it('Home, the V2 dashboard and the V2 list each show exactly one primary action', () => {
    const home = render(<CustomerHomeHero firstName="Pat" onNewInquiry={() => undefined} />);
    assert.equal(countPrimaries(home), 1);
    assert.match(home, /data-testid="customer-home-actions"/);
    const dashboard = render(
      <V2CustomerDashboardView greetingName="Pat" loadState="ready" total={1} draftTotal={1} submittedTotal={0} quotedTotal={0} recent={[inquiry()]} />
    );
    assert.equal(countPrimaries(dashboard), 1);
    assert.match(dashboard, /href="\/v2\/customer\/inquiries"[^>]*>My Inquiries</);
    const list = render(
      <V2CustomerInquiryListView
        loadState="ready"
        rows={[inquiry()]}
        total={1}
        page={1}
        pageSize={25}
        search=""
        status=""
        creating={false}
        projectName=""
        customerReference=""
        onSearchChange={() => undefined}
        onStatusChange={() => undefined}
        onApplyFilters={() => undefined}
        onPageChange={() => undefined}
        onProjectNameChange={() => undefined}
        onCustomerReferenceChange={() => undefined}
        onCreate={() => undefined}
      />
    );
    assert.equal(countPrimaries(list), 1);
    assert.match(list, /New Inquiry/);
  });

  it('the inquiry screen shows one primary action whatever the state, the rest on the bar beside it', () => {
    const states = [
      {},
      { canCreateRevision: true },
      { canSendToSales: true },
      { canApprove: true },
      { canCalculate: false, hasLines: false },
    ];
    for (const state of states) {
      const html = render(<CustomerInquiryPrimaryActions {...primaryActionProps} {...state} />);
      assert.equal(countPrimaries(html), 1, JSON.stringify(state));
      assert.match(html, /aria-label="Inquiry actions"/);
      // No "More actions" menu: every action is a button on the bar, Cancel set apart at the end.
      assert.doesNotMatch(html, /data-action="more-actions"/);
      assert.match(html, /data-action="inquiry-copy"[^>]*>Copy as new inquiry</);
      assert.match(html, /class="[^"]*sm:ml-auto[^"]*"[^>]*data-action="inquiry-cancel"/);
      assert.match(html, /data-action="inquiry-edit"|data-action="inquiry-copy-to-new-version"/);
    }
    assert.equal(customerInquiryPrimaryAction({ canCreateRevision: true, canSendToSales: true }), 'copy_to_new_version');
    assert.equal(customerInquiryPrimaryAction({ canSendToSales: true }), 'send_to_sales');
    assert.equal(customerInquiryPrimaryAction({ canSendToSales: true, costingLoading: true }), 'calculate');
    assert.equal(customerInquiryPrimaryAction({ canApprove: true }), 'approve');
    assert.equal(customerInquiryPrimaryAction({}), 'calculate');
    // A disabled Calculate says why.
    const noLines = render(<CustomerInquiryPrimaryActions {...primaryActionProps} hasLines={false} />);
    assert.match(noLines, /title="Add a cable line first\."/);
  });

  it('the register and the quotation decision have one primary each (source checks for hook-driven screens)', () => {
    const register = CUSTOMER_REGISTER_FILES.map(read).join('\n');
    assert.equal((register.match(/kind: 'primary'/g) || []).length, 1, 'New Inquiry is the register primary');
    // The Filters drawer is its own overlay; its Apply is the only other primary button.
    const outsideDrawer = register.replace(/<Drawer[\s\S]*?<\/Drawer>/g, '');
    assert.doesNotMatch(outsideDrawer, /variant="primary"/);
    assert.match(read(`${C}/CustomerInquiryList.tsx`), /<CustomerActionBar/);
    const quotation = read(`${C}/CustomerQuotationView.tsx`);
    assert.match(quotation, /<CustomerActionBar/);
    assert.equal((quotation.match(/'primary'/g) || []).length, 1, 'Accept is the decision primary');
    assert.match(quotation, /inMenu: decision !== 'ACCEPT'/);
  });

  it("while an offer waits for a decision, Accept Offer is the ActionBar's one primary action", () => {
    assert.equal(customerInquiryPrimaryAction({ offerDecisionPending: true, canApprove: true }), 'offer_decision');
    assert.equal(customerInquiryPrimaryAction({ offerDecisionPending: true, canCreateRevision: true }), 'offer_decision');
    const offer = { busy: false, download: async () => undefined, decide: async () => undefined };
    // The Drum Schedule control needs the signed-in session; leave it out of the static render.
    const offerActions = customerOfferDecisionActions(offer, { inquiryId: 'inq-1', quotationNumber: 'QUO-1' }).filter(
      (a) => a.id !== 'drum-schedule'
    );
    for (const state of [{}, { canApprove: true }, { canSendToSales: true }, { canCreateRevision: true }]) {
      const html = render(
        <CustomerInquiryPrimaryActions {...primaryActionProps} {...state} offerDecisionPending offerActions={offerActions} />
      );
      assert.equal(countPrimaries(html), 1, JSON.stringify(state));
      assert.match(html, /class="[^"]*bg-\[#0050a2\] text-white[^"]*"[^>]*data-action="accept-offer"/);
      assert.match(html, /data-action="download-offer"/);
      // Request Clarification and Decline sit on the bar too, with no "More actions" menu.
      assert.doesNotMatch(html, /data-action="more-actions"/);
      assert.match(html, /data-action="clarify-offer"/);
      assert.match(html, /data-action="decline-offer"/);
    }
    const clarify = offerActions.find((a) => a.id === 'clarify-offer');
    const decline = offerActions.find((a) => a.id === 'decline-offer');
    assert.ok(!clarify?.inMenu && clarify?.reason, 'Request Clarification asks for its reason, on the bar');
    assert.ok(!decline?.inMenu && decline?.reason && decline.kind === 'danger', 'Decline asks for its reason, on the bar');
    // The offer strip under the header is information only.
    const strip = render(
      <CustomerOfferDecisionBar
        quotation={{ id: 'q', quotationNumber: 'QUO-1', versionNo: 1, issuedAt: '2026-12-01T00:00:00Z' } as never}
        grandTotalLabel="100.00 USD"
      />
    );
    assert.match(strip, /Offer ready/);
    assert.doesNotMatch(strip, /<button/);
    const detail = read('src/components/inquiry-quotation/CommercialInquiryDetail.tsx');
    assert.match(detail, /customerOfferDecisionPending && v2Quotation\s*\?\s*customerOfferDecisionActions\(offer/);
    // The wrapper stays mounted (no condition), so its success notice outlives the reload after a decision.
    assert.match(detail, /\n\s*<CustomerOfferDecision inquiryId=\{inquiry\.id\} quotation=\{v2Quotation\}/);
    assert.equal((detail.match(/<CustomerInquiryPrimaryActions\b/g) || []).length, 1, 'one actions block');
    assert.match(detail, /customerOfferDecisionPendingFor\(\{\s*isCustomer,\s*quotation: v2Quotation,\s*inquiryStatus: inquiry\.status,/);
    // A reason confirm is disabled while its action is disabled (no double clarification or decline).
    assert.match(read('src/components/ui/ActionBar.tsx'), /disabled=\{busy \|\| reasonAction\.disabled \|\|/);
    assert.match(detail, /\{customerOfferDecisionPending && v2Quotation && \(\s*<CustomerOfferDecisionBar/);
    // The strip sits under the page header.
    assert.ok(detail.indexOf('<CustomerOfferDecisionBar') > detail.indexOf('<CustomerInquiryPrimaryActions'));
    // The Quotation tab shows no decision of its own on the inquiry screen.
    assert.match(detail, /<CustomerQuotationView[\s\S]*?showDecision=\{false\}/);
    assert.match(read(`${C}/CustomerQuotationView.tsx`), /\{showDecision && issued && !view\.customerDecision && \(/);
  });

  it('the offer decision shows on the current submitted, quoted version, and never on a draft, an earlier version or a zero total', () => {
    const issued = { id: 'q', quotationNumber: 'QUO-1', versionNo: 1, issuedAt: '2026-12-01T00:00:00Z' } as never;
    const pending = (inquiryStatus: string, extra: Partial<{ isCustomer: boolean; grandTotal: number | null; quotation: unknown; isCurrentVersion: boolean }> = {}) =>
      customerOfferDecisionPendingFor({ isCustomer: true, quotation: issued, inquiryStatus, grandTotal: 100, ...extra } as never);
    // V1 or V2 (a copy, whatever its stored portal flag reads): the status is QUOTED once the offer is issued.
    assert.equal(pending('QUOTED'), true);
    assert.equal(pending('quoted'), true);
    assert.equal(pending('SUBMITTED'), true);
    // A real draft (also a draft revision, which starts as DRAFT) and a zero total never show it.
    assert.equal(pending('DRAFT'), false);
    assert.equal(pending('QUOTED', { grandTotal: 0 }), false);
    // Staff, no offer, an unissued offer or a decided offer: no decision.
    assert.equal(pending('QUOTED', { isCustomer: false }), false);
    assert.equal(pending('QUOTED', { quotation: null }), false);
    assert.equal(pending('QUOTED', { quotation: { id: 'q', issuedAt: null } }), false);
    assert.equal(pending('QUOTED', { quotation: { id: 'q', issuedAt: '2026-12-01T00:00:00Z', customerDecision: 'ACCEPT' } }), false);
    // A clarification request keeps the offer waiting.
    assert.equal(pending('QUOTED', { quotation: { id: 'q', issuedAt: '2026-12-01T00:00:00Z', customerDecision: 'CLARIFICATION' } }), true);
    // Owner decision 4: an earlier version keeps its offer as history; only the current version decides.
    assert.equal(pending('QUOTED', { isCurrentVersion: false }), false);
    assert.equal(pending('QUOTED', { isCurrentVersion: true }), true);
    assert.match(read('src/components/inquiry-quotation/CommercialInquiryDetail.tsx'), /isCurrentVersion: inquiry\.isCurrent !== false/);
  });

  it('the product tour still finds Calculate and Approve quotation on the action bar', () => {
    const steps = read(`${C}/tour/tourSteps.ts`);
    for (const anchor of ['inquiry-calculate', 'inquiry-quotation-approve']) {
      assert.ok(steps.includes(`[data-tour="${anchor}"]`), anchor);
    }
    const calculate = render(<CustomerInquiryPrimaryActions {...primaryActionProps} />);
    assert.match(calculate, /data-action="inquiry-calculate" data-tour="inquiry-calculate"/);
    const approve = render(<CustomerInquiryPrimaryActions {...primaryActionProps} canApprove />);
    assert.match(approve, /data-action="inquiry-quotation-approve" data-tour="inquiry-quotation-approve"/);
  });
});

describe('item 10.5: shared loading, empty and error pieces', () => {
  it('the customer pages use LoadingState / EmptyState / ErrorState instead of page-local boxes', () => {
    const register = read(`${C}/CustomerInquiryList.tsx`);
    for (const piece of ['<LoadingState', '<EmptyState', '<ErrorState']) assert.ok(register.includes(piece), piece);
    assert.doesNotMatch(register, /Loader2|animate-spin|border-amber-200 bg-amber-50/);
    for (const file of [`${V}/V2CustomerDashboardView.tsx`, `${V}/V2CustomerInquiryListView.tsx`, `${V}/V2CustomerInquiryDetailView.tsx`, `${V}/V2CustomerQuotationsPage.tsx`]) {
      assert.match(read(file), /<LoadingState/, file);
      assert.doesNotMatch(read(file), /aria-busy="true"|function LoadingState/, file);
    }
    assert.match(read(`${C}/CustomerQuotationView.tsx`), /<ErrorState/);
    const loading = render(<V2CustomerInquiryDetailView loadState="loading" inquiry={null} />);
    assert.match(loading, /role="status"[^>]*>.*Loading inquiry…/s);
  });

  it('the Technical Office S5 card and the S2 queue row use the shared loading piece', () => {
    assert.match(read('src/components/technical-office/TechnicalManagerOverviewS5.tsx'), /<TechnicalOfficeLoading text="Loading Technical Manager View\.\.\."/);
    assert.match(read('src/components/technical-office/TechnicalOfficeDispatchQueueS2.tsx'), /<LoadingState inline text="Loading queue\.\.\."/);
    assert.match(read('src/components/technical-office/TechnicalOfficeLoading.tsx'), /<LoadingState text=\{text\}/);
  });
});

describe('item 10.6: large customer files are split into smaller files in the same folder', () => {
  it('the split files exist and the large files are now small', () => {
    for (const file of [...CUSTOMER_REGISTER_FILES, ...CHROME_FILES, ...V2_VIEW_FILES, `${V}/v2CustomerLoadState.ts`]) {
      assert.ok(existsSync(file), file);
      assert.ok(lineCount(file) <= 400, `${file} has ${lineCount(file)} lines`);
    }
    assert.ok(lineCount(`${C}/CustomerInquiryList.tsx`) <= 300, 'CustomerInquiryList.tsx was 1266 lines');
    assert.ok(lineCount(`${V}/V2CustomerInquiryViews.tsx`) <= 300, 'V2CustomerInquiryViews.tsx was 520 lines');
    assert.ok(lineCount(`${C}/CustomerInquiryDetailChrome.tsx`) <= 300, 'CustomerInquiryDetailChrome.tsx was 481 lines');
    // The old modules keep their exports for existing imports.
    assert.match(read(`${V}/V2CustomerInquiryViews.tsx`), /export \{ V2CustomerInquiryListView \}/);
    assert.match(read(`${C}/CustomerInquiryDetailChrome.tsx`), /export \{ CustomerInquiryFooterKpis \}/);
  });

  it('behaviour kept: rows open on click, one row per inquiry, earlier versions behind the expander, menu ignored by row clicks', () => {
    const table = read(`${C}/CustomerInquiryTable.tsx`);
    assert.match(table, /data-testid="customer-inquiry-row"[\s\S]{0,300}shouldOpenOnRowClick\(event\)/);
    assert.match(table, /<InquiryVersionExpander/);
    assert.match(table, /<InquiryVersionRows/);
    assert.doesNotMatch(table, /<th[^>]*>\s*(Cable Type|Application)\s*<\/th>/);
    assert.match(read(`${C}/CustomerQuotationListViews.tsx`), /data-testid="customer-quotation-row"[\s\S]{0,300}shouldOpenOnRowClick\(event\)/);
    assert.match(read(`${C}/CustomerInquiryListParts.tsx`), /data-row-click="ignore"/);
    assert.doesNotMatch(CUSTOMER_REGISTER_FILES.map(read).join('\n'), /includeVersions/);
  });
});

describe('item 10.3: no in-scope screen builds its own version text', () => {
  // `V${n}` in a template, or V{n} in JSX text; file names such as -REV${n}.pdf are not screen text.
  const builtVersionText = /(?<![A-Za-z])V\$\{|(?<![A-Za-z$])V\{[A-Za-z(]/;

  it('the customer pages and their split files carry no V{n} of their own', () => {
    for (const file of IN_SCOPE_FILES) {
      assert.doesNotMatch(read(file), builtVersionText, file);
    }
  });

  it('the staff Offer column, the copy dialog and the superseded note use the shared helpers', () => {
    const register = read('src/components/inquiry-quotation/CommercialInquiryList.tsx');
    const offerColumn = register.slice(register.indexOf("case 'offer':"), register.indexOf("case 'currency':"));
    assert.ok(offerColumn.length > 0);
    assert.doesNotMatch(offerColumn, builtVersionText);
    assert.match(offerColumn, /quotationRef\(/);

    const detail = read('src/components/inquiry-quotation/CommercialInquiryDetail.tsx');
    const dialog = detail.slice(detail.indexOf('<h2 className="text-base font-bold text-slate-900">Copy to new version</h2>'));
    const sentence = dialog.slice(0, dialog.indexOf('<textarea'));
    assert.match(sentence, /<VersionLabel version=\{inquiry\} \/> : null\} stays unchanged as history/);
    assert.doesNotMatch(sentence, builtVersionText);

    const lifecycle = read('src/domain/inquiryPortalLifecycle.ts');
    const subtitle = lifecycle.slice(lifecycle.indexOf('export function portalCanceledSubtitle'), lifecycle.indexOf("if (meta.cancelReason === 'USER')"));
    assert.doesNotMatch(subtitle, builtVersionText);
    assert.equal(portalCanceledSubtitle({ cancelReason: 'SUPERSEDED', supersededByVersion: 3 }), 'Superseded by V3');
  });
});
