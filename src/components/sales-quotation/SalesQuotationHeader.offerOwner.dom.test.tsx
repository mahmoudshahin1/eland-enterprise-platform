/**
 * B3 on the Sales quotation page's header, pressed in a real DOM (jsdom): for a Sales representative who is not the
 * quotation's owner, the offer step (Create draft, Price, Issue) and Create Sales Order are disabled with the server's
 * reason, shown once; pressing them does nothing. The owner presses them.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type TestUser } from '../dashboard/domTestHarness';
import { SalesQuotationHeader } from './SalesQuotationHeader';
import { salesQuotationSteps, type SalesStep } from '../../domain/salesQuotationPage';
import { SALES_OFFER_OWNER_ONLY } from '../../domain/salesOfferOwnerRule';
import type { QuotationFlowDetail } from '../../services/quotationFlowApiService';

const rep: TestUser = { id: 's2', fullName: 'Ahmed Other', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };

const flow = {
  inquiryId: 'inq1',
  inquiryNumber: 'QUO26-00040',
  versionNo: 1,
  isCurrent: true,
  stage: 'SALES',
  toStatus: 'RELEASED',
  whereNow: 'With Sales · Costing done',
  priority: 'NORMAL',
  availableActions: [],
  customerName: 'Customer',
  projectName: 'Project',
  marketRegionLabel: 'Local',
  salesOwner: { userId: 's1', name: 'Mai Owner' },
} as unknown as QuotationFlowDetail;

function stepsFor(blocked: string | null) {
  return salesQuotationSteps({
    flow,
    offerStep: 'PRICE',
    offerReady: null,
    copy: { offered: false, blockedReason: null },
    salesOrder: { canCreate: true, label: 'Create Sales Order', blockedReason: blocked },
    offerOwnerBlocked: blocked,
  });
}

describe('Sales quotation header: B3 Sales owner steps', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('a representative who is not the owner sees Price and Create Sales Order disabled, the reason once', async () => {
    const dom = installDom(rep, () => undefined);
    restore = dom.restore;
    const pressed: SalesStep[] = [];
    const ui = await mount(<SalesQuotationHeader flow={flow} steps={stepsFor(SALES_OFFER_OWNER_ONLY)} busy={false} onStep={(s) => pressed.push(s)} />, '/');
    for (const label of ['Price', 'Create Sales Order']) {
      const button = ui.button(label) as HTMLButtonElement;
      assert.equal(button.disabled, true, label);
      assert.equal(button.title, SALES_OFFER_OWNER_ONLY, label);
      await ui.click(button);
    }
    assert.deepEqual(pressed, []);
    const notes = ui.all('[role="note"]').filter((n) => n.textContent === SALES_OFFER_OWNER_ONLY);
    assert.equal(notes.length, 1, 'the same reason is said once');
    await ui.unmount();
  });

  it('the owner presses Price and Create Sales Order', async () => {
    const dom = installDom(rep, () => undefined);
    restore = dom.restore;
    const pressed: string[] = [];
    const ui = await mount(<SalesQuotationHeader flow={flow} steps={stepsFor(null)} busy={false} onStep={(s) => pressed.push(s.label)} />, '/');
    await ui.click(ui.button('Price'));
    await ui.click(ui.button('Create Sales Order'));
    assert.deepEqual(pressed.sort(), ['Create Sales Order', 'Price']);
    assert.equal(ui.text().includes(SALES_OFFER_OWNER_ONLY), false);
    await ui.unmount();
  });
});
