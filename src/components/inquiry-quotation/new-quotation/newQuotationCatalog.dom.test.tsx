/**
 * B2, pressed in a real DOM (jsdom) with a mocked server: New Quotation's "Add from catalog". Sales opens the cable
 * catalog before the quotation is saved, filters by construction type (armour), ticks cables and adds them; they
 * become lines of the draft with the quantity to confirm, and Save draft commits them as Cable Master lines.
 * Also the pure rules of catalog lines (each cable once, numbered apart from the agent's lines).
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../dashboard/domTestHarness';
import type { IntakeCustomerOption } from '../../../services/rfqIntakeApiService';
import { RfqIntakeWorkspace } from '../RfqIntakeWorkspace';
import { CATALOG_LINE_SOURCE, CATALOG_LINE_START, addCatalogPicks, catalogProposal, chosenProposals, commitLines, isCatalogLine, materialsOnList } from './newQuotationModel';
import { CableSearchSelectModal } from '../../common/CableSearchSelectModal';
import { intakeLineSourceNote } from '../../../domain/rfqIntakeAgent';
import type { IntakeProposalDto } from '../../../services/rfqIntakeApiService';

const sales: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const portalCustomer: TestUser = { id: 'cu1', fullName: 'Delta Buyer', roles: ['CUSTOMER'], permissions: {}, userType: 'customer' };
const pathOf = (url: string) => url.split('?')[0];

const CUSTOMER: IntakeCustomerOption = {
  id: 'tc-loc-003',
  code: 'TC-LOC-003',
  name: 'Delta Power Contracting',
  countryCode: 'EG',
  defaultInquiryProcessCode: 'STANDARD_WORKFLOW',
  defaultCurrency: 'USD',
  defaultMarketRegion: null,
  paymentTerms: '60 days',
  contacts: [{ id: 'c1', name: 'Delta Buyer', isPrimary: true }],
};

const product = (materialNumber: string, description: string, armour: string | null) => ({
  materialNumber,
  itemCode: materialNumber,
  customerCode: '',
  description,
  family: 'LV',
  voltage: '0.6/1 kV',
  conductor: 'Copper',
  conductorSize: '95',
  cores: '4',
  insulation: 'XLPE',
  screen: null,
  armour,
  sheath: 'PVC',
  standard: 'IEC 60502-1',
  diameterMm: 40,
  weightKgKm: 4500,
  display: { conductor: 'Copper', conductorSize: '95', cores: '4', insulation: 'XLPE', screen: null, armour, sheath: 'PVC', standard: 'IEC 60502-1' },
});

const PRODUCTS = [product('CBL-001', '4x95 CU/XLPE/SWA/PVC 0.6/1kV', 'SWA'), product('CBL-002', '4x95 CU/XLPE/PVC 0.6/1kV', 'Unarmoured')];

function server(call: FetchCall) {
  const p = pathOf(call.url);
  if (p === '/api/rfq-intake/customers') return { body: { customers: [CUSTOMER] } };
  if (p === '/api/v2/cables/products/facets') return { body: { facets: { voltage: ['0.6/1 kV'], conductor: ['Copper'], conductorSize: ['95'], cores: ['4'], standard: ['IEC 60502-1'], armour: ['SWA', 'Unarmoured'] } } };
  if (p === '/api/v2/cables/products') {
    const armour = new URLSearchParams(call.url.split('?')[1] || '').get('armour');
    const cables = PRODUCTS.filter((c) => !armour || c.armour === armour);
    return { body: { total: cables.length, page: 1, pageSize: 25, sortBy: 'material', sortDir: 'asc', category: null, cables, searchKind: 'CABLE_MASTER_CATALOG' } };
  }
  if (p === '/api/inquiries' && call.method === 'POST') return { status: 201, body: { inquiry: { id: 'new1', inquiryNumber: 'QUO26-00009', versionNo: 1, lines: [], quotations: [] } } };
  if (p === '/api/rfq-intake/inquiries/new1/commit') return { status: 201, body: { inquiryNumber: 'QUO26-00009', added: [] } };
  return undefined;
}

async function typeInto(el: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('New Quotation: catalog lines (pure)', () => {
  it('each cable once, numbered after the last catalog line, used, quantity left to Sales', () => {
    const first = addCatalogPicks([], [
      { cableCode: 'CBL-001', itemDescription: 'Cable one' },
      { cableCode: 'CBL-002', itemDescription: '' },
      { cableCode: 'CBL-001', itemDescription: 'Cable one again' },
      { cableCode: ' ', itemDescription: 'no code' },
    ]);
    assert.deepEqual(first.lines.map((l) => l.lineNo), [CATALOG_LINE_START, CATALOG_LINE_START + 1]);
    assert.deepEqual(first.skipped, ['CBL-001']);
    assert.equal(first.lines[1].text, 'CBL-002', 'a cable without a description shows its number');
    assert.deepEqual(first.choices[CATALOG_LINE_START], { use: true, quantity: '', uom: 'KM', materialNumber: 'CBL-001', requestDesign: false });
    assert.equal(first.lines[0].outcome, 'EXISTS');
    assert.equal(first.lines[0].source, CATALOG_LINE_SOURCE);
    assert.equal(isCatalogLine(first.lines[0]), true);
    assert.equal(isCatalogLine({ lineNo: 3, source: 'boq.xlsx' }), false);
    const second = addCatalogPicks(first.lines, [{ cableCode: 'CBL-003', itemDescription: 'Cable three' }, { cableCode: 'CBL-002', itemDescription: 'x' }]);
    assert.deepEqual(second.lines.map((l) => l.lineNo), [1001, 1002, 1003]);
    assert.deepEqual(second.skipped, ['CBL-002']);
    // Committed as Cable Master lines once Sales confirms the quantity.
    const choices = { ...first.choices, [CATALOG_LINE_START]: { ...first.choices[CATALOG_LINE_START], quantity: '2.5' } };
    const [line] = commitLines(chosenProposals([first.lines[0]], choices), choices);
    assert.deepEqual(
      { lineNo: line.lineNo, quantity: line.quantity, uom: line.uom, materialNumber: line.materialNumber, requestDesign: line.requestDesign, source: line.source },
      { lineNo: 1001, quantity: 2.5, uom: 'KM', materialNumber: 'CBL-001', requestDesign: false, source: CATALOG_LINE_SOURCE }
    );
    assert.equal('outcome' in line || 'parsed' in line, false, 'the browser sends no outcome and no parsed text: the server works them out again'
    );
  });
});

describe('New Quotation: catalog lines against the agent’s lines (pure)', () => {
  const agentLine = (lineNo: number, outcome: IntakeProposalDto['outcome'], materialNumber: string | null): IntakeProposalDto => ({
    ...catalogProposal(lineNo, { cableCode: materialNumber ?? 'x', itemDescription: 'agent line' }),
    source: 'boq.xlsx',
    outcome,
    candidates: materialNumber ? [{ ...catalogProposal(lineNo, { cableCode: materialNumber, itemDescription: 'agent line' }).candidates[0], parameterScore: 90, matchPercent: 90, exactMaterialNumber: false }] : [],
  });

  it('a cable Sales chose for a line (by Use this) is not added again, whatever the line\'s outcome; a new-design line has none', () => {
    const agent = [agentLine(1, 'EXISTS', 'CBL-001'), agentLine(2, 'CLOSE', 'CBL-002'), agentLine(3, 'NEW_DESIGN', null)];
    const choices = {
      1: { use: true, quantity: '1', uom: 'KM' as const, materialNumber: 'CBL-001', requestDesign: false },
      2: { use: true, quantity: '1', uom: 'KM' as const, materialNumber: 'CBL-002', requestDesign: false },
    };
    assert.deepEqual([...materialsOnList(agent, choices)], ['CBL-001', 'CBL-002']);
    const result = addCatalogPicks([], [{ cableCode: 'CBL-001', itemDescription: 'x' }, { cableCode: 'CBL-002', itemDescription: 'y' }, { cableCode: 'CBL-003', itemDescription: 'z' }], materialsOnList(agent, choices));
    assert.deepEqual(result.skipped, ['CBL-001', 'CBL-002']);
    assert.deepEqual(result.lines.map((l) => l.candidates[0]?.materialNumber), ['CBL-003']);
    // The number Sales chose counts, not a proposal Sales did not choose.
    const changed = { ...choices, 1: { ...choices[1], materialNumber: 'CBL-009' } };
    assert.deepEqual([...materialsOnList(agent, changed)], ['CBL-009', 'CBL-002']);
    const nothingChosen = { 1: { ...choices[1], materialNumber: null }, 2: { ...choices[2], materialNumber: null } };
    assert.deepEqual([...materialsOnList(agent, nothingChosen)], [], 'a proposal that is not chosen is not on the list');
  });

  it('only lines in use block the same cable: an unticked agent line lets it be added, an unticked catalog line is ticked again', () => {
    const agent = [agentLine(1, 'EXISTS', 'CBL-001')];
    const off = { 1: { use: false, quantity: '1', uom: 'KM' as const, materialNumber: 'CBL-001', requestDesign: false } };
    assert.deepEqual([...materialsOnList(agent, off)], [], 'an unticked agent line does not count');
    const added = addCatalogPicks([], [{ cableCode: 'CBL-001', itemDescription: 'x' }], materialsOnList(agent, off), off);
    assert.deepEqual(added.skipped, []);
    assert.deepEqual(added.lines.map((l) => l.candidates[0]?.materialNumber), ['CBL-001']);

    const first = addCatalogPicks([], [{ cableCode: 'CBL-005', itemDescription: 'Cable five' }]);
    const lineNo = first.lines[0].lineNo;
    const unticked = { [lineNo]: { ...first.choices[lineNo], quantity: '3', use: false } };
    assert.deepEqual([...materialsOnList(first.lines, unticked)], [], 'an unticked catalog line does not count');
    const again = addCatalogPicks(first.lines, [{ cableCode: 'CBL-005', itemDescription: 'Cable five' }], materialsOnList(first.lines, unticked), unticked);
    assert.equal(again.lines.length, 1, 'no second line for the same cable');
    assert.deepEqual(again.skipped, []);
    assert.deepEqual(again.choices[lineNo], { ...unticked[lineNo], use: true }, 'the line is ticked again with what Sales entered');
    // A catalog line in use still blocks the same cable.
    const inUse = addCatalogPicks(first.lines, [{ cableCode: 'CBL-005', itemDescription: 'x' }], materialsOnList(first.lines, first.choices), first.choices);
    assert.deepEqual(inUse.skipped, ['CBL-005']);
    assert.deepEqual(inUse.choices, {});
  });

  it('the stored note of a catalog line reads "From the cable catalog"; a file line keeps its file name', () => {
    assert.equal(intakeLineSourceNote(CATALOG_LINE_SOURCE), 'From the cable catalog');
    assert.equal(intakeLineSourceNote('boq.xlsx'), 'From boq.xlsx');
    assert.equal(intakeLineSourceNote(''), null);
    assert.equal(intakeLineSourceNote(null), null);
  });
});

describe('Cable catalog modal for a customer (jsdom)', { skip }, () => {
  it('a customer does not see Type (armour), and the Add bar adds to this inquiry', async () => {
    const dom = installDom(portalCustomer, server);
    try {
      const picked: string[] = [];
      const ui = await mount(
        <CableSearchSelectModal isOpen onClose={() => undefined} onSelectItem={() => undefined} onSelectMany={(items) => void picked.push(...items.map((i) => i.cableCode ?? ''))} />,
        '/customer/inquiries'
      );
      await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="cable-select-CBL-001"]')), 'the cables');
      assert.equal(ui.all('label').some((l) => /Type \(armour\)/.test(l.textContent || '')), false, 'no Type (armour) filter for a customer');
      assert.ok(ui.all('label').some((l) => /^Standard/.test(l.textContent || '')), 'the customer keeps their filters');
      await ui.click(ui.byTestId('cable-select-CBL-001'));
      assert.equal(ui.byTestId('cable-select-add').textContent, 'Add 1 to this inquiry');
      await ui.click(ui.byTestId('cable-select-add'));
      await ui.waitFor(() => picked.length === 1, 'the cable added');
      assert.deepEqual(picked, ['CBL-001']);
      await ui.unmount();
    } finally {
      dom.restore();
    }
  });
});

describe('New Quotation: Add from catalog (jsdom)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('opens the catalog before saving, filters by type, adds the ticked cables as lines, and Save draft commits them', async () => {
    const dom = installDom(sales, server);
    restore = dom.restore;
    const created: string[] = [];
    const ui = await mount(<RfqIntakeWorkspace onCancel={() => undefined} onCreated={(inq) => created.push(inq.id)} />, '/internal/new-quotation');

    await ui.click(ui.byTestId('intake-add-from-catalog'));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="cable-search-select-modal"]')), 'the catalog');
    assert.match(ui.host.querySelector('[role="dialog"]')?.getAttribute('aria-label') || '', /Add cables from the catalog/);
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="cable-select-CBL-002"]')), 'the cables');
    // Type (armour): only the armoured cable is left, and the filter goes to the server.
    const typeSelect = ui.all('label').find((l) => /^Type \(armour\)/.test(l.textContent || ''))?.querySelector('select') as HTMLSelectElement;
    assert.ok(typeSelect, 'the Type (armour) filter');
    assert.deepEqual(Array.from(typeSelect.options).map((o) => o.value), ['', 'SWA', 'Unarmoured']);
    await ui.change(typeSelect, 'SWA');
    await ui.waitFor(() => !ui.host.querySelector('[data-testid="cable-select-CBL-002"]'), 'the filtered list');
    assert.ok(dom.calls.some((c) => pathOf(c.url) === '/api/v2/cables/products' && /armour=SWA/.test(c.url)));
    await ui.change(typeSelect, '');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="cable-select-CBL-002"]')), 'the full list');
    await ui.click(ui.byTestId('cable-select-CBL-001'));
    await ui.click(ui.byTestId('cable-select-CBL-002'));
    assert.equal(ui.byTestId('cable-select-add').textContent, 'Add 2 to this quotation');
    await ui.click(ui.byTestId('cable-select-add'));
    await ui.waitFor(() => !ui.host.querySelector('[data-testid="cable-search-select-modal"]'), 'the catalog to close');
    assert.match(ui.text(), /4x95 CU\/XLPE\/SWA\/PVC 0\.6\/1kV/);
    assert.match(ui.text(), /Picked from the catalog/);
    assert.match(ui.text(), /2 lines chosen/);
    assert.equal(ui.host.querySelector('[data-testid="intake-lines-empty"]'), null);

    // The same cable again is not added twice.
    await ui.click(ui.byTestId('intake-add-from-catalog'));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="cable-select-CBL-001"]')), 'the catalog again');
    const addOne = Array.from(ui.byTestId('cable-search-select-modal').querySelectorAll<HTMLElement>('tbody tr')).find((r) => /CBL-001/.test(r.textContent || ''))!;
    await ui.click(ui.button('Add', addOne));
    await ui.waitFor(() => /Already on the list: CBL-001\./.test(ui.text()), 'the notice');
    assert.match(ui.text(), /2 lines chosen/);

    // Customer, needed-by date and the quantities: then Save draft commits the catalog lines.
    const search = ui.host.querySelector<HTMLInputElement>('input[aria-label="Search customer"]')!;
    await act(async () => search.focus());
    await typeInto(search, 'Delta');
    await ui.waitFor(() => ui.all('[role="option"]').length === 1, 'the customer');
    await act(async () => {
      ui.all('[role="option"]')[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      ui.all('[role="option"]')[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await ui.waitFor(() => /Delta Power Contracting/.test(ui.byTestId('intake-details').textContent || '') && !ui.host.querySelector('[role="option"]'), 'the customer picked');
    await typeInto(ui.host.querySelector<HTMLInputElement>('input[type="date"]')!, '2027-03-01');
    const saveDraft = ui.byTestId('intake-save-draft') as HTMLButtonElement;
    assert.equal(saveDraft.disabled, true, 'quantities still to confirm');
    await typeInto(ui.host.querySelector<HTMLInputElement>('input[aria-label="Quantity line 1001"]')!, '2');
    await typeInto(ui.host.querySelector<HTMLInputElement>('input[aria-label="Quantity line 1002"]')!, '500');
    await ui.change(ui.host.querySelector<HTMLSelectElement>('select[aria-label="Unit line 1002"]')!, 'M');
    await ui.waitFor(() => !saveDraft.disabled, 'Save draft ready');
    await ui.click(saveDraft);
    await ui.waitFor(() => created.length === 1, 'the quotation created');
    const commit = dom.calls.find((c) => pathOf(c.url) === '/api/rfq-intake/inquiries/new1/commit');
    const lines = (commit?.body as { lines: Array<Record<string, unknown>> }).lines.map((l) => ({ lineNo: l.lineNo, quantity: l.quantity, uom: l.uom, materialNumber: l.materialNumber }));
    assert.deepEqual(lines, [
      { lineNo: 1001, quantity: 2, uom: 'KM', materialNumber: 'CBL-001' },
      { lineNo: 1002, quantity: 500, uom: 'M', materialNumber: 'CBL-002' },
    ]);
    await ui.unmount();
  });

  it('a catalog cable Sales unticks and adds again from the catalog comes back once, ticked, not twice', async () => {
    const dom = installDom(sales, server);
    restore = dom.restore;
    const ui = await mount(<RfqIntakeWorkspace onCancel={() => undefined} onCreated={() => undefined} />, '/internal/new-quotation');
    const addFromCatalog = async (code: string) => {
      await ui.click(ui.byTestId('intake-add-from-catalog'));
      await ui.waitFor(() => Boolean(ui.host.querySelector(`[data-testid="cable-select-${code}"]`)), 'the catalog');
      const row = Array.from(ui.byTestId('cable-search-select-modal').querySelectorAll<HTMLElement>('tbody tr')).find((r) => r.textContent?.includes(code))!;
      await ui.click(ui.button('Add', row));
      await ui.waitFor(() => !ui.host.querySelector('[data-testid="cable-search-select-modal"]'), 'the catalog to close');
    };
    const useBoxes = () => ui.all('input[type="checkbox"]').filter((el) => /^Use line /.test(el.getAttribute('aria-label') || '')) as HTMLInputElement[];

    await addFromCatalog('CBL-001');
    assert.deepEqual(useBoxes().map((b) => [b.getAttribute('aria-label'), b.checked]), [['Use line 1001', true]]);
    assert.match(ui.text(), /1 line chosen/);
    await typeInto(ui.host.querySelector<HTMLInputElement>('input[aria-label="Quantity line 1001"]')!, '3');

    await ui.click(useBoxes()[0]);
    await ui.waitFor(() => /0 lines chosen/.test(ui.text()), 'the line unticked');
    assert.equal(useBoxes()[0].checked, false);

    await addFromCatalog('CBL-001');
    assert.deepEqual(useBoxes().map((b) => [b.getAttribute('aria-label'), b.checked]), [['Use line 1001', true]], 'one line, ticked again');
    assert.match(ui.text(), /1 line chosen/);
    assert.doesNotMatch(ui.text(), /Already on the list/, 'not reported as already on the list');
    assert.equal(ui.host.querySelector<HTMLInputElement>('input[aria-label="Quantity line 1001"]')!.value, '3', 'the quantity Sales entered is kept');
    assert.equal(ui.host.querySelector('[data-testid="intake-ready-warning"]'), null, 'no duplicate-cable warning');
    await ui.unmount();
  });
});
