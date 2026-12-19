/**
 * The e2e button harness's Sales page helpers (docs/handoff/e2e/salesPage.mjs), pressed on the real Sales quotation
 * page in jsdom with a mocked server. The harness runs only against a live server; this keeps its selectors in step
 * with the page (round 12 X2: nine e2e checks waited for an element the page no longer had). It drives the same
 * calls the steps make: the header's offer steps Create draft > Price > Approve pricing > Issue, the owner's D2
 * waiting line, a quotation in the Technical Office box, and Copy to new version on an older version.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import React, { act } from 'react';
import { REPO_ROOT } from '../../testSupport/jsdomTools';
import { installDom, mount, skip, type FetchCall, type FetchRoute, type TestUser } from '../dashboard/domTestHarness';
import { SalesQuotations } from '../internal/SalesQuotations';

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness helpers are untyped JavaScript. */
type Helpers = Record<string, (...args: any[]) => any>;
const loadHelpers = async (): Promise<Helpers> => import(pathToFileURL(path.join(REPO_ROOT, 'docs/handoff/e2e/salesPage.mjs')).href);

const salesRep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const salesManager: TestUser = { id: 'm1', fullName: 'Mona Manager', roles: ['SALES_MANAGER'], permissions: { salesQuotations: true } };
const q = { id: 'q1', number: 'QUO26-00002' };
const pathOf = (url: string) => url.split('?')[0];
type Over = Record<string, unknown>;
type Req = { method: string; url: string; status: number };

const lock = (stage: string, toStatus: string, id = 'q1') => ({ inquiryProcessSource: 'CREATED_BY_SALES', workflowChannel: 'V2_CONFIGURATION', quotationFlowLock: { inquiryId: id, stage, toStatus, holderUserId: null, sentOnce: true } });
const inquiry = (over: Over = {}) => ({ id: 'q1', inquiryNumber: q.number, versionNo: 1, isCurrent: true, status: 'DRAFT', customerName: 'Acme Cables', currency: 'USD', lines: [], quotations: [], commercialMetadata: lock('SALES', 'RELEASED'), ...over });
const counters = { totalWorkingDays: 0, technicalOfficeWorkingDays: 0, technicalOfficeDueDays: 3, technicalOfficeTone: 'NOT_STARTED', departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 0, PROCUREMENT: 0, COSTING: 0 }, holdWorkingDays: 0 };
const flowDetail = (over: Over = {}) => ({
  inquiryId: 'q1', recordNoun: 'Quotation', inquiryNumber: q.number, versionNo: 1, isCurrent: true, customerName: 'Acme Cables', projectName: 'Substation 4',
  marketRegion: 'LOCAL', marketRegionLabel: 'Local', priority: 'NORMAL', stage: 'SALES', toStatus: 'RELEASED', whereNow: 'Back with Sales after costing',
  holderUserId: null, holderName: null, salesUserName: 'Sara Sales', salesOwner: { userId: 's1', name: 'Sara Sales', changedByManager: false }, lastComment: null,
  counters, availableActions: [], sendToTechnicalOfficeBlockedReason: null, sentToTechnicalOfficeAt: '2026-12-01T10:00:00Z', onTechnicalOfficePath: true,
  versions: [], created: { at: '2026-12-01T08:00:00Z', byName: 'Sara Sales' }, events: [], ...over,
});

/** A server whose offer moves through Create draft, Price, Approve pricing and Issue; every answer is recorded. */
function server(requests: Req[], options: { inquiry?: Over; flow?: Over; pricingApproval?: Over; offer?: Over; extra?: FetchRoute } = {}): FetchRoute {
  let quotation: Record<string, unknown> | null = options.offer ?? null;
  const base = { id: 'v1', quotationNumber: q.number, versionNo: 1, status: 'DRAFT', currency: 'USD', technicalOfferStatus: 'READY', sellingPrice: null, lines: [] };
  const priced = (status: string, over: Over = {}) => ({ ...base, ...quotation, commercialPricingStatus: status, sellingPrice: '12500', lines: [{ id: 'l1', lineNumber: 1, itemDescription: 'CU/XLPE 3x95', sellingPrice: '12500' }], ...over });
  const answer = (call: FetchCall): { status?: number; body: unknown } | undefined => {
    const p = pathOf(call.url);
    const extra = options.extra?.(call);
    if (extra) return extra;
    if (p === '/api/inquiries/q1' && call.method === 'GET') return { body: { inquiry: inquiry(options.inquiry) } };
    if (p === '/api/quotation-flow/quotations/q1') return { body: flowDetail(options.flow) };
    if (p === '/api/quotation-flow/quotations/q1/files') return { body: { files: [] } };
    if (p === '/api/v2/inquiries/q1/quotation' && call.method === 'GET') return { body: { quotation, pricingApproval: options.pricingApproval ?? null } };
    if (p === '/api/v2/inquiries/q1/quotation' && call.method === 'POST') return { body: { quotation: (quotation = { ...base, commercialPricingStatus: null }) } };
    if (p === '/api/v2/inquiries/q1/quotation/readiness') return { body: { ready: true, stage: 'X', blockingReasons: [], warnings: [], decision5Status: 'SIGNED' } };
    if (p === '/api/v2/inquiries/q1/quotation/price') return { body: { quotation: (quotation = priced('PRICING_CALCULATED')) } };
    if (p === '/api/v2/inquiries/q1/quotation/approve') return { body: { quotation: (quotation = priced('PRICING_APPROVED', { quotationApprovedAt: '2026-12-11T10:00:00Z' })) } };
    if (p === '/api/v2/inquiries/q1/quotation/issue') return { body: { quotation: (quotation = priced('PRICING_APPROVED', { issuedAt: '2026-12-12T10:00:00Z' })) } };
    return undefined;
  };
  return (call) => {
    const a = answer(call);
    requests.push({ method: call.method, url: call.url, status: a ? a.status ?? 200 : 404 });
    return a;
  };
}

