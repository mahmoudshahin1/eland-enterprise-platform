/** The C2 cables of a quotation, pressed in a real DOM (jsdom) with a mocked server: read, review, correct, choose, add, and the TDS after. */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { installDom, mount, skip, type FetchCall } from '../../cable-build/jsdomHarness';
import type { CableUploadReview, ReviewCable } from '../../../services/cableLibraryApiService';
import { QuotationCableUpload } from './QuotationCableUpload';

const cable = (materialNumber: string, over: Partial<ReviewCable> = {}): ReviewCable => ({
  materialNumber, fileName: `${materialNumber} BOM.xlsx`, description: 'Cu / XLPE / PVC 4x16', weightKgKm: 84, diameterMm: 24.5, sumKg: 84,
  lines: [{ code: 'CR01', description: 'Copper', quantity: 60, uom: 'kg', isNew: false }, { code: 'ZZ1', description: null, quantity: 24, uom: 'kg', isNew: true }],
  state: 'NEW', reasons: [], note: null, difference: null, waiting: false, tdsFileName: null, itemId: null, lengthMeters: null, ...over,
});

describe('C2 cables on a quotation', { skip }, () => {
  let dom: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  const saved: Record<string, unknown> = {};
  afterEach(async () => {
    await ui?.unmount();
    dom?.restore();
    for (const [k, v] of Object.entries(saved)) (v === undefined ? delete (globalThis as Record<string, unknown>)[k] : ((globalThis as Record<string, unknown>)[k] = v));
    ui = dom = null;
  });

  const open = async (review: Partial<CableUploadReview>, tds?: () => { status: number; body: unknown }, combined: (call: FetchCall) => { status?: number; body: unknown } = () => ({ body: { pageCount: 1, basis: 'ORDER', ranges: [] } })) => {
    const added: unknown[] = [];
    dom = installDom((call: FetchCall) => {
      if (/\/cables\/(read|find)$/.test(call.url)) return { body: { cables: [], items: [], unusedFiles: [], ...review } };
      if (call.url.endsWith('/cables/add')) {
        const sent = (call.body as { cables: Array<{ materialNumber: string; updateLine?: { lineId: string } }> }).cables;
        return { body: {
          added: sent.filter((c) => !c.updateLine).map((c, i) => ({ materialNumber: c.materialNumber, lineId: `line-${i}`, lineNumber: i + 1, waits: true })),
          updated: sent.filter((c) => c.updateLine).map((c) => ({ materialNumber: c.materialNumber, lineId: c.updateLine!.lineId, lineNumber: 4, changes: [], drumsToRedo: true, tdsRemoved: [], waits: false })),
          technical: { lines: [] },
        } };
      }
      if (/\/technical-offer\/combined(\/preview)?$/.test(call.url)) return combined(call);
      if (call.url.endsWith('/tds')) return tds?.() ?? { body: { technical: { lines: [] } } };
      return undefined;
    });
    const g = globalThis as Record<string, any>;
    for (const k of ['FileReader', 'File']) {
      saved[k] = g[k];
      g[k] = (g.window as Record<string, unknown>)[k];
    }
    ui = await mount(<QuotationCableUpload token="tok" inquiryId="inq-1" onAdded={(t) => added.push(t)} />);
    return added;
  };
  const choose = async (names: string[]) => {
    const input = ui!.host.querySelector<HTMLInputElement>('input[type="file"]')!;
    await act(async () => {
      Object.defineProperty(input, 'files', { value: names.map((n) => new File(['x'], n)), configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await ui!.waitFor(() => !/Reading the files/.test(ui!.text()), 'the files');
  };
  const type = (label: string, value: string) => act(async () => {
    const el = ui!.host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
    assert.ok(el, label);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  const need = (no: string) => ui!.byTestId(`cable-review-need-${no}`).textContent;
  const click = (label: string) => ui!.click(ui!.host.querySelector(`[aria-label="${label}"]`)!);
  const bodyOf = (end: string) => dom!.calls.filter((c) => c.url.endsWith(end)).map((c) => c.body as Record<string, any>);

  it('all the files go together; the ready cables are added, each with its TDS; the others stay and say what they need', async () => {
    const added = await open({ cables: [cable('10000001', { lengthMeters: 500, tdsFileName: '10000001.pdf' }), cable('10000002')], unusedFiles: [{ fileName: 'notes.pdf', reason: 'No number.' }] });
    await choose(['10000001 BOM.xlsx', '10000002 BOM.xlsx', '10000001.pdf', 'notes.pdf']);
    assert.deepEqual([bodyOf('/cables/read')[0].files.length, bodyOf('/cables/read')[0].tdsNames], [2, ['10000001.pdf', 'notes.pdf']]);
    assert.deepEqual([need('10000001'), need('10000002')], ['Ready', 'Enter the length']);
    assert.match(ui!.byTestId('quotation-cable-unused').textContent!, /notes\.pdf: No number/);
    assert.match(ui!.text(), /1 cable still needs something/);
    await ui!.click(ui!.byTestId('quotation-cable-add'));
    await ui!.waitFor(() => /added/.test(ui!.text()), 'the answer');
    assert.deepEqual(bodyOf('/cables/add')[0].cables.map((c: any) => [c.materialNumber, c.lengthMeters, c.useBom, c.lines.length]), [['10000001', 500, 'FILE', 2]]);
    assert.deepEqual(bodyOf('/cables/line-0/tds').map((b) => b.fileName), ['10000001.pdf']);
    assert.match(ui!.byTestId('quotation-cable-notice').textContent!, /1 cable added\. 1 not in the Cable Master yet: the quotation goes on/);
    assert.equal(ui!.all('[data-testid="cable-review-10000001"]').length, 0);
    assert.equal(ui!.all('[data-testid="cable-review-10000002"]').length, 1);
    assert.equal(added.length, 1);
  });

  it('a cable that differs from the master shows both and waits for the choice', async () => {
    await open({ cables: [cable('10000003', { state: 'IN_MASTER_DIFFERS', lengthMeters: 1000, difference: { added: [{ code: 'ZZ1', quantity: 24, uom: 'kg' }], removed: [], changed: [{ code: 'CR01', uom: 'kg', from: 59, to: 60 }], weight: null, diameter: null } })] });
    await choose(['a.xlsx']);
    assert.match(ui!.byTestId('cable-review-difference').textContent!, /CR01.*59 kg.*60 kg.*ZZ1.*—.*24 kg/);
    assert.equal(need('10000003'), 'Choose the BOM to use');
    assert.equal((ui!.byTestId('quotation-cable-add') as HTMLButtonElement).disabled, true);
    await click("Use the master's BOM for 10000003");
    assert.equal(need('10000003'), 'Ready');
    await click("Use the file's BOM for 10000003");
    await ui!.click(ui!.byTestId('quotation-cable-add'));
    await ui!.waitFor(() => /added/.test(ui!.text()), 'the answer');
    assert.equal(bodyOf('/cables/add')[0].cables[0].useBom, 'FILE');
  });

  it('an unsure cable is corrected and ticked before it can be added', async () => {
    await open({ cables: [cable('10000004', { state: 'CHECK', reasons: ['The kg materials add up to 84, the file says 200.'], weightKgKm: 200, lengthMeters: 100 })] });
    await choose(['a.xlsx']);
    assert.match(ui!.text(), /add up to 84, the file says 200/);
    assert.equal(need('10000004'), 'Check it');
    await type('Quantity 1 of 10000004', '176');
    assert.match(ui!.text(), /add up to 200 kg\/km/);
    await click('10000004 is checked');
    assert.equal(need('10000004'), 'Ready');
    await type('Material 2 of 10000004', '');
    assert.equal(need('10000004'), 'Complete the BOM lines');
    await click('Remove material 2 of 10000004');
    await ui!.click(ui!.byTestId('quotation-cable-add'));
    await ui!.waitFor(() => /added/.test(ui!.text()), 'the answer');
    assert.deepEqual(bodyOf('/cables/add')[0].cables[0].lines.map((l: any) => [l.code, l.quantity]), [['CR01', 176]]);
  });

  it('master cables by pasted numbers; the Sales item brings its length and is offered once', async () => {
    await open({ cables: [cable('10000005', { state: 'IN_MASTER' }), cable('10000006', { state: 'IN_MASTER' })], items: [{ id: 'i1', itemNo: 1, text: '4x16', lengthMeters: 700 }] });
    await act(async () => {
      const el = ui!.byTestId('quotation-cable-numbers') as HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, '10000005\n10000006');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await ui!.click(ui!.byTestId('quotation-cable-find'));
    await ui!.waitFor(() => /10000006/.test(ui!.text()), 'the cables');
    assert.equal(bodyOf('/cables/find')[0].numbers, '10000005\n10000006');
    await type('Sales item of 10000005', 'i1');
    assert.equal(need('10000005'), 'Ready');
    assert.equal(ui!.host.querySelectorAll('[aria-label="Sales item of 10000006"] option').length, 1, 'only None is left');
  });

  const onLine = (lineNumber: number, over: Record<string, unknown> = {}) => ({
    lineId: `on-${lineNumber}`, lineNumber, description: 'Cu / XLPE / PVC 4x16', lengthMeters: 800, tolerancePercent: 2, tdsFileName: 'old.pdf', hasDrums: true, stamp: `stamp-${lineNumber}`,
    design: { bom: [{ code: 'CR01', quantity: 55, uom: 'kg' }, { code: 'ZZ1', quantity: 24, uom: 'kg' }], weightKgKm: 79, diameterMm: 24.5 }, fromMaster: null, ...over,
  });
  const change = (no: string) => ui!.byTestId(`cable-on-line-changes-${no}`).textContent;

  it('a cable that is on a line: what the update changes is shown, the line is the choice already, and only the button sends it', async () => {
    await open({ cables: [cable('10000007', { onLines: [onLine(4)], updateLineId: 'on-4', ownOfLine: 'UPLOADED' })] });
    await choose(['a.xlsx']);
    assert.match(ui!.byTestId('cable-on-line-10000007').textContent!, /Already on line 4.*Update line 4.*Add as a new line/);
    assert.equal(ui!.host.querySelector<HTMLInputElement>('[aria-label="Update line 4 for 10000007"]')!.checked, true);
    assert.equal(need('10000007'), 'Ready', 'the length and tolerance of the line are taken');
    assert.match(change('10000007')!, /CR01.*55 kg.*60 kg.*Weight.*79 kg\/km.*84 kg\/km/);
    assert.doesNotMatch(change('10000007')!, /Length|Tolerance|Description/);
    assert.match(ui!.byTestId('cable-on-line-drums-10000007').textContent!, /Cutting & Drums of line 4 are taken off/);
    assert.match(ui!.text(), /The TDS old\.pdf is of the design before/);
    await type('Length of 10000007', '900');
    assert.match(change('10000007')!, /Length800 m900 m/);
    assert.match(ui!.byTestId('quotation-cable-add').textContent!, /^Update 1 line$/);
    assert.equal(bodyOf('/cables/add').length, 0);
    await ui!.click(ui!.byTestId('quotation-cable-add'));
    await ui!.waitFor(() => /1 line updated/.test(ui!.text()), 'the answer');
    const sent = bodyOf('/cables/add')[0].cables[0];
    assert.deepEqual([sent.updateLine, sent.addAsNew, sent.lengthMeters, sent.tolerancePercent], [{ lineId: 'on-4', stamp: 'stamp-4' }, undefined, 900, 2]);
    assert.match(ui!.byTestId('quotation-cable-notice').textContent!, /1 line updated\. Save the Cutting & Drums of line 4 again/);
  });

  it('two lines with the number: the engineer picks one, or a new line', async () => {
    await open({ cables: [cable('10000008', { onLines: [onLine(1), onLine(3, { lengthMeters: 500, hasDrums: false })], updateLineId: null, lengthMeters: 700 })] });
    await choose(['a.xlsx']);
    assert.match(ui!.byTestId('cable-on-line-10000008').textContent!, /Already on line 1 and line 3.*Update line 1 \(800 m\).*Update line 3 \(500 m\)/);
    assert.equal(need('10000008'), 'Choose the line to update, or a new line');
    await click('Update line 3 (500 m) for 10000008');
    assert.equal(need('10000008'), 'Ready');
    assert.equal(ui!.all('[data-testid="cable-on-line-drums-10000008"]').length, 0, 'that line has no drums to lose');
    await click('Add as a new line for 10000008');
    assert.equal(ui!.all('[data-testid="cable-on-line-changes-10000008"]').length, 0);
    await ui!.click(ui!.byTestId('quotation-cable-add'));
    await ui!.waitFor(() => /1 cable added/.test(ui!.text()), 'the answer');
    const sent = bodyOf('/cables/add')[0].cables[0];
    assert.deepEqual([sent.updateLine, sent.addAsNew, sent.lengthMeters], [undefined, true, 700]);
  });

  it('nothing differs, a cable built on its line, and a list the Technical Office added', async () => {
    await open({
      cables: [cable('10000009', { state: 'IN_MASTER', onLines: [onLine(2)], updateLineId: 'on-2' }), cable('10000010', { onLines: [onLine(5)], updateLineId: 'on-5', ownOfLine: 'BUILT' })],
      items: [{ id: 'i1', itemNo: 1, text: '4x16', lengthMeters: 700, fromSales: false }],
    });
    await choose(['a.xlsx']);
    assert.match(ui!.byTestId('cable-on-line-same-10000009').textContent!, /Nothing differs from line 2/);
    assert.equal(ui!.host.querySelector('[aria-label="Add as a new line for 10000010"]'), null, 'it stays on its line until it is in the master');
    assert.match(ui!.byTestId('quotation-cable-review').textContent!, /List item and TDS/);
    assert.doesNotMatch(ui!.byTestId('quotation-cable-review').textContent!, /Sales/);
  });

  it('the complete BOM file and one combined TDS go together: each added cable takes the pages that name it', async () => {
    const plan = { pageCount: 4, basis: 'TEXT', unplaced: [], continued: [], otherPages: [{ page: 4, number: '99999999' }], ranges: [{ lineId: 'line-1', lineNumber: 2, from: 1, to: 1 }, { lineId: 'line-0', lineNumber: 1, from: 2, to: 3 }, { lineId: 'older-line', lineNumber: 9, from: 4, to: 4 }] };
    await open({ cables: [cable('10000001', { lengthMeters: 500 }), cable('10000002', { lengthMeters: 500 })], unusedFiles: [{ fileName: 'all.pdf', reason: 'No number.' }] }, undefined, (call) => ({ body: call.url.endsWith('/preview') ? plan : { lines: [] } }));
    await choose(['all.xlsx', 'all.pdf']);
    assert.match(ui!.byTestId('quotation-cable-unused').textContent!, /each cable takes the pages with its number/);
    assert.doesNotMatch(ui!.byTestId('quotation-cable-unused').textContent!, /Not used/, 'a combined TDS is used when the cables are added');
    await ui!.click(ui!.byTestId('quotation-cable-add'));
    await ui!.waitFor(() => /TDS by page/.test(ui!.text()), 'the pages');
    const sent = bodyOf('/technical-offer/combined') as unknown as Array<{ lines: unknown }>;
    assert.deepEqual(sent.map((b) => b.lines), [[{ lineId: 'line-1', from: 1, to: 1 }, { lineId: 'line-0', from: 2, to: 3 }]], 'only the cables added now');
    assert.match(ui!.byTestId('quotation-cable-notice').textContent!, /page 4 is of 99999999, not on this quotation/);
  });

  it('a combined PDF without cable numbers is never spread by order', async () => {
    await open({ cables: [cable('10000001', { lengthMeters: 500 })], unusedFiles: [{ fileName: 'scan.pdf', reason: 'No number.' }] }, undefined, () => ({ body: { pageCount: 2, basis: 'ORDER', ranges: [{ lineId: 'line-0', lineNumber: 1, from: 1, to: 2 }] } }));
    await choose(['all.xlsx', 'scan.pdf']);
    await ui!.click(ui!.byTestId('quotation-cable-add'));
    await ui!.waitFor(() => /not every TDS/.test(ui!.text()), 'the failure');
    assert.equal(bodyOf('/technical-offer/combined').length, 0);
    assert.match(ui!.byTestId('quotation-cable-error').textContent!, /scan\.pdf: no page names a cable added now/);
  });

  it('a TDS that was not sent is named, and the cables stay added; PDFs alone are explained', async () => {
    await open({ cables: [cable('10000001', { lengthMeters: 500, tdsFileName: '10000001.pdf' })] }, () => ({ status: 422, body: { error: 'It is not a PDF file.', code: 'VALIDATION_FAILED' } }));
    await choose(['10000001.pdf']);
    assert.match(ui!.byTestId('quotation-cable-error').textContent!, /Choose the BOM Excel files too/);
    await choose(['a.xlsx', '10000001.pdf']);
    await ui!.click(ui!.byTestId('quotation-cable-add'));
    await ui!.waitFor(() => /not every TDS/.test(ui!.text()), 'the failure');
    assert.match(ui!.byTestId('quotation-cable-error').textContent!, /10000001\.pdf: It is not a PDF file/);
  });
});
