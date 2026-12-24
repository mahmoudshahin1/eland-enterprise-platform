/**
 * B3 and B4 pressed in a real DOM (jsdom) with a mocked server. B3: on a Sales quotation a Sales representative who is
 * not its owner sees Create draft, Price, Price again, Issue and More → Revise disabled with the server's reason, and pressing them
 * sends nothing; the owner (and a Sales manager) press them; an Eland (VIP) inquiry keeps them. B4: a Sales manager
 * of another region sees the server's region reason instead of Approve pricing.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../../dashboard/domTestHarness';
import { QuotationSectionV2 } from './QuotationSectionV2';
import { CreateSalesOrderButton } from '../../../inquiry-quotation/CreateSalesOrderButton';
import { offerOwnerStepBlocked } from './quotationSectionSteps';
import { SALES_OFFER_OWNER_ONLY } from '../../../../domain/salesOfferOwnerRule';

const rep: TestUser = { id: 's2', fullName: 'Ahmed Other', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const manager: TestUser = { id: 'm2', fullName: 'Nadia Europe', roles: ['SALES_MANAGER'], permissions: { salesQuotations: true } };
const pathOf = (url: string) => url.split('?')[0];

const refused = { applies: true, canAct: false, refusedReason: SALES_OFFER_OWNER_ONLY };
const allowed = { applies: true, canAct: true, refusedReason: null };
const vip = { applies: false, canAct: true, refusedReason: null };

const draft = (commercialPricingStatus: string) => ({
  id: 'q1',
  quotationNumber: 'QUO26-00030',
  versionNo: 1,
  status: 'DRAFT',
  currency: 'USD',
  commercialPricingStatus,
  technicalOfferStatus: 'READY',
  commercialOfferStatus: 'READY',
  sellingPrice: commercialPricingStatus === 'NOT_CONFIGURED' ? null : '100',
  lines: [{ id: 'l1', lineNumber: 1, itemDescription: 'CU/XLPE 3x95', sellingPrice: '100' }],
});

function serverWith(quotation: unknown, offerOwner: unknown, pricingApproval: unknown = null) {
  return (call: FetchCall) => {
    const p = pathOf(call.url);
    if (p === '/api/v2/inquiries/inq1/quotation' && call.method === 'GET') return { body: { quotation, pricingApproval, offerOwner } };
    if (p === '/api/v2/inquiries/inq1/quotation/readiness') return { body: { ready: true, stage: 'X', blockingReasons: [], warnings: [], decision5Status: 'SIGNED' } };
    if (p.startsWith('/api/v2/inquiries/inq1/quotation') && call.method === 'POST') return { body: { quotation: draft('PRICING_CALCULATED') } };
    return undefined;
  };
}

const posts = (calls: FetchCall[]) => calls.filter((c) => c.method === 'POST').map((c) => pathOf(c.url));

describe('offerOwnerStepBlocked (pure)', () => {
  it('blocks Create draft, Price, Price again first and Issue for a refused user; never Approve pricing', () => {
    for (const step of ['CREATE_DRAFT', 'PRICE', 'ISSUE'] as const) assert.equal(offerOwnerStepBlocked(step, null, refused), SALES_OFFER_OWNER_ONLY);
    assert.equal(offerOwnerStepBlocked('APPROVE', 'REPRICE', refused), SALES_OFFER_OWNER_ONLY);
    assert.equal(offerOwnerStepBlocked('APPROVE', 'BUTTON', refused), null);
    assert.equal(offerOwnerStepBlocked('DONE', null, refused), null);
    assert.equal(offerOwnerStepBlocked('PRICE', null, allowed), null);
    assert.equal(offerOwnerStepBlocked('PRICE', null, vip), null);
    assert.equal(offerOwnerStepBlocked('PRICE', null, null), null, 'not said: the server still checks');
  });
});

describe('V2 quotation panel: B3 Sales owner steps', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  async function panel(user: TestUser, quotation: unknown, offerOwner: unknown, pricingApproval: unknown = null) {
    const dom = installDom(user, serverWith(quotation, offerOwner, pricingApproval));
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-status"], [data-testid="v2-quotation-create"]')), 'the offer');
    return { dom, ui };
  }

  it('Create draft: disabled with the reason for a representative who is not the owner; pressing sends nothing', async () => {
    const { dom, ui } = await panel(rep, null, refused);
    const create = ui.byTestId('v2-quotation-create') as HTMLButtonElement;
    assert.equal(create.disabled, true);
    assert.equal(create.title, SALES_OFFER_OWNER_ONLY);
    assert.equal(ui.byTestId('v2-quotation-owner-only').textContent, SALES_OFFER_OWNER_ONLY);
    await ui.click(create);
    assert.deepEqual(posts(dom.calls), []);
    await ui.unmount();
  });

  it('Create draft: the owner (allowed) presses it and the draft is asked for once', async () => {
    const { dom, ui } = await panel(rep, null, allowed);
    const create = ui.byTestId('v2-quotation-create') as HTMLButtonElement;
    assert.equal(create.disabled, false);
    assert.equal(ui.host.querySelector('[data-testid="v2-quotation-owner-only"]'), null);
    await ui.click(create);
    assert.deepEqual(posts(dom.calls), ['/api/v2/inquiries/inq1/quotation']);
    await ui.unmount();
  });

  it('Price: disabled for a non-owner; a Sales manager presses it', async () => {
    let { ui } = await panel(rep, draft('NOT_CONFIGURED'), refused);
    assert.equal((ui.byTestId('v2-quotation-price') as HTMLButtonElement).disabled, true);
    await ui.unmount();
    restore?.();
    const second = await panel(manager, draft('NOT_CONFIGURED'), allowed);
    ui = second.ui;
    const price = ui.byTestId('v2-quotation-price') as HTMLButtonElement;
    assert.equal(price.disabled, false);
    await ui.click(price);
    assert.deepEqual(posts(second.dom.calls), ['/api/v2/inquiries/inq1/quotation/price']);
    await ui.unmount();
  });

  it('Issue: disabled for a non-owner even when ready; Price again in More is disabled too', async () => {
    const { dom, ui } = await panel(rep, draft('PRICING_APPROVED'), refused, { applies: true, canApprove: false, refusedReason: 'x' });
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-issue"]')), 'Issue');
    const issue = ui.byTestId('v2-quotation-issue') as HTMLButtonElement;
    assert.equal(issue.disabled, true);
    assert.equal(issue.title, SALES_OFFER_OWNER_ONLY);
    await ui.click(ui.byTestId('v2-quotation-more'));
    const again = ui.byTestId('v2-quotation-reprice') as HTMLButtonElement;
    assert.equal(again.disabled, true);
    assert.equal(again.title, SALES_OFFER_OWNER_ONLY);
    await ui.click(again);
    await ui.click(issue);
    assert.deepEqual(posts(dom.calls), []);
    await ui.unmount();
  });

  it('More → Revise (a new offer draft): disabled with the reason for a non-owner; pressing sends nothing', async () => {
    const { dom, ui } = await panel(rep, draft('PRICING_APPROVED'), refused, { applies: true, canApprove: false, refusedReason: 'x' });
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-more"]')), 'More');
    await ui.click(ui.byTestId('v2-quotation-more'));
    const revise = ui.byTestId('v2-quotation-revise') as HTMLButtonElement;
    assert.equal(revise.disabled, true);
    assert.equal(revise.title, SALES_OFFER_OWNER_ONLY);
    await ui.click(revise);
    assert.deepEqual(posts(dom.calls), []);
    await ui.unmount();
  });

  it('More → Revise: the owner (allowed) and an Eland (VIP) inquiry press it and the revision is asked for once', async () => {
    for (const offerOwner of [allowed, vip]) {
      const { dom, ui } = await panel(rep, draft('PRICING_APPROVED'), offerOwner, { applies: true, canApprove: false, refusedReason: 'x' });
      await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-more"]')), 'More');
      await ui.click(ui.byTestId('v2-quotation-more'));
      const revise = ui.byTestId('v2-quotation-revise') as HTMLButtonElement;
      assert.equal(revise.disabled, false);
      assert.equal(revise.title, '');
      await ui.click(revise);
      await ui.waitFor(() => posts(dom.calls).length > 0, 'the revise call');
      assert.deepEqual(posts(dom.calls), ['/api/v2/inquiries/inq1/quotation/revise']);
      await ui.unmount();
      restore?.();
      restore = null;
    }
  });

  it('an Eland (VIP) inquiry keeps every step for any Sales user', async () => {
    const { dom, ui } = await panel(rep, draft('PRICING_APPROVED'), vip);
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-issue"]')), 'Issue');
    const issue = ui.byTestId('v2-quotation-issue') as HTMLButtonElement;
    await ui.waitFor(() => !issue.disabled, 'Issue enabled');
    assert.equal(ui.host.querySelector('[data-testid="v2-quotation-owner-only"]'), null);
    await ui.click(issue);
    assert.deepEqual(posts(dom.calls), ['/api/v2/inquiries/inq1/quotation/issue']);
    await ui.unmount();
  });

  it('B4: a Sales manager of another region sees the region reason and no Approve pricing button', async () => {
    const reason = 'This is a Local quotation. Only a Sales manager of the Local region approves its pricing.';
    const { dom, ui } = await panel(manager, draft('PRICING_CALCULATED'), allowed, { applies: true, canApprove: false, refusedReason: reason, refusedCode: 'OTHER_REGION' });
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-approve-waiting"]')), 'the waiting line');
    assert.equal(ui.byTestId('v2-quotation-approve-waiting').textContent, reason);
    assert.equal(ui.host.querySelector('[data-testid="v2-quotation-approve"]'), null);
    assert.deepEqual(posts(dom.calls), []);
    await ui.unmount();
  });

  it('B4: a Sales manager of the region sees Approve pricing and presses it', async () => {
    const { dom, ui } = await panel(manager, draft('PRICING_CALCULATED'), allowed, { applies: true, canApprove: true, refusedReason: null });
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-approve"]')), 'Approve pricing');
    await ui.click(ui.byTestId('v2-quotation-approve'));
    assert.deepEqual(posts(dom.calls), ['/api/v2/inquiries/inq1/quotation/approve']);
    await ui.unmount();
  });
});

describe('Create Sales Order button: B3', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('disabled with the reason when the server refuses this user; pressing does nothing', async () => {
    const dom = installDom(rep, () => undefined);
    restore = dom.restore;
    let pressed = 0;
    const ui = await mount(
      <CreateSalesOrderButton label="Create Sales Order" busy={false} error={null} disabledReason={SALES_OFFER_OWNER_ONLY} onClick={() => (pressed += 1)} />,
      '/'
    );
    const button = ui.button('Create Sales Order') as HTMLButtonElement;
    assert.equal(button.disabled, true);
    assert.equal(button.title, SALES_OFFER_OWNER_ONLY);
    assert.equal(ui.byTestId('create-sales-order-owner-only').textContent, SALES_OFFER_OWNER_ONLY);
    await ui.click(button);
    assert.equal(pressed, 0);
    await ui.unmount();
  });

  it('the owner presses it', async () => {
    const dom = installDom(rep, () => undefined);
    restore = dom.restore;
    let pressed = 0;
    const ui = await mount(<CreateSalesOrderButton label="Create Sales Order" busy={false} error={null} onClick={() => (pressed += 1)} />, '/');
    const button = ui.button('Create Sales Order') as HTMLButtonElement;
    assert.equal(button.disabled, false);
    assert.equal(ui.host.querySelector('[data-testid="create-sales-order-owner-only"]'), null);
    await ui.click(button);
    assert.equal(pressed, 1);
    await ui.unmount();
  });
});
