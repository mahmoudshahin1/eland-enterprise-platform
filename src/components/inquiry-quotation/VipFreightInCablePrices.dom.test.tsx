/**
 * Eland (VIP) screens in a real DOM (jsdom): freight already inside the cable prices (commercialFreightCoverage) is not
 * added again. The Container Study chips, the contract step, the customer footer and the staff summary bar show the
 * grand total without a second freight, and "Included in cable prices" in place of a 0.00 freight when every group is
 * costed. Without coverage they show exactly what they showed before. The layout of each is unchanged.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type TestUser } from '../dashboard/domTestHarness';
import { VipContainerStudyPlanner } from './VipContainerStudyPlanner';
import { VipContractStep } from './VipContractStep';
import { InquirySummaryBar } from './InquirySummaryBar';
import { CustomerInquiryFooterKpis } from '../customer/CustomerInquiryFooterKpis';
import { inquiryFreightLabel, resolveInquiryCommercialTotals } from '../../domain/inquiryGrandTotal';
import type { OfferFreightCoverage } from '../../domain/offerFreightCoverage';

const customer: TestUser = { id: 'c1', fullName: 'Eland Buyer', roles: ['CUSTOMER_ADMIN'], permissions: {} };
const route = (call: { url: string }) => (call.url.startsWith('/api/master/drums') ? { body: { drums: [] } } : undefined);

const allCosted: OfferFreightCoverage = { allGroupsCosted: true, costedContainers: 1, offerShipmentTotal: 0, pricedFreight: 0, estimatedContainers: 0 };
const partial: OfferFreightCoverage = { allGroupsCosted: false, costedContainers: 1, offerShipmentTotal: 2800, pricedFreight: 2800, estimatedContainers: 1 };

/** What the inquiry screen passes on: its one Grand Total with the coverage the server attached. */
const screenTotals = (coverage: OfferFreightCoverage | null) =>
  resolveInquiryCommercialTotals({ productsTotal: 12500, containerType: '40HQ', destination: 'Doncaster', containerCount: 1, freightCoverage: coverage });
