/**
 * The new-cable section of the Technical Office line panel, pressed in a real DOM (jsdom) with a mocked server:
 * the engineer saves a custom line's cable with its BOM, the line shows it waiting for the manager, only the
 * manager gets "Approve new cable", and an approved cable is shown as the line's Cable Master cable.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall } from '../cable-build/jsdomHarness';
import type { TechnicalLine, TechnicalLineNewCable } from '../../services/quotationFlowApiService';
import { TechQuoteLineCablePanel } from './TechQuoteLineCablePanel';
import { newCablesAwaitingApproval } from './TechQuoteHelpers';

const pendingCable: TechnicalLineNewCable = {
  materialNumber: 'NC-100',
  status: 'PENDING_APPROVAL',
  builtBy: 'Eng One',
  builtAt: '2026-12-17T08:00:00.000Z',
  approvedBy: null,
  approvedAt: null,
  cable: {
    description: 'Special Cu/PVC/PVC 3x50',
    itemCode: 'NC-100',
    outerDiameterMm: 28,
    weightKgKm: 2100,
    attributes: { conductor: 'Copper' },
    bomLines: [{ rawMaterialCode: 'RM-CU', consumption: 1.45, uom: 'kg', stage: 'CONDUCTOR' }],
    updatedAt: '2026-12-17T08:00:00.123Z',
  },
};

function line(newCable: TechnicalLineNewCable | null, isCustom = true): TechnicalLine {
  return {
    id: 'line-1',
    lineNumber: 1,
    isCustom,
    cableTolerancePercent: null,
    colorCoding: null,
    newCable,
    spec: { params: { cores: 3, sizeMm2: 50 }, origin: 'PARAMETERS' },
  } as unknown as TechnicalLine;
}

function route(call: FetchCall) {
  if (call.method === 'POST' && call.url.endsWith('/library/quotations/inq-1/lines/line-1/new-cable')) return { body: { inquiryId: 'inq-1', lines: [] } };
  if (call.method === 'POST' && call.url.endsWith('/library/quotations/inq-1/lines/line-1/new-cable/approve')) return { body: { inquiryId: 'inq-1', lines: [] } };
  return undefined;
}

describe('new cable on a Technical Office line', { skip }, () => {
  let dom: ReturnType<typeof installDom>;
  before(() => {
    dom = installDom(route);
  });
  after(() => dom?.restore());

  it('the engineer saves the custom cable; the edited form posts the cable and its BOM', async () => {
    const messages: string[] = [];
    const ui = await mount(
      <TechQuoteLineCablePanel token="tok" inquiryId="inq-1" line={line(pendingCable)} canEdit canRematch onChanged={(_n, m) => messages.push(m)} />
    );
    assert.match(ui.text(), /NC-100 saved by Eng One\. Waiting for the Technical Office manager's approval\./);
    assert.equal(ui.host.querySelector('[data-testid="techquote-new-cable-approve"]'), null, 'an engineer has no Approve');
    await ui.click(ui.byTestId('techquote-new-cable-open'));
    // Editing the cable already saved, not a matched catalog cable.
    assert.match(ui.text(), /Editing the saved new cable NC-100 \(1 BOM item\(s\)\)/);
    assert.doesNotMatch(ui.text(), /Pre-filled from matched cable/);
    const save = Array.from(ui.host.querySelectorAll('button')).find((b) => /Save cable & BOM/.test(b.textContent || ''));
    assert.ok(save, 'the cable form is open');
    await ui.click(save!);
    const call = dom.calls.find((c) => c.method === 'POST' && c.url.endsWith('/lines/line-1/new-cable'));
    const body = call?.body as { materialNumber: string; outerDiameterMm: number; bomLines: Array<{ rawMaterialCode: string }> };
    assert.equal(body.materialNumber, 'NC-100');
    assert.equal(body.outerDiameterMm, 28);
    assert.deepEqual(body.bomLines.map((l) => l.rawMaterialCode), ['RM-CU']);
    assert.match(messages[0], /waits for the Technical Office manager's approval/);
    await ui.unmount();
  });

  it('only the Technical Office manager approves; an approved cable reads as the line cable', async () => {
    const ui = await mount(
      <TechQuoteLineCablePanel token="tok" inquiryId="inq-1" line={line(pendingCable)} canEdit canRematch canApproveNewCable onChanged={() => undefined} />
    );
    await ui.click(ui.byTestId('techquote-new-cable-approve'));
    const approveCall = dom.calls.find((c) => c.method === 'POST' && c.url.endsWith('/lines/line-1/new-cable/approve'));
    // The approval names the cable as the manager saw it, so a cable saved again since is refused by the server.
    assert.deepEqual(approveCall?.body, { materialNumber: 'NC-100', builtAt: '2026-12-17T08:00:00.000Z', cableUpdatedAt: '2026-12-17T08:00:00.123Z' });
    await ui.unmount();

    const done = await mount(
      <TechQuoteLineCablePanel token="tok" inquiryId="inq-1" line={line({ ...pendingCable, status: 'APPROVED', approvedBy: 'Manager', cable: null }, false)} canEdit canRematch canApproveNewCable onChanged={() => undefined} />
    );
    assert.match(done.text(), /New cable NC-100 approved by Manager/);
    assert.equal(done.host.querySelector('[data-testid="techquote-new-cable-open"]'), null);
    assert.equal(done.host.querySelector('[data-testid="techquote-new-cable-approve"]'), null);
    await done.unmount();
  });

  it('a user who cannot edit sees no build button on a custom line', async () => {
    const ui = await mount(<TechQuoteLineCablePanel token="tok" inquiryId="inq-1" line={line(null)} canEdit={false} onChanged={() => undefined} />);
    assert.equal(ui.host.querySelector('[data-testid="techquote-new-cable"]'), null);
    await ui.unmount();
  });

  it('Release waits while a new cable is not approved', () => {
    assert.equal(newCablesAwaitingApproval([{ lineNumber: 1, newCable: null }]), null);
    assert.match(
      newCablesAwaitingApproval([{ lineNumber: 2, newCable: pendingCable }, { lineNumber: 3, newCable: { ...pendingCable, status: 'APPROVED' } }]) ?? '',
      /approve the new cable on line 2\. Release after the approval\./
    );
  });
});
