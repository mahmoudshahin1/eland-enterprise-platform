/** The older Approve Pricing: never on a Sales quotation (its offer has the approval), kept for VIP, and a refusal is shown. */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';

const costing: TestUser = { id: 'c1', fullName: 'Cara Costing', roles: ['COSTING_MANAGER'], permissions: { costingPricing: true } };
let cleanup: (() => Promise<void>) | null = null;
afterEach(async () => {
  await cleanup?.();
  cleanup = null;
});

async function mount(commercialMetadata: unknown, answer: (call: FetchCall) => { status?: number; body: unknown } | undefined = () => undefined) {
  const dom = installDom(costing, answer);
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const { StaffV2QuotationPanel } = await import('./StaffV2QuotationPanel');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let approved = 0;
  cleanup = async () => {
    await act(async () => root.unmount());
    dom.restore();
  };
  await act(async () =>
    root.render(
      <StaffV2QuotationPanel
        inquiryId="inq-1" jwtToken="t" isCustomer={false} isV2Inquiry canManageV2Quotation={false} canApprovePricing quotationId="q-1"
        commercialPricingStatus="PRICING_APPROVAL_REQUIRED" commercialMetadata={commercialMetadata} onPricingApproved={() => { approved += 1; }}
      />
    )
  );
  const get = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const press = async () => {
    await act(async () => get('approve-pricing-button')!.click());
    for (let i = 0; i < 4; i += 1) await act(async () => new Promise((r) => setTimeout(r, 5)));
  };
  return { get, press, approved: () => approved };
}

const VIP = { workflowChannel: 'V2_CONFIGURATION', inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'CUSTOMER_OVERRIDE' };

describe('The older Approve Pricing button', { skip }, () => {
  it('is not on a Sales quotation: its offer has the approval', async () => {
    const sales = await mount({ workflowChannel: 'V2_CONFIGURATION', inquiryProcessSource: 'CREATED_BY_SALES' });
    assert.equal(sales.get('approve-pricing-panel'), null);
  });

  it('is still on a VIP inquiry and approves', async () => {
    const vip = await mount(VIP, (call) => (call.url.includes('/approve-pricing') ? { body: { quotation: { id: 'q-1' } } } : undefined));
    await vip.press();
    assert.equal(vip.approved(), 1);
    assert.equal(vip.get('approve-pricing-refusal'), null);
  });

  it('says why when the server refuses', async () => {
    const vip = await mount(VIP, (call) => (call.url.includes('/approve-pricing') ? { status: 403, body: { error: 'Your role is not authorized to approve pricing rules.' } } : undefined));
    await vip.press();
    assert.equal(vip.get('approve-pricing-refusal')?.textContent, 'Your role is not authorized to approve pricing rules.');
    assert.ok(vip.get('approve-pricing-button'), 'the button stays, to try again');
  });
});