/** The harness Session's reading and pressing calls, on the mounted page (requests as the harness records them). */
function session(ui: Awaited<ReturnType<typeof mount>>, requests: Req[]) {
  const norm = (t: string | null | undefined) => (t || '').replace(/\s+/g, ' ').trim();
  const s = {
    get document() {
      return document;
    },
    requests,
    text: (root?: Element | null) => norm((root || document.body).textContent),
    all: (selector: string, root?: ParentNode) => Array.from((root || document).querySelectorAll(selector)),
    settle: async (ms = 50) => act(async () => new Promise((r) => setTimeout(r, Math.min(ms, 100)))),
    waitFor: async <T,>(fn: () => T, { what = 'condition' }: { what?: string; timeout?: number } = {}) => {
      for (let i = 0; i < 160; i += 1) {
        const v = fn();
        if (v) return v;
        await act(async () => new Promise((r) => setTimeout(r, 25)));
      }
      throw new Error(`timeout waiting for ${what}`);
    },
    click: async (el: HTMLElement) => ui.click(el),
    findClickable: (label: string, { root }: { root?: ParentNode; exact?: boolean } = {}) =>
      (Array.from((root || document).querySelectorAll('button, a, [role="button"], [role="tab"]')) as HTMLElement[]).find((el) => norm(el.textContent) === label) ?? null,
  };
  return s;
}

const OFFER_STEPS = /^(Create draft|Price|Approve pricing|Issue)( \(off\))?$/;

