/** Correcting a BOM at Add to master, and the marks every department reads. The server is a mocked fetch. */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../dashboard/domTestHarness';
import { CableImportBatch } from './CableImportBatch';
import { CableMarks } from '../../quotation-flow/CableMarks';

const user: TestUser = { id: 'm', fullName: 'Mona', roles: ['TECHNICAL_OFFICE_MANAGER'], permissions: {} };
let restore: (() => void) | null = null;
afterEach(() => { restore?.(); restore = null; });
const q = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
const typeInto = (name: string, value: string) => act(async () => {
  const el = document.querySelector<HTMLInputElement>(`[aria-label="${name}"]`)!;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
});

describe('Add to master with a corrected BOM', { skip }, () => {
  it('opens the uploaded BOM, sends what was corrected, and takes the correction back', async () => {
    const bom = [{ rawMaterialCode: 'CU', description: 'Copper', processStage: 'OTHER', consumption: 60, uom: 'kg', currentConsumption: null, currentUom: null, state: 'ADDED' }];
    const dom = installDom(user, () => ({ body: { rows: [{ rowId: 'r1', live: true, fields: [], bom, tds: [], blockers: [] }], fingerprint: 'f' } }));
    restore = dom.restore;
    const sent: unknown[][] = [];
    const batch = { id: 'b', fileName: '1 cable of QUO', status: 'PENDING_APPROVAL', createdAt: '2026-12-26T08:00:00Z', canDecide: true, quotation: { inquiryId: 'q', inquiryNumber: 'QUO', customerName: 'C' }, rows: [{ id: 'r1', status: 'PENDING_APPROVAL', sheetRow: 2, materialNumber: '19990001', designation: 'Cable', existingMaterial: false, bomLines: 1, tds: [] }] };
    const page = await mount(<CableImportBatch token="t" b={batch as never} busy={false} queueLoad={0} tdsActions={{} as never} uploads={{ running: false, items: [] } as never} onDecide={async (...a) => { sent.push(a.slice(1)); return true; }} />, '/internal/technical-office');
    await page.waitFor(() => Boolean(q('bom-edit-open-19990001')), 'the review');
    assert.match(q('cable-import-approve')!.textContent!, /Add to master/);
    assert.match(q('cable-import-reject')!.textContent!, /Return to engineer/);
    await page.click(q('bom-edit-open-19990001')!);
    await typeInto('Quantity 1 of 19990001', '70');
    await typeInto('New weight of 19990001', '95');
    assert.match(q('bom-edit-19990001')!.textContent!, /add up to 70 kg/);
    await page.click(q('cable-import-approve')!);
    assert.deepEqual(sent[0], ['APPROVE', '', [], 'f', [{ rowId: 'r1', weightKgKm: '95', lines: [{ code: 'CU', description: 'Copper', quantity: '70', uom: 'kg', stage: 'OTHER' }] }]]);
    await page.click(q('bom-edit-open-19990001')!);
    await page.click(q('bom-edit-cancel-19990001')!);
    await page.click(q('cable-import-approve')!);
    assert.deepEqual(sent[1][4], []);
  });
});

describe('the marks of a quotation', { skip }, () => {
  it('names the cables by state; only Costing prices again; nothing is drawn without marks', async () => {
    let marks = [{ lineId: '1', lineNumber: 1, materialNumber: 'A', state: 'NOT_IN_MASTER' }, { lineId: '2', lineNumber: 2, materialNumber: 'B', state: 'DESIGN_CHANGED' }];
    const dom = installDom(user, (call: FetchCall) => { if (call.url.includes('/corrected-design')) marks = []; return { body: { marks, lines: [2] } }; });
    restore = dom.restore;
    let again = 0;
    const page = await mount(<div><CableMarks token="t" inquiryId="q" /><div id="costing"><CableMarks token="t" inquiryId="q" onPriceAgain={() => { again += 1; }} /></div></div>, '/internal/costing');
    await page.waitFor(() => document.querySelectorAll('[data-testid=cable-marks]').length === 2, 'both');
    assert.match(q('cable-marks-NOT_IN_MASTER')!.textContent!, /Not in master yet.*A/);
    assert.match(q('cable-marks-DESIGN_CHANGED')!.textContent!, /design changed after pricing.*B/);
    assert.equal(document.querySelectorAll('[data-testid=cable-marks-price-again]').length, 1);
    await page.click(q('cable-marks-price-again')!);
    await page.waitFor(() => again === 1, 'the cost is worked out again');
    assert.equal(document.querySelector('#costing')!.textContent, '');
  });
});
