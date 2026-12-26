/**
 * The shared step dialog: Costing done explains what it does, and Delegate lists the other engineers by team,
 * the quotation's region team first, without the engineer who holds it. The server is a mocked fetch.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { installDom, mount, skip, type FetchCall } from '../cable-build/jsdomHarness';
import { FlowActionDialog, groupEngineersForPicker } from './FlowActionDialog';
import type { TechnicalOfficeEngineer } from '../../services/quotationFlowApiService';

const ENGINEERS: TechnicalOfficeEngineer[] = [
  { id: 'mgr', name: 'Manager One', isManager: true, teamName: null, marketRegion: null },
  { id: 'e-eu-1', name: 'Zain Euro', isManager: false, teamName: 'Europe team', marketRegion: 'EXPORT_EUROPE' },
  { id: 'e-afr-1', name: 'Amal Africa', isManager: false, teamName: 'Africa team', marketRegion: 'EXPORT_AFRICA' },
  { id: 'e-eu-2', name: 'Adam Euro', isManager: false, teamName: 'Europe team', marketRegion: 'EXPORT_EUROPE' },
];

describe('Delegate list grouping', () => {
  it('puts the region team first, leaves out the holder and lists people without a team last', () => {
    const groups = groupEngineersForPicker(ENGINEERS, { excludeUserId: 'e-eu-2', marketRegion: 'EXPORT_EUROPE' });
    assert.deepEqual(
      groups.map((g) => [g.label, g.engineers.map((e) => e.id)]),
      [
        ['Europe team', ['e-eu-1']],
        ['Africa team', ['e-afr-1']],
        ['Managers', ['mgr']],
      ]
    );
  });

  it('keeps everyone and sorts teams by name when nothing is excluded and the region is unknown', () => {
    const groups = groupEngineersForPicker(ENGINEERS);
    assert.deepEqual(
      groups.map((g) => g.label),
      ['Africa team', 'Europe team', 'Managers']
    );
    assert.deepEqual(groups[1].engineers.map((e) => e.name), ['Adam Euro', 'Zain Euro']);
  });
});

describe('Costing done dialog', () => {
  it('says what Costing done does', () => {
    const html = renderToString(<FlowActionDialog token="t" inquiryId="inq-1" action="costing_complete" onClose={() => undefined} onDone={() => undefined} />);
    assert.match(html, /Builds the cutting and drum plans and the locked cost/);
  });
});

function route(call: FetchCall) {
  if (call.method === 'GET' && call.url.endsWith('/api/quotation-flow/engineers')) return { body: { engineers: ENGINEERS } };
  return undefined;
}

describe('Delegate dialog on screen', { skip }, () => {
  let dom: ReturnType<typeof installDom>;
  before(() => {
    dom = installDom(route);
  });
  after(() => dom?.restore());

  it('groups the engineers by team and leaves out the engineer who holds the quotation', async () => {
    const ui = await mount(
      <FlowActionDialog
        token="tok"
        inquiryId="inq-1"
        action="delegate"
        marketRegion={'EXPORT_EUROPE'}
        holderUserId="e-eu-2"
        onClose={() => undefined}
        onDone={() => undefined}
      />
    );
    await ui.waitFor(() => document.querySelectorAll('optgroup').length > 0, 'the engineer list');
    const groups = [...document.querySelectorAll('optgroup')].map((g) => g.getAttribute('label'));
    assert.deepEqual(groups, ['Europe team', 'Africa team', 'Managers']);
    const ids = [...document.querySelectorAll('optgroup option')].map((o) => (o as HTMLOptionElement).value);
    assert.equal(ids.includes('e-eu-2'), false, 'the holder is not offered');
    assert.deepEqual(ids, ['e-eu-1', 'e-afr-1', 'mgr']);
    await ui.unmount();
  });

  it('a Section Head is offered the own team only to assign to; delegating stays open to every engineer', async () => {
    const marked = ENGINEERS.map((e) => ({ ...e, inMyTeam: e.marketRegion === 'EXPORT_EUROPE' }));
    dom.restore();
    dom = installDom((call) => (call.url.endsWith('/api/quotation-flow/engineers') ? { body: { engineers: marked } } : undefined));
    try {
      for (const [action, ids] of [['assign', ['e-eu-2', 'e-eu-1']], ['delegate', ['e-eu-2', 'e-eu-1', 'e-afr-1', 'mgr']]] as const) {
        const ui = await mount(<FlowActionDialog token="tok" inquiryId="inq-1" action={action} marketRegion={'EXPORT_EUROPE'} onClose={() => undefined} onDone={() => undefined} />);
        await ui.waitFor(() => document.querySelectorAll('optgroup').length > 0, 'the engineer list');
        assert.deepEqual([...document.querySelectorAll('optgroup option')].map((o) => (o as HTMLOptionElement).value), ids, action);
        await ui.unmount();
      }
    } finally {
      dom.restore();
      dom = installDom(route);
    }
  });

  it('the Release dialog says when some cables have no technical offer (TDS), and that it does not stop the release', async () => {
    const hint = (el: ReturnType<typeof mount> extends Promise<infer T> ? T : never) => el.byTestId('flow-action-hint').textContent ?? '';
    const normal = await mount(<FlowActionDialog token="tok" inquiryId="inq-1" action="release" onClose={() => undefined} onDone={() => undefined} />);
    assert.match(hint(normal), /Every cable has its technical offer file/);
    assert.doesNotMatch(hint(normal), /Some cables have no/);
    await normal.unmount();
    const without = await mount(<FlowActionDialog token="tok" inquiryId="inq-1" action="release" releaseWithoutTds onClose={() => undefined} onDone={() => undefined} />);
    assert.match(hint(without), /Some cables have no technical offer \(TDS\) file; that does not stop the release/);
    assert.doesNotMatch(hint(without), /Every cable has its technical offer file/);
    await without.unmount();
  });
});
