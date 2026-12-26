/**
 * New Quotation pressed in a real DOM (jsdom) with a mocked server: Sales gives the customer, the date and the request
 * as a file or pasted text, and never a cable or a quantity (owner decision, 26 December 2026; this file tested "Add
 * from catalog" on the page before). Also the shared cable catalog window itself, which the VIP inquiry uses.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../dashboard/domTestHarness';
import type { IntakeCustomerOption } from '../../../services/rfqIntakeApiService';
import { RfqIntakeWorkspace } from '../RfqIntakeWorkspace';
import { PASTED_REQUEST_FILE } from './newQuotationModel';
import { CableSearchSelectModal } from '../../common/CableSearchSelectModal';
import { CATALOG_LINE_SOURCE, intakeLineSourceNote } from '../../../domain/rfqIntakeAgent';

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
  if (p === '/api/inquiries/new1/attachments' && call.method === 'POST') return { status: 201, body: { attachment: { id: 'a1' }, attachments: [] } };
  if (/^\/api\/quotation-flow\/.*new1/.test(p)) return { body: {} };
  return undefined;
}

async function typeInto(el: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Lines saved before Sales stopped adding cables', () => {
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

describe('Cable catalog modal for staff (jsdom)', { skip }, () => {
  it('filters by type on the server and adds the ticked cables', async () => {
    const dom = installDom(sales, server);
    try {
      const picked: string[] = [];
      const ui = await mount(
        <CableSearchSelectModal isOpen onClose={() => undefined} targetNoun="quotation" onSelectItem={() => undefined} onSelectMany={(items) => void picked.push(...items.map((i) => i.cableCode ?? ''))} />,
        '/internal/quotations'
      );
      await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="cable-select-CBL-002"]')), 'the cables');
      const typeSelect = ui.all('label').find((l) => /^Type \(armour\)/.test(l.textContent || ''))?.querySelector('select') as HTMLSelectElement;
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
      await ui.waitFor(() => picked.length === 2, 'the cables added');
      assert.deepEqual(picked, ['CBL-001', 'CBL-002']);
      await ui.unmount();
    } finally {
      dom.restore();
    }
  });
});

describe('New Quotation: the request is files or text, never cables (jsdom)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const open = async () => {
    const dom = installDom(sales, server);
    // The upload reads each file with the page's own FileReader and File.
    const g = globalThis as Record<string, any>;
    const saved = { FileReader: g.FileReader, File: g.File };
    Object.assign(g, { FileReader: g.window.FileReader, File: g.window.File });
    restore = () => {
      Object.assign(g, saved);
      dom.restore();
    };
    const created: Array<{ id: string; notice?: string }> = [];
    const ui = await mount(<RfqIntakeWorkspace onCancel={() => undefined} onCreated={(inq, r) => created.push({ id: inq.id, notice: r.notice })} />, '/internal/new-inquiry');
    const save = ui.byTestId('intake-save-draft') as HTMLButtonElement;
    const search = ui.host.querySelector<HTMLInputElement>('input[aria-label="Search customer"]')!;
    await act(async () => search.focus());
    await typeInto(search, 'Delta');
    await ui.waitFor(() => ui.all('[role="option"]').length === 1, 'the customer');
    await ui.click(ui.all('[role="option"]')[0]);
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="intake-customer-chosen"]')), 'the customer picked');
    await typeInto(ui.host.querySelector<HTMLInputElement>('input[type="date"]')!, '2027-03-01');
    assert.equal(save.disabled, true, 'the request is still missing');
    return { dom, ui, created, save };
  };
  const uploads = (calls: FetchCall[]) => calls.filter((c) => /\/api\/inquiries\/new1\/attachments$/.test(c.url)).map((c) => (c.body as { fileName: string }).fileName);
  const intakeWrites = (calls: FetchCall[]) => calls.filter((c) => c.method !== 'GET' && /\/api\/rfq-intake\//.test(c.url));

  it('a file alone is enough: Save draft creates it, keeps the file and sends no lines', async () => {
    const { dom, ui, created, save } = await open();
    assert.equal(ui.host.querySelector('[data-testid="intake-add-from-catalog"], [data-testid="intake-optional-lines"], [data-testid="intake-accept-exact"]'), null);
    assert.doesNotMatch(ui.text(), /Read with agent|Ask the customer|How the agent matches|confirmed quantity/);
    const picker = ui.host.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(picker, 'files', { configurable: true, value: [new File(['x'], 'BOQ.xlsx')] });
    await act(async () => void picker.dispatchEvent(new Event('change', { bubbles: true })));
    await ui.waitFor(() => !save.disabled, 'Save draft ready');
    assert.match(ui.byTestId('intake-ready').textContent || '', /3 of 3/);
    await ui.click(save);
    await ui.waitFor(() => created.length === 1, 'the quotation created');
    assert.deepEqual(created, [{ id: 'new1', notice: undefined }]);
    assert.deepEqual(uploads(dom.calls), ['BOQ.xlsx']);
    assert.deepEqual(intakeWrites(dom.calls), [], 'no lines are sent and no file is read for Sales');
    const body = dom.calls.find((c) => pathOf(c.url) === '/api/inquiries' && c.method === 'POST')!.body as Record<string, unknown>;
    assert.equal('lines' in body, false);
    await ui.unmount();
  });

  it('pasted text alone is enough, and Send to Costing asks for its question in a window', async () => {
    const { dom, ui, created, save } = await open();
    const typeArea = async (el: HTMLTextAreaElement, value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    await typeArea(ui.byTestId('intake-lines').querySelector('textarea')!, '4x240 Cu XLPE - 2 km');
    await ui.waitFor(() => !save.disabled, 'Save draft ready');
    await ui.click(ui.byTestId('intake-send-costing'));
    const dialog = ui.host.querySelector<HTMLElement>('[role="dialog"]')!;
    assert.ok(dialog.querySelector('[data-testid="intake-costing-question"]'));
    const send = ui.button('Create and send to Costing', dialog) as HTMLButtonElement;
    assert.equal(send.disabled, true, 'blocked until the question is written');
    await typeArea(dialog.querySelector('textarea')!, 'Can we hold the copper price?');
    assert.equal(send.disabled, false);
    await ui.click(send);
    await ui.waitFor(() => created.length === 1, 'the quotation created');
    assert.deepEqual(uploads(dom.calls), [PASTED_REQUEST_FILE]);
    assert.deepEqual(intakeWrites(dom.calls), []);
    await ui.unmount();
  });
});
