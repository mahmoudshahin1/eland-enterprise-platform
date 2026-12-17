/**
 * Block 2 review fixes, pressed in a real DOM (jsdom) with a mocked server: Rematch is for the Technical
 * Office only (hidden otherwise, and off unless the page says so), and a colour set in the grid is not put
 * back by a later "Save specs" from the cable panel.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useState } from 'react';
import { installDom, mount, skip, type FetchCall } from '../cable-build/jsdomHarness';
import { candidate, emptyHistory } from '../cable-build/cableBuildTestData';
import type { TechnicalLine } from '../../services/quotationFlowApiService';
import { TechQuoteLineCablePanel } from './TechQuoteLineCablePanel';

function customLine(colour: string | null): TechnicalLine {
  return {
    id: 'line-1',
    lineNumber: 1,
    isCustom: true,
    cableTolerancePercent: null,
    colorCoding: colour,
    spec: { params: { cores: 4, sizeMm2: 16, outerDiameterMm: 20, ...(colour ? { colour } : {}) }, origin: 'PARAMETERS' },
  } as unknown as TechnicalLine;
}

function route(call: FetchCall) {
  if (call.method === 'POST' && call.url.endsWith('/library/quotations/inq-1/rematch')) {
    return { body: { lines: [{ lineId: 'line-1', lineNumber: 1, description: 'Cu 4x16', materialNumber: null, params: { cores: 4, sizeMm2: 16 }, candidates: [candidate()], history: emptyHistory }] } };
  }
  if (call.method === 'PUT' && call.url.endsWith('/library/quotations/inq-1/lines/line-1/spec')) {
    return { body: { inquiryId: 'inq-1', lines: [] } };
  }
  return undefined;
}

describe('TechQuoteLineCablePanel in the browser', { skip }, () => {
  let dom: ReturnType<typeof installDom>;
  before(() => {
    dom = installDom(route);
  });
  after(() => dom?.restore());

  it('hides Rematch from a user outside the Technical Office, and when the page does not say', async () => {
    for (const canRematch of [false, undefined]) {
      const ui = await mount(<TechQuoteLineCablePanel token="tok" inquiryId="inq-1" line={customLine(null)} canEdit={false} canRematch={canRematch} onChanged={() => undefined} />);
      assert.equal(ui.host.querySelector('[data-testid="techquote-rematch-line"]'), null, `no Rematch (canRematch=${String(canRematch)})`);
      assert.doesNotMatch(ui.text(), /Rematch|Cable history/);
      await ui.unmount();
    }
    // The Technical Office sees it and it rematches this cable.
    const ui = await mount(<TechQuoteLineCablePanel token="tok" inquiryId="inq-1" line={customLine(null)} canEdit canRematch onChanged={() => undefined} />);
    await ui.click(ui.byTestId('techquote-rematch-line'));
    const call = dom.calls.find((c) => c.method === 'POST' && c.url.endsWith('/rematch'));
    assert.deepEqual(call?.body, { lineId: 'line-1' });
    assert.match(ui.text(), /Cable history/);
    await ui.unmount();
  });

  it('a colour set in the grid after the panel opened is kept by a later Save specs', async () => {
    let setLine: (line: TechnicalLine) => void = () => undefined;
    const Host: React.FC = () => {
      const [line, set] = useState(customLine('RED'));
      setLine = set;
      return <TechQuoteLineCablePanel token="tok" inquiryId="inq-1" line={line} canEdit canRematch onChanged={() => undefined} />;
    };
    const ui = await mount(<Host />);
    const colourInput = () => ui.host.querySelector<HTMLInputElement>('input[aria-label="Colour"]')!;
    assert.equal(colourInput().value, 'RED');
    // The engineer edits the diameter in the panel, then sets the colour in the grid (the page reloads the line).
    await ui.type(ui.host.querySelector<HTMLInputElement>('input[aria-label="Diameter"]')!, '22');
    await act(async () => setLine(customLine('BLUE')));
    await ui.settle();
    assert.equal(colourInput().value, 'BLUE', 'the panel shows the colour saved from the grid');
    await ui.click(ui.byTestId('techquote-save-specs'));
    const saved = [...dom.calls].reverse().find((c) => c.method === 'PUT' && c.url.endsWith('/lines/line-1/spec'))!.body as { params: Record<string, unknown> };
    assert.equal(saved.params.colour, 'BLUE', 'Save specs does not put the old colour back');
    assert.equal(saved.params.outerDiameterMm, 22, 'the panel edit is kept');

    // Cleared in the grid: the panel's draft drops it too.
    await act(async () => setLine(customLine(null)));
    await ui.settle();
    assert.equal(colourInput().value, '');
    await ui.click(ui.byTestId('techquote-save-specs'));
    const cleared = [...dom.calls].reverse().find((c) => c.method === 'PUT' && c.url.endsWith('/lines/line-1/spec'))!.body as { params: Record<string, unknown> };
    assert.equal('colour' in cleared.params, false);
    await ui.unmount();
  });
});
