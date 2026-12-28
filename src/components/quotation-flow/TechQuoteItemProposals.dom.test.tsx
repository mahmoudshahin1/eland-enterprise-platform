/**
 * R13-9, pressed in a real DOM (jsdom): the proposals for the item list Sales attached. Up to three cables per item with the three figures
 * apart; nothing chosen until Use this; the one "Accept all exact material-number matches" button; Rematch marks what changed; a reader
 * (not the engineer holding the quotation) sees the proposals but has no button. The server is a mocked fetch.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import type { CableCandidateView, ItemProposal } from '../../services/cableLibraryApiService';
import { TechQuoteItemProposals } from './TechQuoteItemProposals';

const engineer: TestUser = { id: 'e1', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE_ENGINEER'], permissions: { technicalOffice: true } };

const candidate = (materialNumber: string, over: Partial<CableCandidateView> = {}): CableCandidateView => ({
  source: 'CABLE_MASTER', id: materialNumber, materialNumber, description: `Cu/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2 ${materialNumber}`, reference: materialNumber, exactMaterialNumber: false,
  matchPercent: 87, parameterScore: 87, textSimilarity: 55, exact: false, coreMatch: true, matched: ['Conductor'], differences: [{ key: 'sheath', label: 'Sheath', requested: 'LSHF', candidate: 'PVC' }], unknown: ['Screen'],
  materialNumberConflict: false, ...over,
});

const item = (itemNo: number, over: Partial<ItemProposal> = {}): ItemProposal => ({
  id: `p${itemNo}`, attachmentId: 'a1', itemNo, sourceRef: `list.xlsx · row ${itemNo + 1}`, text: `4x240 Cu XLPE SWA LSHF 0.6/1kV item ${itemNo}`, materialNumber: null, quantity: 2, uom: 'KM', status: 'OPEN',
  boundLineId: null, changedAt: null, changeNote: null, candidates: [candidate('10009500'), candidate('10009501', { parameterScore: 60, matchPercent: 60, textSimilarity: 30 }), candidate('10009502', { parameterScore: 40, matchPercent: 40 })], ...over,
}) as ItemProposal;

describe('TechQuoteItemProposals in the browser', { skip }, () => {
  let dom: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    dom?.restore();
    ui = dom = null;
  });

  const open = async (proposals: ItemProposal[], over: { canEdit?: boolean; lists?: Array<{ id: string; fileName: string; items: number; addedBy?: string }>; onLines?: Record<string, unknown[]> } = {}) => {
    let state = proposals;
    const bound: unknown[] = [];
    dom = installDom(engineer, (call: FetchCall) => {
      if (call.method === 'GET' && call.url.endsWith('/proposals')) return { body: { proposals: state, itemLists: over.lists ?? [{ id: 'a1', fileName: 'list.xlsx', items: state.length }], onLines: over.onLines } };
      if (call.method === 'POST' && call.url.endsWith('/proposals/accept-exact')) {
        state = state.map((p) => (p.candidates[0]?.exactMaterialNumber && !p.candidates[0].materialNumberConflict ? { ...p, status: 'BOUND' } : p));
        return { body: { accepted: 1, skipped: [{ itemNo: 3, reason: 'The material number is named but the description states something else for the core.' }], proposals: state, itemLists: [{ id: 'a1', fileName: 'list.xlsx', items: state.length }], technical: { inquiryId: 'q1', lines: [] } } };
      }
      if (call.method === 'POST' && call.url.endsWith('/proposals/refresh')) {
        state = state.map((p) => (p.itemNo === 1 ? { ...p, changedAt: '2026-12-23T10:00:00Z', changeNote: 'The proposals changed after the library changed: the first was 10009500, now 10009777.' } : p));
        return { body: { changed: 1, proposals: state, itemLists: [{ id: 'a1', fileName: 'list.xlsx', items: state.length }] } };
      }
      if (call.method === 'POST' && /\/proposals\/p\d+\/use$/.test(call.url)) {
        const id = call.url.split('/').slice(-2)[0];
        state = state.map((p) => (p.id === id ? { ...p, status: 'BOUND' } : p));
        return { body: { proposals: state, itemLists: [{ id: 'a1', fileName: 'list.xlsx', items: state.length }], technical: { inquiryId: 'q1', lines: [] } } };
      }
      if (call.method === 'POST' && call.url.endsWith('/proposals/read')) return { body: { items: 0, warnings: ['scan.pdf: no cable text was found. A scanned PDF has no text to read; attach the list as Excel or enter the cables by hand.'], proposals: state, itemLists: over.lists ?? [] } };
      return undefined;
    });
    ui = await mount(<TechQuoteItemProposals token="tok" inquiryId="q1" canEdit={over.canEdit ?? true} onBound={(t, n) => bound.push([t, n])} />, '/internal/technical-office/quotations/q1');
    if (over.lists?.length !== 0) await ui.waitFor(() => ui!.all('[data-testid="item-proposal"]').length > 0 || /has not been read/.test(ui!.text()), 'the proposals');
    else await act(async () => new Promise((r) => setTimeout(r, 50)));
    return { bound, calls: () => dom!.calls };
  };

  it('shows up to three cables per item with the parameter score and the text similarity apart, and chooses nothing', async () => {
    const { calls } = await open([item(1), item(2)]);
    const cards = ui!.all('[data-testid="item-proposal"]')[0].querySelectorAll('[data-testid="proposed-cable"]');
    assert.equal(cards.length, 3);
    assert.match(cards[0].textContent ?? '', /Parameters 87%/);
    assert.match(cards[0].textContent ?? '', /Text 55%/);
    assert.match(cards[0].textContent ?? '', /Differs: Sheath LSHF vs PVC/);
    assert.match(cards[0].textContent ?? '', /Not stated by this cable: Screen/);
    assert.equal(ui!.all('[data-testid="proposed-exact"]').length, 0);
    assert.equal(calls().filter((c) => c.method === 'POST').length, 0, 'showing the proposals sent nothing and chose nothing');
    assert.ok(ui!.all('[data-testid="item-proposal"]').every((e) => e.getAttribute('data-status') === 'OPEN'));
    assert.equal(ui!.all('[data-testid="proposals-accept-exact"]').length, 0, 'no item names a material number: no exact button');
  });

  it('Use this sends only which cable (and the length the list lacks); the line comes from the server, and the item is then marked done', async () => {
    const { bound, calls } = await open([item(1), item(2, { quantity: null, uom: null })]);
    await ui!.click(ui!.button(/Use 10009500 for item 1/));
    const sent = calls().find((c) => c.method === 'POST' && c.url.endsWith('/proposals/p1/use'))!;
    assert.deepEqual(sent.body, { source: 'CABLE_MASTER', id: '10009500' });
    assert.equal(bound.length, 1);
    assert.match(ui!.text(), /A cable was chosen for this item and it is on the quotation\./);
    // Item 2 has no quantity in the list: Use this waits for a length.
    const useButton = ui!.button(/Use 10009501 for item 2/) as HTMLButtonElement;
    assert.equal(useButton.disabled, true, 'no length yet');
    const input = ui!.host.querySelector<HTMLInputElement>('input[aria-label="Length in metres for item 2"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '750');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await ui!.click(ui!.button(/Use 10009501 for item 2/));
    assert.deepEqual(calls().find((c) => c.url.endsWith('/proposals/p2/use'))!.body, { source: 'CABLE_MASTER', id: '10009501', lengthMeters: 750 });
  });

  it('"Accept all exact material-number matches" is there only for items that name a material number, says how many, and reports what it left', async () => {
    const exact = candidate('10009500', { exactMaterialNumber: true, matchPercent: 100, parameterScore: 100 });
    const conflict = candidate('10009500', { exactMaterialNumber: true, matchPercent: 100, materialNumberConflict: true, parameterScore: 70 });
    const { calls, bound } = await open([item(1, { materialNumber: '10009500', candidates: [exact] }), item(2), item(3, { materialNumber: '10009500', candidates: [conflict] })]);
    const button = ui!.byTestId('proposals-accept-exact');
    assert.match(button.textContent ?? '', /Accept all exact material-number matches \(1\)/, 'the conflict and the plain item are not counted');
    assert.match(ui!.all('[data-testid="item-proposal"]')[0].textContent ?? '', /Material number match 100%/);
    await ui!.click(button);
    assert.ok(calls().some((c) => c.url.endsWith('/proposals/accept-exact') && c.method === 'POST'));
    assert.equal(bound.length, 1);
    assert.deepEqual(ui!.all('[data-testid="item-proposal"]').map((e) => e.getAttribute('data-status')), ['BOUND', 'OPEN', 'OPEN'], 'only the exact one was taken');
    assert.match(ui!.byTestId('proposals-notice').textContent ?? '', /item 3 \(The material number is named but the description states something else/);
  });

  it('Rematch item lists marks the items whose proposals changed', async () => {
    await open([item(1), item(2)]);
    assert.equal(ui!.all('[data-testid="proposals-changed"]').length, 0);
    await ui!.click(ui!.byTestId('proposals-refresh'));
    assert.match(ui!.byTestId('proposals-changed').textContent ?? '', /1 item has new proposals/);
    assert.match(ui!.all('[data-testid="item-proposal"]')[0].textContent ?? '', /the first was 10009500, now 10009777/);
  });

  it('a list that was not read shows Read this list; a scanned PDF says so in plain words', async () => {
    await open([], { lists: [{ id: 'a2', fileName: 'scan.pdf', items: 0 }] });
    await ui!.click(ui!.byTestId('proposals-read-a2'));
    assert.match(ui!.byTestId('proposals-notice').textContent ?? '', /A scanned PDF has no text to read/);
  });

  it('someone who does not hold the quotation reads the proposals and has no Use this, no accept button and no rematch', async () => {
    await open([item(1, { materialNumber: '10009500', candidates: [candidate('10009500', { exactMaterialNumber: true })] })], { canEdit: false });
    assert.equal(ui!.all('[data-testid="proposed-cable"]').length, 1);
    assert.equal(ui!.all('button').length, 0, 'no button at all');
    assert.doesNotMatch(ui!.byTestId('techquote-item-proposals').textContent ?? '', /Use this/);
  });

  it('a cable of another size or core count says so, whatever its score', async () => {
    const other = candidate('10009501', { parameterScore: 82, differences: [{ key: 'sizeMm2', label: 'Size', requested: '50 mm²', candidate: '240 mm²' }] });
    await open([item(1, { candidates: [candidate('10009500'), other] })]);
    const marks = ui!.all('[data-testid="proposed-other-cable"]');
    assert.equal(marks.length, 1);
    assert.equal(marks[0].textContent, 'Different size');
  });

  it('says who put the list on the quotation', async () => {
    const list = (addedBy?: string) => ({ id: 'a1', fileName: 'list.xlsx', items: 1, ...(addedBy ? { addedBy } : {}) });
    for (const [lists, words] of [[[list('SALES')], /From the list Sales attached\./], [[list('TECHNICAL_OFFICE')], /From the list the Technical Office added\./], [[list('CUSTOMER'), { ...list('COSTING'), id: 'a2' }], /From the lists Sales attached and Costing added\./]] as const) {
      await open([item(1)], { lists: [...lists] });
      assert.match(ui!.byTestId('techquote-item-proposals').textContent ?? '', words);
      await ui!.unmount();
      dom!.restore();
      ui = dom = null;
    }
  });

  const line = (lineNumber: number, over: Record<string, unknown> = {}) => ({ lineId: `L${lineNumber}`, lineNumber, description: 'x', lengthMeters: 800, tolerancePercent: null, tdsFileName: null, hasDrums: true, stamp: `s${lineNumber}`, ...over });

  it('a proposed cable that is on a line already: the line is said, its new length is shown, and Use this updates it', async () => {
    const exact = candidate('10009500', { exactMaterialNumber: true, matchPercent: 100, parameterScore: 100 });
    const { bound, calls } = await open([item(1, { materialNumber: '10009500', candidates: [exact] })], { onLines: { '10009500': [line(2)] } });
    assert.equal(ui!.all('[data-testid="proposals-accept-exact"]').length, 0, 'the one button never takes a cable that is on a line');
    const choice = ui!.byTestId('item-on-line').textContent ?? '';
    assert.match(choice, /Already on line 2/);
    assert.match(choice, /Length of line 2: 800 m now, 2000 m after Use this/);
    assert.match(choice, /Cutting & Drums are taken off/);
    await ui!.click(ui!.button(/Use 10009500 for item 1/));
    assert.deepEqual(calls().find((c) => c.url.endsWith('/proposals/p1/use'))!.body, { source: 'CABLE_MASTER', id: '10009500', updateLine: { lineId: 'L2', stamp: 's2' } });
    assert.match(String((bound[0] as unknown[])[1]), /Line 2 took the length of item 1/);
  });

  it('on two lines: Use this waits until a line or a new line is chosen', async () => {
    const { calls } = await open([item(1, { candidates: [candidate('10009500')] })], { onLines: { '10009500': [line(2), line(3)] } });
    assert.equal((ui!.button(/Use 10009500 for item 1/) as HTMLButtonElement).disabled, true);
    await ui!.click(ui!.host.querySelector('[aria-label="Add as a new line for 10009500"]')!);
    await ui!.click(ui!.button(/Use 10009500 for item 1/));
    assert.deepEqual(calls().find((c) => c.url.endsWith('/proposals/p1/use'))!.body, { source: 'CABLE_MASTER', id: '10009500', addAsNew: true });
  });

  it('nothing is shown when Sales attached no item list', async () => {
    await open([], { lists: [] });
    assert.equal(ui!.all('[data-testid="techquote-item-proposals"]').length, 0);
  });
});
