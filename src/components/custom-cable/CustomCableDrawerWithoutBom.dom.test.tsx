/** Owner decision, 24 Dec 2026, in a real DOM (jsdom): the request drawer of a reader who does not receive the bill of materials (Sales). */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type TestUser } from '../dashboard/domTestHarness';
import { CustomCableRequestDrawer } from './CustomCableRequestDrawer';

const sales: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const line = { rawMaterialCode: 'RM-ZZ1', rawMaterialName: 'Copper tape', quantity: 12, unit: 'kg', processStage: 'CONDUCTOR' };
const detail = (over: object) => ({
  request: { id: 'r1', requestNumber: 'TCR-1', state: 'SALES_READY', processCode: 'STANDARD_WORKFLOW', configuration: {}, customerName: 'Nile Power', inquiryNumber: 'INQ-1', createdAt: '2026-12-20T08:00:00.000Z' },
  cable: { materialNumber: 'CBL-1', outerDiameterMm: 20, weightKgKm: 900, approvalStatus: 'APPROVED', attributes: {}, description: 'NYY 4x70', itemCode: 'I1', specificationCode: '', parameters: {} },
  bom: [line], bomVersion: { versionNo: 1, basis: 'ONLY' }, comments: [], engineer: { userId: null, name: null }, engineerHistory: [],
  timestamps: { openedAt: '2026-12-20T08:00:00.000Z', assignedAt: null, submittedForApprovalAt: null, approvedAt: null }, sla: { totalMs: null, withEngineerMs: null, waitingForLeadMs: null }, costingInputs: null, ...over,
});

describe('the custom cable request drawer', { skip }, () => {
  let dom: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    dom?.restore();
    ui = dom = null;
  });
  const show = async (over: object) => {
    dom = installDom(sales, (call) => (/\/detail$/.test(call.url) ? { body: { detail: detail(over) } } : undefined));
    ui = await mount(<CustomCableRequestDrawer requestId="r1" token="t" stage="sales" statusLabel={(s) => s} canApprove={false} onTransition={async () => undefined} onClose={() => undefined} />, '/internal/sales');
    return ui;
  };

  it('without the BOM: no Bill of materials section and no "No BOM lines yet"; the cable, its values and its export stay', async () => {
    const screen = await show({ bom: [], bomVersion: null, bomHidden: true });
    const text = screen.host.ownerDocument.body.textContent ?? '';
    assert.match(text, /Cable specifications/);
    assert.match(text, /CBL-1/);
    assert.match(text, /Export cable to Excel/);
    assert.doesNotMatch(text, /Bill of materials|No BOM lines yet|RM-ZZ1/);
  });

  it('with the BOM (Technical Office, Costing): the section is as before, with one export button', async () => {
    const screen = await show({});
    const text = screen.host.ownerDocument.body.textContent ?? '';
    assert.match(text, /Bill of materials/);
    assert.match(text, /RM-ZZ1/);
    assert.equal(text.split('Export cable to Excel').length - 1, 1);
  });
});
