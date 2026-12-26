/** In a real DOM (jsdom): rolling back a legacy BOM import says which cables stay on the imported BOM version. */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type TestUser } from '../dashboard/domTestHarness';
import { MasterDataHub } from './MasterDataHub';

const user: TestUser = { id: 't1', fullName: 'Tamer TO', roles: ['TECHNICAL_OFFICE_MANAGER'], permissions: { technicalOffice: true, masterData: true } };
const batch = { id: 'b1', batchNumber: 'IMP-BOM-1', dataType: 'boms', sourceFile: 'bom.xlsx', importedBy: 'Tamer TO', importedDate: '2026-12-24T08:00:00.000Z', status: 'COMMITTED', rowCount: 2, successCount: 2, errorCount: 0 };

describe('Master Data: rollback of an import', { skip }, () => {
  let dom: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    dom?.restore();
    ui = dom = null;
  });

  const rollBack = async (answer: Record<string, unknown>) => {
    dom = installDom(user, (call) => {
      if (call.url === '/api/master/imports' && call.method === 'GET') return { body: { imports: [batch] } };
      if (call.url === '/api/master/imports/IMP-BOM-1/rollback' && call.method === 'POST') return { body: { batchNumber: 'IMP-BOM-1', rolledBack: true, ...answer } };
      return undefined;
    });
    ui = await mount(<MasterDataHub />, '/internal/master-data');
    await ui.click(ui.button('Rollback'));
    // The question is a dialog of the app: nothing is sent before its answer.
    assert.match(ui.byTestId('import-rollback-dialog').textContent ?? '', /Rollback import IMP-BOM-1\? Later edits will be preserved as conflicts\./);
    assert.ok(!dom.calls.some((c) => c.method === 'POST' && c.url.endsWith('/rollback')), 'nothing is sent before the yes');
    await ui.click(ui.button('Rollback', ui.byTestId('import-rollback-dialog')));
    assert.ok(dom.calls.some((c) => c.method === 'POST' && c.url.endsWith('/IMP-BOM-1/rollback')), 'the rollback was sent');
    return ui;
  };

  it('lists the cables that stay on the imported BOM version', async () => {
    const screen = await rollBack({ restored: 1, conflicts: [], keptBomVersions: [{ materialNumber: '10009487', bomVersionNo: 2 }] });
    assert.equal(screen.host.querySelector('[role="alert"]')?.textContent, 'Rollback completed. These cables already had a BOM, so they stay on the imported BOM version: 10009487 (BOM version 2).');
  });

  it('shows no message when everything was undone', async () => {
    const screen = await rollBack({ restored: 3, conflicts: [], keptBomVersions: [] });
    assert.equal(screen.host.querySelector('[role="alert"]'), null);
  });
});
