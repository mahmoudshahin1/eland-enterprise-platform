/**
 * The cost preview panel and the Costing done bar as drawn (no browser needed): before it is worked out, while it runs,
 * after a passing and a refused preview, and on an error. The clicks themselves are in CostPreview.dom.test.tsx.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CostPreviewPanel, CostingDoneBar } from './CostPreviewPanel';
import { blockerItems, costingDoneState, warningItems } from './CostPreviewModel';
import type { CostPreview } from '../../services/quotationFlowApiService';

const parts = { metal: 6100, otherMaterials: 1200.5, scrap: 61, drums: 520, overheads: 788.15, shipping: 0 };

const PASS: CostPreview = {
  inquiryId: 'inq-7',
  inquiryNumber: 'QUO26-00007',
  versionNo: 1,
  computedAt: '2026-12-18T09:30:00.000Z',
  currency: 'USD',
  lines: [
    { lineNumber: 1, materialNumber: 'CU-4X70', description: 'NYY 4x70', metres: 2000, drums: 2, costPerMetre: 4.3348, costPerKm: 4334.83, lineTotal: 8669.65, parts, blocker: null, warnings: ['Scrap rule R1 has no rate for PVC.'] },
  ],
  total: 8669.65,
  complete: true,
  costingDoneWouldPass: true,
  quotationBlocker: null,
  metals: [{ metal: 'Copper', usdPerTonne: 9000, source: 'Set on the quotation', quoteDate: '2026-12-10' }],
  exchangeRates: [{ currency: 'USD', rate: 50, toCurrency: 'LE', source: 'Exchange rate table', date: '2026-01-01' }],
  rates: {
    metals: [{ metal: 'Copper', usdPerTonne: 9000, source: 'Set on the quotation', quoteDate: '2026-12-10', used: true, note: null }],
    exchangeRates: [{ currency: 'USD', rate: 50, toCurrency: 'LE', source: 'Exchange rate table', date: '2026-01-01' }],
  },
};

const REFUSED: CostPreview = {
  ...PASS,
  lines: [
    PASS.lines[0],
    { lineNumber: 2, materialNumber: 'RM-X', description: null, metres: 1000, drums: 1, costPerMetre: null, costPerKm: null, lineTotal: null, parts: null, blocker: 'no approved raw material price for RM-9', warnings: [] },
  ],
  complete: false,
  costingDoneWouldPass: false,
};

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');
const panel = (props: Partial<React.ComponentProps<typeof CostPreviewPanel>>) =>
  renderToStaticMarkup(<CostPreviewPanel preview={null} loading={false} error={null} onRun={() => undefined} {...props} />);
const bar = (preview: CostPreview | null) => renderToStaticMarkup(<CostingDoneBar preview={preview} actions={['costing_complete']} onAction={() => undefined} />);

describe('Cost preview panel (drawn)', () => {
  it('before it is worked out: the button, the label, a prompt and no numbers; Costing done is on', () => {
    const html = panel({});
    assert.match(html, /data-testid="cost-preview-run"/);
    assert.match(text(html), /Calculate/);
    assert.match(text(html), /Press Calculate to see what Costing done would lock/);
    assert.match(text(html), /Preview: not saved\. Costing done saves and locks it\./);
    assert.doesNotMatch(html, /cost-preview-table/);
    assert.doesNotMatch(bar(null), /disabled/);
  });

  it('while it runs: a loading line and the button is off', () => {
    const html = panel({ loading: true });
    assert.match(text(html), /Working out the cost/);
    assert.match(html, /<button[^>]*disabled=""[^>]*data-testid="cost-preview-run"/);
    assert.doesNotMatch(html, /cost-preview-empty/);
  });

  it('a passing preview: per km, total, rates and the warnings apart; Costing done stays on', () => {
    const t = text(panel({ preview: PASS }));
    assert.match(t, /Cost per km \(USD\)/);
    assert.match(t, /4,334\.83/);
    assert.match(t, /Total for the quotation \(USD\) 8,669\.65 USD/);
    assert.match(t, /Copper 9,000\.00 USD per tonne/);
    assert.match(t, /Warnings \(they do not stop Costing done\): Line 1 \(CU-4X70\): Scrap rule R1 has no rate for PVC\./);
    assert.doesNotMatch(t, /Costing done will refuse/);
    const b = bar(PASS);
    assert.doesNotMatch(b, /disabled/);
    assert.match(text(b), /Costing done builds the cutting and drum plans/);
  });

  it('a refused preview: each problem with what to fix; the note says Costing done will be refused, and why', () => {
    const t = text(panel({ preview: REFUSED }));
    assert.match(t, /Costing done will refuse this quotation until this is fixed: Line 2 \(RM-X\): no approved raw material price for RM-9 What to fix: Approve a price for these raw materials in Raw material prices\./);
    assert.match(t, /Cannot be costed: no approved raw material price for RM-9/);
    assert.match(t, /Total of the lines that can be costed \(1 of 2\)/);
    const b = bar(REFUSED);
    // The button stays on: the server checks again when it is pressed, and refuses.
    assert.doesNotMatch(b, /disabled/);
    assert.match(text(b), /Costing done will be refused until this is fixed\. Line 2 \(RM-X\): no approved raw material price for RM-9\./);
  });

  it('an error: the server message, no table; Costing done stays on (the server checks when it is pressed)', () => {
    const html = panel({ error: 'Only Costing sees the cost preview.' });
    assert.match(html, /role="alert"/);
    assert.match(text(html), /Only Costing sees the cost preview\./);
    assert.doesNotMatch(html, /cost-preview-table|cost-preview-empty/);
  });
});

describe('Cost preview model', () => {
  it('a line with no full cost: one sentence per reason, and Costing done goes on', () => {
    const line = (lineNumber: number, notCostedCode: 'NO_BOM' | 'NO_SETTINGS') => ({ ...REFUSED.lines[1], lineNumber, blocker: null, notCosted: 'said on the row', notCostedCode });
    const preview: CostPreview = { ...REFUSED, costingDoneWouldPass: true, lines: [line(1, 'NO_SETTINGS'), line(2, 'NO_BOM'), line(3, 'NO_SETTINGS')] };
    assert.deepEqual(blockerItems(preview), []);
    assert.match(costingDoneState(preview).note, /^Line 2 \(RM-X\) has no BOM and no cost\. .* Line 1 \(RM-X\), Line 3 \(RM-X\) is costed on its materials only: .* a Sales manager must approve the price with a reason\.$/);
  });

  it('lists the quotation refusal first, then each line, each with what to fix', () => {
    const items = blockerItems({ ...REFUSED, quotationBlocker: 'This quotation has no cables to cost.' });
    assert.deepEqual(
      items.map((i) => i.where),
      ['Quotation', 'Line 2 (RM-X)']
    );
    assert.ok(items.every((i) => i.fix && i.fix.length > 0));
  });

  it('warnings come from every line and carry no fix', () => {
    assert.deepEqual(warningItems(PASS), [{ where: 'Line 1 (CU-4X70)', text: 'Scrap rule R1 has no rate for PVC.' }]);
  });

  it('the note says Costing done will be refused only when the server said so', () => {
    assert.ok(!costingDoneState(null).refused);
    assert.ok(!costingDoneState(PASS).refused);
    assert.equal(costingDoneState(REFUSED).refused, true);
    // The server decision wins over the line view: a complete-looking preview the server refused says so.
    assert.equal(costingDoneState({ ...PASS, costingDoneWouldPass: false }).refused, true);
  });
});
