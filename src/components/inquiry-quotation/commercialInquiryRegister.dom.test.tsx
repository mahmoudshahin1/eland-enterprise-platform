/**
 * The staff register (Quotations & Inquiries): short facts stand under the one they belong to, long names wrap in their own
 * cell and the number never does, so nothing lies over the next column; hiding a column still works on every one of them.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { CommercialInquiryList } from './CommercialInquiryList';
import { registerColumns } from './registerColumns';

const sales: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const cols = (...ids: string[]) => ids.map((id) => ({ id }));
const shape = (ids: string[]) => registerColumns(cols(...ids)).map((c) => [c.col.id, ...c.under.map((u) => u.col.id)]);

describe('register columns (pure)', () => {
  it('a companion stands under its main column, and gets its own column when that one is hidden', () => {
    assert.deepEqual(shape(['inquiryNumber', 'versionNo', 'inquiryDate', 'customerName', 'projectName', 'status']), [['inquiryNumber', 'versionNo', 'inquiryDate'], ['customerName', 'projectName'], ['status']]);
    assert.deepEqual(shape(['projectName', 'versionNo', 'status']), [['projectName'], ['versionNo'], ['status']]);
    assert.deepEqual(shape(['customerName', 'status']), [['customerName'], ['status']], 'a hidden companion stays hidden');
  });
});

describe('staff register (jsdom)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('shows every fact of the record, keeps the number on one line and lets names wrap', async () => {
    const inquiry = {
      id: 'q1', inquiryNumber: 'QUO26-00432', versionNo: 1, isCurrent: true, status: 'SUBMITTED', inquiryDate: '2026-12-20T00:00:00.000Z', updatedAt: '2026-12-24T00:00:00.000Z',
      customerName: 'DeltaSubstationsAndTransmissionNetworksCompany', projectName: 'East substation 66 kV', salesAgent: 'Dina Lotfy', quotationOwner: 'Karim Adel', modifiedBy: 'Nora Hale', currency: 'USD', lines: [], quotations: [],
    };
    const dom = installDom(sales, (call: FetchCall) => (call.url.split('?')[0] === '/api/inquiries' ? { body: { inquiries: [inquiry], total: 1, page: 1, pageSize: 10 } } : undefined));
    restore = dom.restore;
    const opened: string[] = [];
    const ui = await mount(<CommercialInquiryList onOpen={(id) => opened.push(id)} onNew={() => undefined} />, '/internal/quotations');
    await ui.waitFor(() => /QUO26-00432/.test(ui.host.querySelector('tbody')?.textContent || ''), 'the row');
    const row = ui.host.querySelector('tbody tr')!;
    assert.equal(row.getAttribute('data-tone'), 'info');
    for (const fact of ['20 Dec 2026', 'East substation 66 kV', 'USD', 'Sales Agent Dina Lotfy', 'Karim Adel', '24 Dec 2026', 'Nora Hale']) assert.ok(row.textContent!.includes(fact), fact);
    const cells = Array.from(row.querySelectorAll('td'));
    assert.equal(cells.length, ui.all('thead th').length);
    assert.match(cells[0].className, /whitespace-nowrap/);
    assert.match(cells[1].className, /wrap-anywhere/);
    assert.match(cells[1].textContent!, /^DeltaSubstations.*East substation/);
    await ui.click(ui.button('QUO26-00432'));
    assert.deepEqual(opened, ['q1']);

    await ui.click(ui.button('Columns'));
    const project = ui.all('label').find((l) => l.textContent === 'Project')!.querySelector('input')!;
    await ui.click(project);
    assert.equal(ui.host.querySelector('tbody tr')!.textContent!.includes('East substation'), false, 'hidden as the user chose');
    await ui.unmount();
  });
});
