/**
 * R13-8A review fix 7: what Costing and Sales read of the saved container plan, on their own screens, in a real DOM: the plan in
 * words (the mix when the plan has several types, never "2 2 × 40HQ"), and its state (Preliminary, Final, or a plan saved before the
 * checks: "Legacy plan, not verified"). No price anywhere.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type TestUser } from '../dashboard/domTestHarness';
import type { QuotationFlowDetail, QuotationTechnicalSummary } from '../../services/quotationFlowApiService';
import { SalesTechnicalCostingSection } from '../sales-quotation/SalesTechnicalCostingSection';
import { CostingTechnicalPanel } from './CostingTechnicalView';

const costing: TestUser = { id: 'u-cost', fullName: 'Costing Manager', roles: ['COSTING_MANAGER'], permissions: { costing: true } };
const sales: TestUser = { id: 'u-sales', fullName: 'Sales Rep', roles: ['SALES_REPRESENTATIVE'], permissions: { sales: true } };

const summary = (over: Partial<QuotationTechnicalSummary>): QuotationTechnicalSummary => ({ cables: 2, cablesWithDrums: 2, drums: 9, containers: 2, containerTypeCode: '40HQ', containerTypeSelected: false, containerState: 'PRELIMINARY', containerMix: '1 × 40HQ + 1 × 20STD', ...over });
const flowOf = (technicalSummary: QuotationTechnicalSummary): QuotationFlowDetail =>
  ({
    inquiryId: 'q1', recordNoun: 'Quotation', inquiryNumber: 'QUO26-00002', versionNo: 1, isCurrent: true, customerName: 'Acme Cables', projectName: 'Substation 4',
    marketRegion: 'LOCAL', marketRegionLabel: 'Local', priority: 'NORMAL', stage: 'SALES', stageLabel: 'Sales', toStatus: 'RELEASED', toStatusLabel: 'Released',
    whereNow: 'Back with Sales after costing', holderUserId: null, holderName: null, salesUserName: 'Sara Sales', salesOwner: { userId: 's1', name: 'Sara Sales', changedByManager: false },
    lastComment: null, stageEnteredAt: null, counters: { totalWorkingDays: 0, technicalOfficeWorkingDays: 0, technicalOfficeDueDays: 3, technicalOfficeTone: 'NOT_STARTED', departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 0, PROCUREMENT: 0, COSTING: 0 }, holdWorkingDays: 0 },
    availableActions: [], sendToTechnicalOfficeBlockedReason: null, containerStudyShownByDefault: false, sentToTechnicalOfficeAt: '2026-12-01T10:00:00Z', onTechnicalOfficePath: true,
    versions: [], events: [], readOnlyBanner: null, owner: null, late: false, lateDepartment: null, technicalSummary,
  }) as unknown as QuotationFlowDetail;

const CASES: Array<{ name: string; summary: QuotationTechnicalSummary; costingWords: RegExp; costingMix: string | null; salesWords: RegExp }> = [
  { name: 'a preliminary plan of two types', summary: summary({}), costingWords: /Preliminary: not verified/, costingMix: '1 × 40HQ + 1 × 20STD', salesWords: /1 × 40HQ \+ 1 × 20STD \(preliminary\)/ },
  { name: 'a final plan of one type', summary: summary({ containers: 2, containerMix: '2 × 40HQ', containerState: 'FINAL' }), costingWords: /Final: verified/, costingMix: '2 × 40HQ', salesWords: /2 × 40HQ \(final\)/ },
  { name: 'a plan saved before the checks (legacy: a type and a count)', summary: summary({ containers: 2, containerMix: null, containerState: 'LEGACY' }), costingWords: /Legacy plan, not verified/, costingMix: null, salesWords: /2 × 40HQ \(legacy plan, not verified\)/ },
];

describe('R13-8A the saved container plan on the Costing and Sales screens', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = env = null;
  });

  for (const c of CASES) {
    it(`Costing's technical view shows ${c.name}: the state in words, and the mix in place of the count (no "2 2 × 40HQ")`, async () => {
      env = installDom(costing, () => undefined);
      ui = await mount(<CostingTechnicalPanel flow={flowOf(c.summary)} technical={null} files={[]} />, '/internal/costing');
      const state = ui.host.querySelector('[data-testid="costing-container-state"]');
      assert.ok(state, 'the state line is there');
      assert.match(state!.textContent ?? '', c.costingWords);
      const box = ui.host.querySelector('[data-testid="costing-technical-summary"]')!;
      const containers = Array.from(box.children).find((d) => /Containers/.test(d.textContent ?? ''))!;
      const words = (containers.textContent ?? '').replace(/\s+/g, ' ');
      assert.doesNotMatch(words, /\b2 2 ×|\b2 1 ×/, `the count is not printed in front of the mix: ${words}`);
      if (c.costingMix) {
        assert.equal(ui.host.querySelector('[data-testid="costing-container-mix"]')?.textContent, c.costingMix);
        assert.match(words, new RegExp(c.costingMix.replace(/[×+]/g, '.')));
      } else {
        assert.match(words, /2.*40HQ/, 'a legacy plan reads as the count and the type');
      }
      assert.equal(/USD|EGP|price|freight/i.test(box.textContent ?? ''), false, 'no price');
    });

    it(`Sales' quotation page shows ${c.name}: the plan in words and its state`, async () => {
      env = installDom(sales, () => undefined);
      ui = await mount(<SalesTechnicalCostingSection token="t" flow={flowOf(c.summary)} files={[]} filesError={null} onOpenVersion={() => undefined} />, '/internal/quotations?inquiry=q1');
      const line = ui.host.querySelector('[data-testid="sales-technical-summary"]')!.textContent ?? '';
      assert.match(line, /2 of 2 cables on drums · 9 drums/);
      assert.match(line, c.salesWords);
    });
  }

  it('no container study yet: Costing says so and prints no state; Sales says "no container study yet"', async () => {
    const none = summary({ containers: null, containerTypeCode: null, containerState: null, containerMix: null });
    env = installDom(costing, () => undefined);
    ui = await mount(<CostingTechnicalPanel flow={flowOf(none)} technical={null} files={[]} />, '/internal/costing');
    assert.equal(ui.host.querySelector('[data-testid="costing-container-state"]'), null);
    assert.match(ui.host.querySelector('[data-testid="costing-technical-summary"]')!.textContent ?? '', /No container study/);
    await ui.unmount();
    env.restore();
    env = installDom(sales, () => undefined);
    ui = await mount(<SalesTechnicalCostingSection token="t" flow={flowOf(none)} files={[]} filesError={null} onOpenVersion={() => undefined} />, '/internal/quotations?inquiry=q1');
    assert.match(ui.host.querySelector('[data-testid="sales-technical-summary"]')!.textContent ?? '', /no container study yet/);
  });
});
