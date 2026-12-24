import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildInquiryVersionView } from '../inquiry-quotation/inquiryVersionPresentation';
import { FLOW_LOCK_META_KEY, flowWriteLockedReason, readFlowLockMeta, type FlowLockMeta } from '../../domain/quotationFlow';

/**
 * The Inquiries & Quotes page is where Sales edits lines and copies a version on the Technical Office
 * path. Its Edit and Copy offers must match what the server allows (quotationFlowVersions.db.test.ts).
 */
const sales = { id: 'u-sales', roles: ['SALES_REPRESENTATIVE'] };
const costing = { id: 'u-cost', roles: ['COSTING_USER'] };

function version(id: string, versionNo: number, isCurrent: boolean, lock: Omit<FlowLockMeta, 'inquiryId'> | null) {
  return {
    id,
    versionNo,
    isCurrent,
    status: 'DRAFT',
    commercialMetadata: {
      inquiryProcessCode: 'STANDARD_WORKFLOW',
      inquiryProcessSource: 'CREATED_BY_SALES',
      ...(lock ? { [FLOW_LOCK_META_KEY]: { inquiryId: id, ...lock } } : {}),
    },
  };
}

const sentInBox = { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', holderUserId: null, sentOnce: true } as const;
const returned = { stage: 'SALES', toStatus: 'RETURNED_TO_SALES', holderUserId: null, sentOnce: true } as const;
const atCosting = { stage: 'COSTING', toStatus: 'RELEASED', holderUserId: null, sentOnce: true } as const;
const freshCopy = { stage: 'SALES', toStatus: 'NOT_SENT', holderUserId: null, sentOnce: false } as const;

describe('Inquiries & Quotes on the Technical Office path: Edit and Copy match the server', () => {
  for (const [label, lock] of [
    ['in the Technical Office box', sentInBox],
    ['returned to Sales', returned],
  ] as const) {
    it(`a version ${label} is not edited in place; Sales copies it`, () => {
      const v1 = version('v1', 1, true, lock);
      const view = buildInquiryVersionView({ inquiry: v1, versions: [v1], isCustomer: false, actor: sales });
      assert.equal(view?.canEditInPlace, false);
      // The same words the server answers with.
      assert.equal(view?.lockedLine, flowWriteLockedReason(readFlowLockMeta(v1.commercialMetadata, 'v1'), sales));
      assert.equal(view?.canCopyToNewVersion, true);
      assert.equal(view?.copyBlockedReason, null);
    });
  }

  it('the new version starts unlocked: Sales edits it in place and cannot copy it again', () => {
    const v1 = version('v1', 1, false, returned);
    const v2 = version('v2', 2, true, freshCopy);
    const view = buildInquiryVersionView({ inquiry: v2, versions: [v2, v1], isCustomer: false, actor: sales });
    assert.equal(view?.canEditInPlace, true);
    assert.equal(view?.lockedLine, null);
    assert.equal(view?.canCopyToNewVersion, false);
    // The earlier version reads as history and points at V2; copying it is refused while V2 is a draft.
    const old = buildInquiryVersionView({ inquiry: v1, versions: [v2, v1], isCustomer: false, actor: sales });
    assert.equal(old?.canEditInPlace, false);
    assert.equal(old?.isSuperseded, true);
    assert.deepEqual(old?.currentVersion, { id: 'v2', versionNo: 2 });
    assert.match(old?.copyBlockedReason ?? '', /V2 of this inquiry is still a draft/);
  });

  it('Costing keeps its own work on a released version, like the server allows', () => {
    const v1 = version('v1', 1, true, atCosting);
    assert.equal(buildInquiryVersionView({ inquiry: v1, versions: [v1], isCustomer: false, actor: costing })?.canEditInPlace, true);
    assert.equal(buildInquiryVersionView({ inquiry: v1, versions: [v1], isCustomer: false, actor: sales })?.canEditInPlace, false);
  });

  it('only Sales sees Copy to new version on the path; Costing, the Technical Office and Procurement do not', () => {
    const v1 = version('v1', 1, true, atCosting);
    const offer = (actor: { id: string; roles: string[] }) =>
      buildInquiryVersionView({ inquiry: v1, versions: [v1], isCustomer: false, actor })?.canCopyToNewVersion;
    assert.equal(offer(sales), true);
    assert.equal(offer({ id: 'u-mgr', roles: ['SALES_MANAGER'] }), true);
    assert.equal(offer(costing), false);
    assert.equal(offer({ id: 'u-eng', roles: ['TECHNICAL_OFFICE_ENGINEER'] }), false);
    assert.equal(offer({ id: 'u-proc', roles: ['PROCUREMENT_USER'] }), false);
  });

  it('a version never on the path (Eland included) is unchanged', () => {
    const draft = version('d1', 1, true, null);
    const view = buildInquiryVersionView({ inquiry: draft, versions: [draft], isCustomer: false, actor: sales });
    assert.equal(view?.canEditInPlace, true);
    assert.equal(view?.lockedLine, null);
    assert.equal(buildInquiryVersionView({ inquiry: draft, versions: [draft], isCustomer: true })?.canEditInPlace, true);
  });
});