describe('e2e Sales page helpers on the Sales quotation page', { skip }, () => {
  let restore: (() => void) | null = null;
  let mounted: Awaited<ReturnType<typeof mount>> | null = null;
  /** Mounts the Sales page; afterEach unmounts it, so a failed check ends the test instead of leaving it running. */
  const open = async (url: string) => (mounted = await mount(<SalesQuotations />, url));
  afterEach(async () => {
    await mounted?.unmount();
    mounted = null;
    restore?.();
    restore = null;
  });

  it('presses Create draft, Price, Approve pricing and Issue in the header and reads each result (fullPath salesOffer)', async () => {
    const sp = await loadHelpers();
    const requests: Req[] = [];
    restore = installDom(salesManager, server(requests, { pricingApproval: { applies: true, canApprove: true, refusedReason: null } })).restore;
    const ui = await open('/internal/quotations?inquiry=q1');
    const s = session(ui, requests);
    await sp.waitPage(s, q.number, 1);
    assert.equal(sp.headerTitle(s), `Quotation ${q.number} · V1`);
    await sp.openSection(s, 'Offer');
    assert.ok(await sp.waitStep(s, 'Create draft'));
    assert.match(sp.offerText(s), /No quotation draft yet/);
    const steps: Array<[string, string, RegExp]> = [
      ['Create draft', 'Draft created.', /^Not priced yet/],
      ['Price', 'Priced.', /^Priced, waiting for approval/],
      ['Approve pricing', 'Pricing approved.', /^Pricing approved/],
      ['Issue', 'Quotation issued.', /^Issued on/],
    ];
    for (const [label, done, status] of steps) {
      assert.ok(await sp.waitStep(s, label), `the ${label} step`);
      const r = await sp.pressOfferStep(s, q, label);
      assert.ok(r.pressed && r.posted, `${label}: ${r.statuses.join(', ')}`);
      assert.equal(r.message, done);
      assert.match(r.status, status);
      if (label === 'Price') assert.match(s.text(document.querySelector('[data-testid="sales-quotation-offer-total"]')), /12,500\.00 USD/);
      if (label === 'Issue') assert.ok(!r.steps.some((t: string) => OFFER_STEPS.test(t)), r.steps.join(' | '));
    }
  });

  it('the owner who priced it reads the D2 waiting line and finds no Approve pricing', async () => {
    const sp = await loadHelpers();
    const requests: Req[] = [];
    const reason = 'You own this quotation, so you cannot approve its pricing. A Sales manager approves it.';
    const offer = { id: 'v1', quotationNumber: q.number, versionNo: 1, currency: 'USD', commercialPricingStatus: 'PRICING_CALCULATED', sellingPrice: '100', lines: [] };
    restore = installDom(salesRep, server(requests, { offer, pricingApproval: { applies: true, canApprove: false, refusedReason: reason, refusedCode: 'OWNER' } })).restore;
    const ui = await open('/internal/quotations?inquiry=q1');
    const s = session(ui, requests);
    await sp.waitPage(s, q.number, 1);
    await s.waitFor(() => sp.offerNote(s), { what: 'the waiting line' });
    assert.match(sp.offerNote(s), /Sales manager/);
    assert.equal(s.findClickable('Approve pricing'), null);
    assert.match(sp.offerStatus(s), /^Priced, waiting for approval/);
    assert.equal(await sp.waitStep(s, 'Approve pricing', 200), null);
  });

  it('a quotation just sent: in the Technical Office box, with its result and newest step (salesSendTO)', async () => {
    const sp = await loadHelpers();
    const requests: Req[] = [];
    const send = { id: 'e0', versionNo: 1, action: 'send_to_technical_office', actionLabel: 'Sent to the Technical Office', department: 'SALES', fromStage: 'SALES', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', actorName: 'Sara Sales', comment: null, answer: null, createdAt: '2026-12-01T10:00:00Z' };
    const flow = { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', whereNow: 'Technical Office box', events: [send] };
    restore = installDom(salesRep, server(requests, { flow, inquiry: { commercialMetadata: lock('TECHNICAL_OFFICE', 'IN_BOX') } })).restore;
    const ui = await open('/internal/quotations?tab=technical_path&inquiry=q1');
    const s = session(ui, requests);
    await sp.waitPage(s, q.number, 1);
    assert.ok(await sp.openTechnical(s));
    const tracker = s.all('[data-testid="sales-technical-section"] [data-testid="flow-tracker-step"]').map((li) => s.text(li));
    const newest = tracker[tracker.length - 1] ?? '';
    assert.equal(sp.whereNow(s), 'Technical Office box');
    assert.match(newest, /^Sent to the Technical Office.*In the box/);
    assert.equal(sp.result(s, 'technical-office').state, 'with_technical_office');
  });

  it('an older version: read-only banner, Copy to new version as the header step, its dialog posts the copy (salesVersions)', async () => {
    const sp = await loadHelpers();
    const requests: Req[] = [];
    const v1 = inquiry({ isCurrent: false, inquiryGroupKey: 'G', commercialMetadata: lock('TECHNICAL_OFFICE', 'IN_PROGRESS') });
    const v2 = { ...v1, id: 'q2', versionNo: 2, isCurrent: true, supersedesInquiryId: 'q1', commercialMetadata: lock('TECHNICAL_OFFICE', 'IN_BOX', 'q2') };
    const extra: FetchRoute = (call) => {
      if (pathOf(call.url) === '/api/inquiries/q1/versions') return { body: { versions: [v2, v1] } };
      if (pathOf(call.url) === '/api/inquiries/q1/new-version' && call.method === 'POST') return { status: 201, body: { inquiry: { ...v2, id: 'q3', versionNo: 3 } } };
      return undefined;
    };
    restore = installDom(salesRep, server(requests, { inquiry: v1, flow: { isCurrent: false, stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', canCopyToNewVersion: true, copyBlockedReason: null }, extra })).restore;
    const ui = await open('/internal/quotations?inquiry=q1');
    const s = session(ui, requests);
    await sp.waitPage(s, q.number, 1);
    const banner = await s.waitFor(() => {
      const b = document.querySelector('[data-testid="inquiry-version-banner"]');
      return b && /You're viewing V1/.test(b.textContent || '') ? b : null;
    }, { what: 'the older-version banner' });
    assert.match(s.text(banner), /You're viewing V1; V2 is the newest\..*read-only/);
    assert.equal(banner.querySelector('[data-testid="inquiry-version-banner-copy"]'), null, 'Copy is offered once, in the header');
    assert.match(s.text(sp.header(s)), /Older version · read-only/);
    assert.equal(sp.nextStepText(s), 'Copy to new version');
    assert.deepEqual(sp.stepLabels(s).filter((t: string) => !t.startsWith('Copy to new version')), [], 'no other step on an older version');
    await s.click(sp.nextStep(s));
    const dialog = await s.waitFor(() => document.querySelector('[data-testid="copy-version-dialog"]'), { what: 'the copy dialog' });
    assert.ok(dialog.querySelector('textarea[placeholder="Reason"]'));
    const confirm = s.all('button', dialog).find((b) => s.text(b) === 'Copy to new version') as HTMLButtonElement;
    await s.click(confirm);
    await s.waitFor(() => requests.some((r) => r.method === 'POST' && pathOf(r.url) === '/api/inquiries/q1/new-version'), { what: 'the copy' });
    await ui.waitFor(() => ui.where.search === '?inquiry=q3', 'the page on the new version');
  });
});
