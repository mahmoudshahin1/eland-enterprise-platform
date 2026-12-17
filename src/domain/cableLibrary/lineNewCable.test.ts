import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { lineNewCablePending, newCableAwaitingApprovalMessage, readLineNewCable, writeLineNewCable } from './lineNewCable';
import { evaluateLineQuotationReadiness } from '../v2QuotationService';

describe('new cable recorded on a quotation line', () => {
  const pending = { materialNumber: 'NC-1', status: 'PENDING_APPROVAL' as const, builtBy: 'Eng', builtAt: '2026-12-17', approvedBy: null, approvedAt: null };

  it('is written next to the other payload keys and read back', () => {
    const payload = writeLineNewCable({ cableSpec: { cores: 3 } }, pending);
    assert.deepEqual(payload.cableSpec, { cores: 3 });
    assert.deepEqual(readLineNewCable(payload), pending);
    assert.deepEqual(lineNewCablePending(payload), pending);
    assert.equal(lineNewCablePending(writeLineNewCable(payload, { ...pending, status: 'APPROVED' })), null);
  });

  it('reads nothing from an empty or broken payload', () => {
    for (const p of [null, undefined, [], 'x', {}, { toNewCable: { status: 'APPROVED' } }, { toNewCable: { materialNumber: '  ' } }]) {
      assert.equal(readLineNewCable(p), null);
    }
  });

  it('the V2 readiness names the waiting cable instead of the missing snapshot', () => {
    const base = { lineId: 'l1', lineNumber: 2, materialNumber: null };
    const waiting = evaluateLineQuotationReadiness({ ...base, pendingNewCableMaterialNumber: 'NC-1' }, 'CREATE_DRAFT');
    assert.ok(waiting.blockingReasons.includes(newCableAwaitingApprovalMessage(2, 'NC-1')), waiting.blockingReasons.join(' | '));
    assert.ok(!waiting.blockingReasons.some((r) => /snapshot/i.test(r)));
    const plain = evaluateLineQuotationReadiness(base, 'CREATE_DRAFT');
    assert.ok(plain.blockingReasons.some((r) => /snapshot/i.test(r)), 'without a waiting cable the usual reason stays');
  });
});
