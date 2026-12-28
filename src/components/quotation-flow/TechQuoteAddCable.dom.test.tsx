/**
 * WP-G item 2 / 3 / 7 / 10, pressed in a real DOM (jsdom): Add cable from all cables, upload a file with
 * several cables, Rematch the typed specs, Use this, and Keep as new. The server is a mocked fetch.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { installDom, mount, skip, type FetchCall } from '../cable-build/jsdomHarness';
import { c2Candidate, candidate, emptyHistory, seenTwice } from '../cable-build/cableBuildTestData';
import { TechQuoteAddCable } from './TechQuoteAddCable';

const technical = { inquiryId: 'inq-1', lines: [] };
const fixture = readFileSync('src/server/cableLibrary/fixtures/customer-cable-list.xlsx');

function route(call: FetchCall) {
  const { method, url } = call;
  if (method === 'GET' && url.includes('/library/cables')) {
    return { body: { total: 1, page: 1, pageSize: 25, cables: [{ materialNumber: '10023456', itemCode: 'PW-4X240', description: 'CU/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2', params: { cores: 4, sizeMm2: 240 } }] } };
  }
  if (method === 'POST' && url.endsWith('/library/quotations/inq-1/lines/bulk')) {
    const n = (call.body as { cables: unknown[] }).cables.length;
    return { body: { added: n, failed: [], technical } };
  }
  if (method === 'POST' && url.endsWith('/library/rematch')) {
    return { body: { cables: [{ params: {}, description: '', candidates: [candidate(), c2Candidate], history: seenTwice }] } };
  }
  if (method === 'POST' && url.endsWith('/library/read')) {
    const entry = (index: number, size: number, cand: ReturnType<typeof candidate>[]) => ({
      index,
      source: 'excel',
      fileName: 'customer-cable-list.xlsx',
      description: `Cu/XLPE/PVC 0.6/1 kV 4x${size} mm2`,
      quantity: 1000,
      uom: 'M',
      lengthMeters: 1000 + index,
      tolerancePercent: 2,
      params: { conductor: 'CU', cores: 4, sizeMm2: size, voltage: '0.6/1' },
      candidates: cand,
      history: emptyHistory,
    });
    return { body: { entries: [entry(1, 240, [candidate()]), entry(2, 95, [c2Candidate]), entry(3, 16, [])], warnings: [] } };
  }
  return undefined;
}

describe('TechQuoteAddCable in the browser', { skip }, () => {
  let dom: ReturnType<typeof installDom>;
  before(() => {
    dom = installDom(route);
  });
  after(() => dom?.restore());

  const render = async () => {
    const added: unknown[] = [];
    const ui = await mount(<TechQuoteAddCable token="tok" inquiryId="inq-1" adverseConnected={false} onAdded={(t) => added.push(t)} onClose={() => undefined} />);
    return { ui, added };
  };
  const lastBulk = () => [...dom.calls].reverse().find((c) => c.url.endsWith('/lines/bulk'))!.body as { cables: Array<Record<string, any>>; files: Array<{ fileName: string; contentBase64: string }> };

  it('Add cable: choose a Cable Master cable from all cables and add it with the length and tolerance', async () => {
    const { ui, added } = await render();
    await ui.waitFor(() => ui.all('[data-testid="cable-master-row"]').length === 1, 'the cable list');
    await ui.click(ui.button('Choose'));
    await ui.type(ui.host.querySelector('[aria-label="Required length"]') as HTMLElement, '750');
    await ui.type(ui.host.querySelector('[aria-label="Length tolerance"]') as HTMLElement, '3');
    await ui.click(ui.byTestId('techquote-add-cable-confirm'));
    const sent = lastBulk().cables[0];
    assert.equal(sent.lengthMeters, 750);
    assert.equal(sent.tolerancePercent, 3);
    assert.deepEqual(sent.use, { source: 'CABLE_MASTER', id: '10023456', materialNumber: '10023456' });
    assert.equal(added.length, 1, 'the page gets the new technical view');
    assert.match(ui.text(), /1 cable added\./);
    await ui.unmount();
  });

  it('several cables stay chosen together, each with its own length or the one at the top, and Add sends them all', async () => {
    const { ui } = await render();
    await ui.waitFor(() => ui.all('[data-testid="cable-master-row"]').length === 1, 'the cable list');
    assert.equal((ui.byTestId('techquote-add-cable-confirm') as HTMLButtonElement).disabled, true, 'the button is there before anything is chosen');
    await ui.click(ui.button('Choose'));
    assert.equal(ui.all('[data-testid="techquote-chosen-cable"]').length, 1);
    await ui.type(ui.host.querySelector('[aria-label="Length of 10023456"]') as HTMLElement, '250');
    await ui.type(ui.host.querySelector('[aria-label="Required length"]') as HTMLElement, '900');
    await ui.click(ui.byTestId('techquote-add-cable-confirm'));
    assert.equal(lastBulk().cables[0].lengthMeters, 250);
    assert.equal(ui.all('[data-testid="techquote-chosen-cable"]').length, 0, 'an added cable is no longer chosen');
    await ui.unmount();
  });

  it('Upload: a file with several cables is split into one row per cable, and Add sends each as a line', async () => {
    const { ui } = await render();
    await ui.click(ui.byTestId('techquote-upload-design'));
    await ui.upload(ui.byTestId('cable-file-input'), [{ name: 'customer-cable-list.xlsx', content: new Uint8Array(fixture) }]);
    const read = dom.calls.find((c) => c.url.endsWith('/library/read'))!.body as { files: Array<{ name: string; contentBase64: string }>; inquiryId: string };
    assert.equal(read.files[0].name, 'customer-cable-list.xlsx');
    assert.equal(Buffer.from(read.files[0].contentBase64, 'base64').length, fixture.length, 'the file goes to the server whole');
    assert.equal(read.inquiryId, 'inq-1');
    assert.equal(ui.all('[data-testid="cable-file-entry"]').length, 3);

    // Row 2: open its matches, Use this (the C2 design), then change mind on row 1: Keep as new.
    const toggles = ui.all('button').filter((b) => b.textContent === 'Matches & history');
    await ui.click(toggles[1]);
    await ui.click(ui.byTestId('rematch-use-0'));
    await ui.click(ui.all('button').filter((b) => b.textContent === 'Matches & history')[0]);
    await ui.click(ui.byTestId('cable-file-keep-new-0'));
    await ui.click(ui.byTestId('cable-file-add'));

    const { cables, files } = lastBulk();
    assert.equal(cables.length, 3);
    // Item 3: the one file holding every cable is sent once, and every cable split from it points at it.
    assert.deepEqual(files.map((f) => f.fileName), ['customer-cable-list.xlsx']);
    assert.deepEqual(cables.map((c) => c.fileIndex), [0, 0, 0]);
    assert.equal(cables[0].use, null, 'row 1 kept as a new cable although it matched exactly');
    assert.equal(cables[1].use.source, 'C2_LIBRARY');
    assert.equal(cables[1].use.id, 'dbom-1');
    assert.equal(cables[2].use, null);
    assert.deepEqual(cables.map((c) => c.lengthMeters), [1001, 1002, 1003], 'each cable keeps the length read from the file');
    assert.ok(cables.every((c) => c.tolerancePercent === 2));
    await ui.unmount();
  });

  it('Specs & Rematch: Rematch shows match % and differences; Use this and Keep as new add the cable', async () => {
    const { ui } = await render();
    // Owner's rule: the window opens on the cable list; the specs are on the upload view.
    await ui.click(ui.byTestId('techquote-upload-design'));
    const rematch = ui.byTestId('cable-rematch') as HTMLButtonElement;
    assert.equal(rematch.disabled, true, 'nothing to rematch before any spec');
    await ui.type(ui.host.querySelector('[aria-label="Cores"]') as HTMLElement, '4');
    await ui.type(ui.host.querySelector('[aria-label="Size"]') as HTMLElement, '240');
    await ui.type(ui.host.querySelector('[aria-label="Conductor"]') as HTMLElement, 'cu');
    await ui.click(ui.byTestId('cable-rematch'));
    const sentSpecs = (dom.calls.find((c) => c.url.endsWith('/library/rematch'))!.body as { cables: Array<{ params: Record<string, unknown> }>; inquiryId: string });
    assert.deepEqual(sentSpecs.cables[0].params, { conductor: 'CU', cores: 4, sizeMm2: 240 });
    assert.equal(sentSpecs.inquiryId, 'inq-1');
    assert.deepEqual(ui.all('[data-testid="rematch-percent"]').map((e) => e.textContent), ['100%', '82%']);
    assert.match(ui.byTestId('rematch-differences').textContent || '', /Armour/);
    assert.match(ui.byTestId('cable-history').textContent || '', /Eland Cables/);

    // Use this on the C2 design: added as a custom line that keeps where it came from.
    await ui.click(ui.byTestId('rematch-use-1'));
    let sent = lastBulk().cables[0];
    assert.equal(sent.use.source, 'C2_LIBRARY');
    assert.equal('matchPercent' in sent.use || 'reference' in sent.use, false, 'the browser sends which cable was chosen, not a percent or a reference: the server works those out');
    assert.equal(sent.params.cores, 4);

    // Keep as new with the typed specs.
    await ui.type(ui.host.querySelector('[aria-label="Cores"]') as HTMLElement, '3');
    await ui.type(ui.host.querySelector('[aria-label="Size"]') as HTMLElement, '185');
    await ui.click(ui.byTestId('cable-keep-new'));
    sent = lastBulk().cables[0];
    assert.equal(sent.use, null);
    assert.deepEqual({ cores: sent.params.cores, sizeMm2: sent.params.sizeMm2 }, { cores: 3, sizeMm2: 185 });

    // Use this on a Cable Master match chooses it on the cable list, ready to add.
    await ui.type(ui.host.querySelector('[aria-label="Cores"]') as HTMLElement, '4');
    await ui.click(ui.byTestId('cable-rematch'));
    await ui.click(ui.byTestId('rematch-use-0'));
    assert.ok(ui.byTestId('techquote-add-cable-confirm'));
    assert.match(ui.text(), /10023456 chosen from the rematch/);
    await ui.unmount();
  });
});

describe('filesForCables', () => {
  it('sends each file once, and gives no index (never file 0) for a cable whose file is missing', async () => {
    const { filesForCables } = await import('../cable-build/CableFileImport');
    const a = { fileName: 'a.xlsx', mimeType: 'x', contentBase64: 'QQ==' };
    const b = { fileName: 'b.pdf', mimeType: 'y', contentBase64: 'Qg==' };
    const { files, indexOf } = filesForCables([{ fileName: 'b.pdf' }, { fileName: 'a.xlsx' }, { fileName: 'b.pdf' }, { fileName: 'gone.pdf' }], [a, b]);
    assert.deepEqual(files.map((f) => f.fileName), ['b.pdf', 'a.xlsx']);
    assert.equal(indexOf('b.pdf'), 0);
    assert.equal(indexOf('a.xlsx'), 1);
    assert.equal(indexOf('gone.pdf'), undefined);
  });
});
