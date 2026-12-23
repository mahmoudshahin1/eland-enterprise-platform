import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { rollbackNotice } from './masterImportRollback';

describe('what the screen says after an import rollback', () => {
  it('lists the cables that stay on the imported BOM version, also beside protected later edits', () => {
    const kept = [{ materialNumber: '10009487', bomVersionNo: 2 }, { materialNumber: '10009488', bomVersionNo: 3 }];
    assert.equal(
      rollbackNotice({ conflicts: [], keptBomVersions: kept }),
      'Rollback completed. These cables already had a BOM, so they stay on the imported BOM version: 10009487 (BOM version 2), 10009488 (BOM version 3).'
    );
    assert.match(rollbackNotice({ conflicts: [{}], keptBomVersions: kept }) ?? '', /^Rollback completed with 1 protected later edit\(s\)\. These cables .*10009488 \(BOM version 3\)\.$/);
  });

  it('says nothing when everything was undone, and keeps the earlier words for protected edits alone', () => {
    assert.equal(rollbackNotice({ conflicts: [], keptBomVersions: [] }), null);
    assert.equal(rollbackNotice({ conflicts: [] }), null);
    assert.equal(rollbackNotice({ conflicts: [{}, {}], keptBomVersions: [] }), 'Rollback completed with 2 protected later edit(s).');
  });
});
