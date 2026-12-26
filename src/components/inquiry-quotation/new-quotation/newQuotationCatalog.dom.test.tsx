/**
 * New Quotation, pressed in a real DOM (jsdom) with a mocked server (owner decision, 26 Dec): Sales gives the customer's data and the
 * request; no cable, quantity or length is asked for or sent. Also the cable catalog as a customer sees it, and the note of old catalog lines.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../dashboard/domTestHarness';
import type { IntakeCustomerOption } from '../../../services/rfqIntakeApiService';
import { RfqIntakeWorkspace } from '../RfqIntakeWorkspace';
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
  if (p === '/api/inquiries/new1/attachments' && call.method === 'POST') return { status: 201, body: { attachment: { id: 'a1' } } };
  if (p.startsWith('/api/quotation-flow/')) return { body: { flow: {} } };
  return undefined;
}

/** The browser's file reader, for the files the screen makes itself (jsdom's does not read Node's File). */
class TestFileReader {
  result = '';
  onload: (() => void) | null = null;
  readAsDataURL(file: File) {
    void file.arrayBuffer().then((b) => {
      this.result = `data:text/plain;base64,${Buffer.from(b).toString('base64')}`;
      this.onload?.();
    });
  }
}

async function typeInto(el: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('A line picked from the catalog keeps its note', () => {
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

describe('New Quotation: customer data and the request only (jsdom)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('asks for no cable, quantity or length; pasted text is saved as a file and the quotation is sent without a line', async () => {
    const dom = installDom(sales, server);
    const g = globalThis as unknown as Record<string, unknown>;
    g.FileReader = TestFileReader;
    restore = () => {
      delete g.FileReader;
      dom.restore();
    };
    const created: Array<{ id: string; sent: boolean; notice?: string }> = [];
    const ui = await mount(<RfqIntakeWorkspace onCancel={() => undefined} onCreated={(inq, r) => created.push({ id: inq.id, sent: r.sent, ...(r.notice ? { notice: r.notice } : {}) })} />, '/internal/new-quotation');
    assert.doesNotMatch(ui.text(), /Add the cable lines|Add from catalog|Read with agent|Quantity|lines? chosen/);
    assert.equal(ui.host.querySelector('[data-testid="intake-add-from-catalog"], [data-testid="intake-optional-lines"], input[type="number"], table'), null);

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
    assert.equal(saveDraft.disabled, true);
    assert.match(saveDraft.title, /The customer's request attached/, 'the screen says what is missing');

    const pasted = ui.byTestId('intake-lines').querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(pasted), 'value')!.set!.call(pasted, 'We need cables for the pump station');
      pasted.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await ui.waitFor(() => !saveDraft.disabled, 'ready with the pasted text alone');
    const region = ui.all('select').find((el) => Array.from((el as HTMLSelectElement).options).some((o) => o.value === 'LOCAL')) as HTMLSelectElement;
    await ui.change(region, 'LOCAL');
    await ui.click(ui.byTestId('intake-send-technical-office'));
    await ui.waitFor(() => created.length === 1, 'the quotation created');
    assert.deepEqual(created, [{ id: 'new1', sent: true }]);
    const posts = dom.calls.filter((c) => c.method === 'POST').map((c) => [pathOf(c.url), c.body as Record<string, unknown>] as const);
    assert.equal(posts.some(([url]) => /rfq-intake|\/lines/.test(url)), false, 'no line is written');
    const upload = posts.find(([url]) => /\/api\/inquiries\/new1\/attachments$/.test(url));
    assert.equal(upload?.[1].fileName, 'Pasted request.txt');
    assert.equal(Buffer.from(String(upload?.[1].contentBase64), 'base64').toString(), 'We need cables for the pump station');
    await ui.unmount();
  });
});
