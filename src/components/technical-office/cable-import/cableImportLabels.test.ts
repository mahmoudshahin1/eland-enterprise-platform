import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CableImportDecisionResult } from '../../../services/cableImportApiService';
import { decidedSentence } from './cableImportLabels';

describe('What an approval says', () => {
  it('a cable the file does not change is said to be the same, not to have a new version', () => {
    const result = { approved: 3, rejected: 0, createdCables: [], tdsFiles: 3, versioned: [{ versionNo: null }, { versionNo: null }, { versionNo: 2 }] } as unknown as CableImportDecisionResult;
    assert.equal(decidedSentence('APPROVE', result), 'Approved: 0 new cables created, 1 existing cable got a new version, 2 cables were already the same in the Cable Master and did not change. 3 TDS files approved with them.');
  });
});
