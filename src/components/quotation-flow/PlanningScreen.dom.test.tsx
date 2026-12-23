/**
 * R13-4 on the Planning screen: the widened list (status, owning department, engineer, Sales Order), its filters, the
 * Open order button, the Comment box, and no step buttons and no Request return for Planning.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { DepartmentQuotationBox } from './DepartmentQuotationBox';

const planning: TestUser = { id: 'p1', fullName: 'Pia Planning', roles: ['PLANNING_USER'], permissions: {} };
const counters = { totalWorkingDays: 1, technicalOfficeWorkingDays: 1, technicalOfficeDueDays: 3, technicalOfficeTone: 'ON_TIME', departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 }, holdWorkingDays: 0 };
const ROW = {
  inquiryId: 'inq-7', inquiryNumber: 'QUO26-00007', versionNo: 1, isUpdate: false, customerName: 'Nile Contracting', projectName: null, customerReference: null, lineCount: 2,
  marketRegion: 'LOCAL', marketRegionLabel: 'Local', priority: 'NORMAL', stage: 'COSTING', stageLabel: 'Costing', toStatus: 'RELEASED', toStatusLabel: 'Released', whereNow: 'Costing',
  owner: { department: 'COSTING', label: 'Costing' }, holderUserId: null, holderName: null, engineerName: 'Omar Engineer', salesUserName: 'Sara',
  stageEnteredAt: '2026-12-15T08:00:00.000Z', lastComment: null, lastAction: 'release', lastActionAt: '2026-12-15T08:00:00.000Z', releasedAt: '2026-12-15T08:00:00.000Z',
  salesOrder: { id: 'so-1', salesOrderNumber: 'SO-26-001', status: 'DRAFT', revisionNo: 0 }, counters,
};
const DETAIL = { ...ROW, availableActions: [], readOnlyBanner: 'Read only — Planning follows this quotation', events: [], versions: [], created: null };

let calls: FetchCall[] = [];
let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});
const boot = async (row: Record<string, unknown> = ROW) => {
  const dom = installDom(planning, (call: FetchCall) => {
    const p = call.url.split('?')[0];
    if (p === '/api/quotation-flow/departments/planning/quotations') return { body: { page: 1, pageSize: 20, total: 1, rows: [row] } };
    if (p === '/api/quotation-flow/quotations/inq-7') return { body: DETAIL };
    if (p === '/api/quotation-flow/quotations/inq-7/chat') return { body: { messages: [], available: true, reason: null, ownerDepartment: 'COSTING', canRequestReturn: false, canResolve: false } };
    return undefined;
  });
  restore = dom.restore;
  calls = dom.calls;
};

describe('R13-4 Planning screen', { skip }, () => {
  it('lists status, owning department, engineer and the Sales Order; the filters reach the server', async () => {
    await boot();
    const page = await mount(<DepartmentQuotationBox department="planning" selectedId={null} onSelect={() => undefined} />, '/internal/planning');
    await page.waitFor(() => page.text().includes('QUO26-00007'), 'the row');
    const heads = page.all('th').map((h) => h.textContent?.trim() ?? '');
    for (const h of ['Status', 'Owning department', 'Sales Order']) assert.ok(heads.some((x) => x.startsWith(h)), `${h} column: ${heads.join(' | ')}`);
    assert.match(page.byTestId('planning-sales-order').textContent || '', /SO-26-001/);
    await page.change(page.byTestId('planning-filter-owner') as HTMLSelectElement, 'COSTING');
    await page.change(page.byTestId('planning-filter-order') as HTMLSelectElement, 'yes');
    const last = [...calls].reverse().find((c) => c.url.startsWith('/api/quotation-flow/departments/planning/quotations'))!;
    const q = new URL(last.url, 'http://localhost').searchParams;
    assert.equal(q.get('owningDepartment'), 'COSTING');
    assert.equal(q.get('hasSalesOrder'), 'true');
    await page.unmount();
  });

  it('R13-16: the order shows its revision and "Amendment waiting"; it is read only, with no price and no button', async () => {
    await boot({ ...ROW, salesOrder: { ...ROW.salesOrder, revisionNo: 1, amendmentPending: true, totalValue: 987654, currency: 'USD' } });
    const page = await mount(<DepartmentQuotationBox department="planning" selectedId={null} onSelect={() => undefined} />, '/internal/planning');
    await page.waitFor(() => page.text().includes('QUO26-00007'), 'the row');
    const cell = page.byTestId('planning-sales-order');
    assert.match(cell.textContent ?? '', /SO-26-001\s*Rev\.1/);
    assert.match(page.byTestId('order-amendment-waiting-SO-26-001').textContent ?? '', /Amendment waiting/);
    assert.equal(cell.querySelectorAll('button, a, input').length, 0);
    assert.ok(!/987|654|USD|price/i.test(page.byTestId('dept-table-planning').textContent ?? ''), 'no price, even if one were sent');
    await page.unmount();
  });

  it('R13-16: no amendment waiting says nothing of one; a quotation without an order shows no revision', async () => {
    await boot();
    let page = await mount(<DepartmentQuotationBox department="planning" selectedId={null} onSelect={() => undefined} />, '/internal/planning');
    await page.waitFor(() => page.text().includes('QUO26-00007'), 'the row');
    assert.match(page.byTestId('planning-sales-order').textContent ?? '', /Rev\.0/);
    assert.ok(!page.text().includes('Amendment waiting'));
    await page.unmount();
    restore?.();
    await boot({ ...ROW, salesOrder: null });
    page = await mount(<DepartmentQuotationBox department="planning" selectedId={null} onSelect={() => undefined} />, '/internal/planning');
    await page.waitFor(() => page.text().includes('No order yet'), 'the row');
    assert.ok(!/Rev\.\d|Amendment waiting/.test(page.text()));
    await page.unmount();
  });

  it('an opened quotation has Open order and a Comment box, and no step button and no Request return', async () => {
    await boot();
    const page = await mount(<DepartmentQuotationBox department="planning" selectedId="inq-7" onSelect={() => undefined} />, '/internal/planning?inquiry=inq-7');
    await page.waitFor(() => page.all('[data-testid="techquote-chat"]').length === 1, 'the comments panel');
    const order = page.byTestId('planning-open-order') as HTMLAnchorElement;
    assert.equal(order.getAttribute('href'), '/internal/order-release?order=so-1');
    assert.ok(page.byTestId('chat-to-department'));
    assert.equal(page.all('[data-testid="chat-request-return"]').length, 0);
    const steps = page.all('aside button').map((b) => b.textContent?.trim() ?? '').filter((t) => /Release|Return|Reject|Assign|Take|Hold|Done/.test(t));
    assert.deepEqual(steps, []);
    await page.unmount();
  });
});
