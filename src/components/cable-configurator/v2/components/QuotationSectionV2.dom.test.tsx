/**
 * Block 2 (UX review), items 1-3, pressed in a real DOM (jsdom) with a mocked server: the staff V2 quotation panel
 * asks readiness for the next step only, shows one primary button for that step, keeps Return / Revise / Export
 * under More, shows the totals before approval, and on the Technical Office path waits for Costing done.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../../dashboard/domTestHarness';
import { NOT_SENT_YET_TEXT, QuotationSectionV2, WAITING_FOR_COSTING_TEXT } from './QuotationSectionV2';
import { groupReasons, limitReasonGroups, plainReason, quotationNextStep, readinessStageFor } from './quotationSectionSteps';

const salesRep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const pathOf = (url: string) => url.split('?')[0];
const stageOf = (url: string) => new URLSearchParams(url.split('?')[1] || '').get('stage');

type Quotation = Record<string, unknown> | null;

function serverWith(state: { quotation: Quotation; readiness?: Record<string, unknown>; readinessFails?: boolean }) {
  return (call: FetchCall) => {
    const p = pathOf(call.url);
    if (p === '/api/v2/inquiries/inq1/quotation' && call.method === 'GET') return { body: { quotation: state.quotation } };
    if (p === '/api/v2/inquiries/inq1/quotation/readiness' && state.readinessFails)
      return { status: 500, body: { error: 'Readiness could not be read.' } };
    if (p === '/api/v2/inquiries/inq1/quotation/readiness')
      return {
        body: state.readiness ?? { ready: true, stage: stageOf(call.url), blockingReasons: [], warnings: [], decision5Status: 'SIGNED' },
      };
    return undefined;
  };
}

const draft = (over: Record<string, unknown> = {}) => ({
  id: 'q1',
  quotationNumber: 'QUO26-00002',
  versionNo: 1,
  status: 'DRAFT',
  currency: 'USD',
  commercialPricingStatus: 'NOT_CONFIGURED',
  technicalOfferStatus: 'NOT_READY',
  commercialOfferStatus: 'NOT_READY',
  sellingPrice: null,
  lines: [{ id: 'l1', lineNumber: 1, itemDescription: 'CU/XLPE 3x95', sellingPrice: null }],
  ...over,
});

const buttons = (ui: Awaited<ReturnType<typeof mount>>) => ui.all('button').map((b) => b.textContent?.trim());

describe('quotation panel steps (pure)', () => {
  it('picks the next step and its readiness stage', () => {
    assert.equal(quotationNextStep(null), 'CREATE_DRAFT');
    assert.equal(readinessStageFor('CREATE_DRAFT'), 'CREATE_DRAFT');
    assert.equal(quotationNextStep({ commercialPricingStatus: 'NOT_CONFIGURED' }), 'PRICE');
    assert.equal(quotationNextStep({ commercialPricingStatus: 'PRICING_CALCULATED' }), 'APPROVE');
    assert.equal(quotationNextStep({ commercialPricingStatus: 'PRICED' }), 'APPROVE');
    // Approve pricing is checked by the server against the APPROVE stage.
    assert.equal(readinessStageFor('APPROVE'), 'APPROVE');
    assert.equal(quotationNextStep({ commercialPricingStatus: 'PRICING_APPROVED' }), 'ISSUE');
    assert.equal(readinessStageFor('ISSUE'), 'ISSUE');
    assert.equal(quotationNextStep({ commercialPricingStatus: 'PRICING_APPROVED', issuedAt: '2026-12-01' }), 'DONE');
    assert.equal(readinessStageFor('DONE'), null);
  });

  it('groups reasons per line in plain words and keeps the first three', () => {
    const groups = groupReasons([
      'Line 2: cutting length plan required.',
      'Line 1: CONFIRMED drum plan required.',
      'Line 1: pricing must be PRICING_APPROVED before issue.',
      'Line 1: CONFIRMED drum plan required.',
      'Decision 5 unsigned — production issue blocked (Option B / LME-base only).',
      'Line 2: something the server says',
    ]);
    assert.deepEqual(groups, [
      { title: null, reasons: ['Production sign-off by Finance is pending.'] },
      { title: 'Line 1', reasons: ['The drum plan is not confirmed yet.', 'Pricing is not approved yet.'] },
      { title: 'Line 2', reasons: ['Cutting lengths are not planned yet.', 'something the server says'] },
    ]);
    // The reasons the APPROVE stage gives are in plain words too.
    assert.equal(plainReason('technical offer attachment required.'), 'The technical offer (datasheet) is missing.');
    assert.equal(plainReason('commercial pricing snapshot required.'), 'Not priced yet.');
    assert.equal(
      plainReason('catalog cable has no technical datasheet. The offer continues without a TDS file.'),
      'This catalog cable has no datasheet. The offer goes without one.'
    );
    const limited = limitReasonGroups(groups, 3);
    assert.equal(limited.hidden, 2);
    assert.deepEqual(limited.shown.map((g) => g.reasons.length), [1, 2]);
  });
});

describe('V2 quotation panel (staff)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('before a draft: asks CREATE_DRAFT readiness, no Issue reasons, no Decision 5, one Create draft button', async () => {
    const dom = installDom(salesRep, serverWith({ quotation: null }));
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => /Ready to create the draft/.test(ui.text()), 'the readiness badge');
    const stages = dom.calls.filter((c) => pathOf(c.url).endsWith('/readiness')).map((c) => stageOf(c.url));
    assert.deepEqual(stages, ['CREATE_DRAFT']);
    assert.doesNotMatch(ui.text(), /Decision 5|BLOCKED/);
    assert.deepEqual(buttons(ui).filter((b) => b !== 'Refresh'), ['Create draft']);
    await ui.unmount();
  });

  it('shows the first three reasons per line and +N more', async () => {
    const dom = installDom(
      salesRep,
      serverWith({
        quotation: null,
        readiness: {
          ready: false,
          stage: 'CREATE_DRAFT',
          blockingReasons: ['Line 1: a', 'Line 1: b', 'Line 2: c', 'Line 2: d', 'Line 3: e'],
          warnings: [],
          decision5Status: 'SIGNED',
        },
      })
    );
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => /Not ready to create the draft/.test(ui.text()), 'the readiness badge');
    assert.equal(ui.all('[data-testid="v2-quotation-readiness"] li').length, 3);
    await ui.click(ui.button('+2 more'));
    assert.equal(ui.all('[data-testid="v2-quotation-readiness"] li').length, 5);
    await ui.unmount();
  });

  it('a new draft shows Price only; Return, Revise and Export sit under More; the reason box opens on Return', async () => {
    const dom = installDom(salesRep, serverWith({ quotation: draft() }));
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => /Ready to price/.test(ui.text()), 'the readiness badge');
    assert.deepEqual(
      dom.calls.filter((c) => pathOf(c.url).endsWith('/readiness')).map((c) => stageOf(c.url)),
      ['PRICE']
    );
    assert.match(ui.byTestId('v2-quotation-status').textContent || '', /Not priced yet/);
    assert.doesNotMatch(ui.text(), /NOT_CONFIGURED|NOT_READY/);
    assert.deepEqual(buttons(ui).filter((b) => b !== 'Refresh'), ['Price', 'More']);
    assert.equal(ui.host.querySelector('input[placeholder^="Why is it returned"]'), null);
    await ui.click(ui.button('More'));
    assert.deepEqual(buttons(ui).filter((b) => !['Refresh', 'Price', 'More'].includes(b || '')), ['Return', 'Revise', 'Export Commercial Offer PDF']);
    assert.equal(ui.host.querySelector('input[placeholder^="Why is it returned"]'), null);
    await ui.click(ui.button('Return'));
    assert.ok(ui.host.querySelector('input[placeholder^="Why is it returned"]'));
    await ui.unmount();
  });

  it('a priced draft shows the line totals and the grand total above Approve pricing', async () => {
    const dom = installDom(
      salesRep,
      serverWith({
        quotation: draft({
          commercialPricingStatus: 'PRICING_CALCULATED',
          sellingPrice: '12500.5',
          lines: [{ id: 'l1', lineNumber: 1, itemDescription: 'CU/XLPE 3x95', sellingPrice: '12500.5' }],
        }),
      })
    );
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-totals"]')), 'the totals');
    assert.match(ui.byTestId('v2-quotation-status').textContent || '', /Priced, waiting for approval/);
    const totals = ui.byTestId('v2-quotation-totals').textContent || '';
    assert.match(totals, /CU\/XLPE 3x95/);
    assert.match(totals, /Grand total/);
    assert.match(totals, /12,500\.50 USD/);
    assert.deepEqual(buttons(ui).filter((b) => b !== 'Refresh'), ['Approve pricing', 'More']);
    assert.deepEqual(
      dom.calls.filter((c) => pathOf(c.url).endsWith('/readiness')).map((c) => stageOf(c.url)),
      ['APPROVE']
    );
    await ui.unmount();
  });

  it('an approved draft asks ISSUE readiness and Issue is the one primary step', async () => {
    const dom = installDom(
      salesRep,
      serverWith({ quotation: draft({ commercialPricingStatus: 'PRICING_APPROVED', sellingPrice: '10' }) })
    );
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => /Ready to issue/.test(ui.text()), 'the readiness badge');
    assert.match(ui.byTestId('v2-quotation-status').textContent || '', /Pricing approved/);
    assert.deepEqual(buttons(ui).filter((b) => b !== 'Refresh'), ['Issue', 'More']);
    assert.equal((ui.byTestId('v2-quotation-issue') as HTMLButtonElement).disabled, false);
    await ui.unmount();
  });

  it('on the Technical Office path before Costing done: one line, no actions, no quotation reads', async () => {
    const dom = installDom(salesRep, serverWith({ quotation: null }));
    restore = dom.restore;
    const meta = { quotationFlowLock: { inquiryId: 'inq1', stage: 'COSTING', toStatus: 'RELEASED', holderUserId: null, sentOnce: true } };
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" commercialMetadata={meta} />, '/');
    assert.equal(ui.byTestId('v2-quotation-waiting-costing').textContent, WAITING_FOR_COSTING_TEXT);
    assert.deepEqual(buttons(ui), []);
    assert.equal(dom.calls.filter((c) => pathOf(c.url).startsWith('/api/v2/')).length, 0);
    await ui.unmount();
  });

  it('on the path after Costing done: the actions are back', async () => {
    const dom = installDom(salesRep, serverWith({ quotation: null }));
    restore = dom.restore;
    const meta = { quotationFlowLock: { inquiryId: 'inq1', stage: 'SALES', toStatus: 'RELEASED', holderUserId: null, sentOnce: true } };
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" commercialMetadata={meta} />, '/');
    await ui.waitFor(() => buttons(ui).includes('Create draft'), 'Create draft');
    assert.equal(ui.host.querySelector('[data-testid="v2-quotation-waiting-costing"]'), null);
    await ui.unmount();
  });

  it('a version never sent (no path lock of its own): the actions are shown', async () => {
    const dom = installDom(salesRep, serverWith({ quotation: null }));
    restore = dom.restore;
    // A copy carries the lock of the version it came from; it is not this version's lock.
    const meta = { quotationFlowLock: { inquiryId: 'older', stage: 'COSTING', toStatus: 'RELEASED', holderUserId: null, sentOnce: true } };
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" commercialMetadata={meta} />, '/');
    await ui.waitFor(() => buttons(ui).includes('Create draft'), 'Create draft');
    assert.equal(ui.host.querySelector('[data-testid="v2-quotation-waiting-costing"]'), null);
    await ui.unmount();
  });

  it('a version on the path but not sent yet: says to send it to the Technical Office first', async () => {
    const dom = installDom(salesRep, serverWith({ quotation: null }));
    restore = dom.restore;
    const meta = { quotationFlowLock: { inquiryId: 'inq1', stage: 'SALES', toStatus: 'NOT_SENT', holderUserId: null, sentOnce: false } };
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" commercialMetadata={meta} />, '/');
    assert.equal(ui.byTestId('v2-quotation-waiting-costing').textContent, NOT_SENT_YET_TEXT);
    assert.deepEqual(buttons(ui), []);
    assert.equal(dom.calls.filter((c) => pathOf(c.url).startsWith('/api/v2/')).length, 0);
    await ui.unmount();
  });

  it('when readiness cannot be read, an existing draft still shows (no Create draft)', async () => {
    const dom = installDom(salesRep, serverWith({ quotation: draft(), readinessFails: true }));
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => /Readiness could not be read/.test(ui.text()), 'the error');
    assert.match(ui.byTestId('v2-quotation-status').textContent || '', /Not priced yet/);
    assert.doesNotMatch(ui.text(), /No quotation draft yet/);
    assert.equal(buttons(ui).includes('Create draft'), false);
    assert.ok(buttons(ui).includes('Price'));
    await ui.unmount();
  });
});
