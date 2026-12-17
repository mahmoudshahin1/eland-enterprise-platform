/**
 * Costing done refused (409): the Costing page's dialog shows the server's reason, one line per cable,
 * and stays open so Costing can read it. The server is a mocked fetch.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall } from '../cable-build/jsdomHarness';
import { FlowActionDialog } from './FlowActionDialog';

const REFUSAL =
  'Costing done was not saved. These cables cannot be costed yet:\nLine 2: cable CD-NOBOM has no BOM\nLine 4: the Technical Office saved no drums (Cutting & Drums) for this cable';

function route(call: FetchCall) {
  if (call.method === 'POST' && call.url.endsWith('/api/quotation-flow/quotations/inq-1/actions')) {
    return { status: 409, body: { error: REFUSAL, code: 'INVALID_STATE', details: { lines: [] } } };
  }
  return undefined;
}

describe('Costing done refused on the Costing page', { skip }, () => {
  let dom: ReturnType<typeof installDom>;
  before(() => {
    dom = installDom(route);
  });
  after(() => dom?.restore());

  it('shows each cable and why on its own line, and the dialog stays open', async () => {
    const done: string[] = [];
    const ui = await mount(<FlowActionDialog token="tok" inquiryId="inq-1" action="costing_complete" onClose={() => undefined} onDone={(a) => done.push(a)} />);
    const confirm = document.querySelector<HTMLButtonElement>('[data-testid="flow-action-confirm"]')!;
    assert.ok(confirm, 'the Costing done button');
    await ui.click(confirm);
    const sent = dom.calls.find((c) => c.url.endsWith('/actions'));
    assert.deepEqual(sent?.body, { action: 'costing_complete' });
    const alert = await (async () => {
      await ui.waitFor(() => Boolean(document.querySelector('[role="alert"]')), 'the refusal');
      return document.querySelector<HTMLElement>('[role="alert"]')!;
    })();
    assert.equal(alert.textContent, REFUSAL);
    assert.match(alert.className, /whitespace-pre-line/, 'line breaks are kept');
    assert.deepEqual(done, [], 'the dialog does not close');
    assert.ok(document.querySelector('[data-testid="flow-action-confirm"]'));
    await ui.unmount();
  });
});
