import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { masterSheetOf, missingTdsNote, tdsProgress } from './TechQuoteHelpers';

type Line = Parameters<typeof tdsProgress>[0][number];
const chosen: Line = { technicalOffer: null, approvedTds: null, materialNumber: '10009487', masterState: null };

describe('a cable chosen from the Cable Master brings its TDS', () => {
  it('the Cable Master sheet is the TDS of a chosen cable with no file of its own', () => {
    assert.equal(masterSheetOf(chosen), '10009487');
    assert.deepEqual(tdsProgress([chosen]), { done: 1, total: 1, complete: true, sheetOnly: 1 });
    assert.equal(missingTdsNote(tdsProgress([chosen])), null);
    assert.match(String(missingTdsNote(tdsProgress([chosen]), true)), /on 1 of 1 cables.*Costing must upload it/);
  });

  it('none for a custom cable, a cable still waiting for the master, or an earlier cable version', () => {
    const none: Line[] = [
      { ...chosen, materialNumber: null },
      { ...chosen, masterState: { state: 'NOT_IN_MASTER', reason: null } },
      { ...chosen, cableVersion: { versionNo: 1, latestVersionNo: 2, isLatest: false, validFrom: '2026-01-01', validTo: null } },
      { ...chosen, approvedTdsNote: 'Approved TDS is for version 1; this line uses version 2' },
    ];
    for (const line of none) assert.equal(masterSheetOf(line), null);
    assert.equal(tdsProgress(none).done, 0);
  });
});
