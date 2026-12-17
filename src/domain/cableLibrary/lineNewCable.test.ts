import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isQuotableCableApproval,
  lineNewCablePending,
  newCableAwaitingApprovalMessage,
  parseQuotationCableBatch,
  quotationCableBatch,
  readLineNewCable,
  withServerLineNewCable,
  withoutLineNewCable,
  writeLineNewCable,
} from './lineNewCable';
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

  it('the record is owned by the server: a client payload can neither set nor erase it', () => {
    const stored = writeLineNewCable({ cableSpec: { cores: 3 } }, pending);
    const forged = { cableSpec: { cores: 4 }, toNewCable: { ...pending, materialNumber: 'OTHER-CUSTOMER-CABLE' } };
    assert.deepEqual(readLineNewCable(withServerLineNewCable(forged, stored, true)), pending, 'the stored record stays');
    assert.deepEqual((withServerLineNewCable(forged, stored, true) as Record<string, unknown>).cableSpec, { cores: 4 });
    assert.deepEqual(readLineNewCable(withServerLineNewCable({ cableSpec: {} }, stored, true)), pending, 'not erased by leaving it out');
    assert.deepEqual(readLineNewCable(withServerLineNewCable(null, stored, true)), pending, 'not erased by a null payload');
    assert.equal(readLineNewCable(withServerLineNewCable(forged, null, true)), null, 'never set from the client');
    assert.equal(readLineNewCable(withServerLineNewCable(forged, stored, false)), null, 'dropped when the server says so');
    assert.equal(withServerLineNewCable(null, null, true), null);
    assert.deepEqual(withoutLineNewCable(stored), { cableSpec: { cores: 3 } });
  });

  it('the cable batch names the quotation version and the line', () => {
    assert.equal(quotationCableBatch('QUO-2026-0007-V2', 'clx1'), 'TO-QUOTATION:QUO-2026-0007-V2:clx1');
    assert.deepEqual(parseQuotationCableBatch('TO-QUOTATION:QUO-2026-0007-V2:clx1'), { inquiryNumber: 'QUO-2026-0007-V2', lineId: 'clx1' });
    for (const b of [null, '', 'TO-QUOTATION:QUO-1', 'TO-QUOTATION::x', 'TO-QUOTATION:QUO-1:', 'VIP:QUO-1:x']) assert.equal(parseQuotationCableBatch(b), null, String(b));
  });

  it('only approved or imported cables are quotable', () => {
    for (const s of ['APPROVED', 'APPROVED_MAPPING', 'IMPORTED']) assert.equal(isQuotableCableApproval(s), true, s);
    for (const s of ['PENDING_TO_APPROVAL', 'REJECTED', '', null, 'DRAFT']) assert.equal(isQuotableCableApproval(s), false, String(s));
  });
});