const usd = (n: number) => `${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;

describe('Eland (VIP) screens: no double freight (jsdom)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const planner = (freightCoverage: OfferFreightCoverage | null) => (
    <VipContainerStudyPlanner
      inquiryId="inq1"
      totalDrums={1}
      totalLengthMeters={1000}
      destination="Doncaster"
      incoterm="CIF"
      selectedContainerType="40HQ"
      hasSavedSelection
      savedContainerCount={1}
      onSelectContainerType={() => undefined}
      lines={[]}
      productsTotal={12500}
      currency="USD"
      freightCoverage={freightCoverage}
    />
  );
  const chips = (text: string) => ({
    freight: /Sea Freight \(40HQ\): ([^\n]*?)=/.exec(text)?.[1]?.trim(),
    grand: /Grand Total \(CIF Doncaster\):\s*(\$[\d,.]+ USD)/.exec(text)?.[1],
    estimate: /Estimated Sea Freight:\s*(\$[\d,]+) USD/.exec(text)?.[1],
  });

  it('Container Study: every group costed, the chips add no freight and say it is in the cable prices', async () => {
    restore = installDom(customer, route).restore;
    const ui = await mount(planner(allCosted), '/');
    const c = chips(ui.text());
    assert.equal(c.freight, 'Included in cable prices');
    assert.equal(c.grand, '$12,500.00 USD', 'Products Total alone');
    assert.equal(c.estimate, '$3,300', 'the plan estimate per container type stays (it picks the cheapest container)');
    await ui.unmount();
  });

  it('Container Study: some groups costed, the chips carry the offer freight of the others plus the estimate of the rest', async () => {
    restore = installDom(customer, route).restore;
    const ui = await mount(planner(partial), '/');
    const c = chips(ui.text());
    assert.equal(c.freight, '$6,100.00', '2,800 from the offer + one estimated 40HQ to Doncaster');
    assert.equal(c.grand, '$18,600.00 USD');
    await ui.unmount();
  });

  it('Container Study: no coverage, exactly as before (the plan estimate)', async () => {
    restore = installDom(customer, route).restore;
    const ui = await mount(planner(null), '/');
    const c = chips(ui.text());
    assert.equal(c.freight, '$3,300.00');
    assert.equal(c.grand, '$15,800.00 USD');
    await ui.unmount();
  });

  const contract = (coverage: OfferFreightCoverage | null) => {
    const totals = screenTotals(coverage);
    return (
      <VipContractStep
        inquiryId="inq1"
        inquiryNumber="INQ-1"
        quotationLabel="QT-1 · v1"
        currency="USD"
        productsTotal={totals.productsTotal}
        freightTotal={totals.freightTotal}
        freightIncludedInPrices={totals.freightIncludedInPrices}
        grandTotal={totals.grandTotal}
        metalBasisDate={null}
        validUntil={null}
        canSubmit
        submitted={false}
        submittedAt={null}
        fulfillmentType="DIRECT_ORDER"
        initialReference=""
        token={null}
        onBackToOffer={() => undefined}
        onOpenOffer={() => undefined}
        onSubmit={async () => undefined}
      />
    );
  };

  it('contract step: every group costed, the value is the products and freight reads "Included in cable prices"', async () => {
    restore = installDom(customer, route).restore;
    const ui = await mount(contract(allCosted), '/');
    const card = ui.all('[role="radio"]').find((el) => el.getAttribute('aria-checked') === 'true')!;
    assert.match(card.textContent || '', new RegExp(`${usd(12500).replace('.', '\\.')}products ${usd(12500).replace('.', '\\.')} · freight Included in cable prices`));
    assert.doesNotMatch(ui.text(), /freight 0\.00/);
    await ui.unmount();
  });

  it('contract step: without coverage the freight estimate and its total, as before', async () => {
    restore = installDom(customer, route).restore;
    const ui = await mount(contract(null), '/');
    assert.match(ui.text(), /15,800\.00 USDproducts 12,500\.00 USD · freight 3,300\.00 USD/);
    await ui.unmount();
  });

  it('customer footer and staff summary bar: "Included in cable prices" in place of 0.00, the grand total without a second freight', async () => {
    restore = installDom(customer, route).restore;
    const totals = screenTotals(allCosted);
    const ui = await mount(
      <>
        <CustomerInquiryFooterKpis
          totalLines={1}
          totalDrums={1}
          totalLength={1000}
          estimatedValueLabel={usd(12500)}
          freightCostLabel={inquiryFreightLabel(totals, usd)}
          grandTotalLabel={usd(totals.grandTotal!)}
          incoterm="CIF"
          destination="Doncaster"
          containerType="40HQ"
        />
        <InquirySummaryBar
          summary={{ totalLines: 1, totalQty: 1, totalLength: 1000, currency: 'USD', estimatedValue: 12500 }}
          commercialValue={12500}
          freightValue={totals.freightTotal}
          freightIncludedInPrices={totals.freightIncludedInPrices}
          grandTotalValue={totals.grandTotal}
          incoterm="CIF"
          containerType="40HQ"
        />
      </>,
      '/'
    );
    const text = ui.text();
    assert.match(text, /Sea Freight \(40HQ\)Included in cable prices/, 'footer freight card');
    assert.match(text, /Grand Total \(CIF\)12,500\.00 USD/, 'footer grand total = products');
    assert.match(text, /Freight \(40HQ\): Included in cable prices/, 'summary bar helper');
    assert.doesNotMatch(text, /Incl\. \$0 Freight/);
    await ui.unmount();
  });

  it('customer footer and staff summary bar without coverage: as before', async () => {
    restore = installDom(customer, route).restore;
    const totals = screenTotals(null);
    const ui = await mount(
      <>
        <CustomerInquiryFooterKpis
          totalLines={1}
          totalDrums={1}
          totalLength={1000}
          estimatedValueLabel={usd(12500)}
          freightCostLabel={inquiryFreightLabel(totals, usd)}
          grandTotalLabel={usd(totals.grandTotal!)}
          incoterm="CIF"
          destination="Doncaster"
          containerType="40HQ"
        />
        <InquirySummaryBar
          summary={{ totalLines: 1, totalQty: 1, totalLength: 1000, currency: 'USD', estimatedValue: 12500 }}
          commercialValue={12500}
          freightValue={totals.freightTotal}
          freightIncludedInPrices={totals.freightIncludedInPrices}
          grandTotalValue={totals.grandTotal}
          incoterm="CIF"
          containerType="40HQ"
        />
      </>,
      '/'
    );
    const text = ui.text();
    assert.match(text, /Sea Freight \(40HQ\)3,300\.00 USD/);
    assert.match(text, /Incl\. \$3,300 Freight \(40HQ\)/);
    await ui.unmount();
  });
});
