import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  earlierInquiryVersions,
  inquiryHasEarlierVersions,
  INQUIRY_LOCKED_LINE,
  canEditInquiryVersionInPlace,
  decideCopyToNewVersion,
  inquiryEditBlockedReason,
  inquiryVersionLabel,
  inquiryVersionState,
  isWorkingInquiryVersion,
  inquiryWriteLockedReason,
  nextInquiryVersionNo,
  quotationVersionRow,
  sortInquiryVersionsNewestFirst,
} from './inquiryVersioning';
import { resolveQuotationVersionIdentity } from './v2QuotationService';

const draft = { id: 'd', versionNo: 3, isCurrent: true, status: 'DRAFT', commercialMetadata: {} };
const submitted = { id: 's', versionNo: 2, isCurrent: true, status: 'SUBMITTED', commercialMetadata: {} };
const approved = { id: 'a', versionNo: 2, isCurrent: true, status: 'SUBMITTED', commercialMetadata: { portalLifecycle: 'ACCEPTED' } };
const older = { id: 'o', versionNo: 1, isCurrent: false, status: 'SUBMITTED', commercialMetadata: { portalLifecycle: 'ACCEPTED' } };

describe('inquiry version state', () => {
  it('derives one state per version', () => {
    assert.equal(inquiryVersionState(draft), 'DRAFT');
    assert.equal(inquiryVersionState(submitted), 'SUBMITTED');
    assert.equal(inquiryVersionState(approved), 'APPROVED');
    assert.equal(inquiryVersionState(older), 'SUPERSEDED');
    assert.equal(inquiryVersionState({ ...draft, status: 'CANCELLED' }), 'CANCELED');
    assert.equal(
      inquiryVersionState({ ...draft, status: 'CANCELLED', commercialMetadata: { cancelReason: 'SUPERSEDED' } }),
      'SUPERSEDED'
    );
    // VIP inquiries keep status DRAFT after calculation and stay the customer's working Draft; the version
    // locks when the customer presses Approve & Send to Sales.
    assert.equal(inquiryVersionState({ ...draft, commercialMetadata: { portalLifecycle: 'NOT_SUBMITTED' } }), 'DRAFT');
    assert.equal(
      inquiryVersionState({ ...draft, commercialMetadata: { portalLifecycle: 'NOT_SUBMITTED', submittedToSales: true } }),
      'SUBMITTED'
    );
  });

  it('only the current Draft is working and editable in place', () => {
    assert.equal(isWorkingInquiryVersion(draft), true);
    assert.equal(canEditInquiryVersionInPlace(draft), true);
    for (const row of [submitted, approved, older]) {
      assert.equal(canEditInquiryVersionInPlace(row), false);
    }
    assert.equal(inquiryEditBlockedReason(draft), null);
    assert.equal(inquiryEditBlockedReason(approved), INQUIRY_LOCKED_LINE);
    assert.match(String(inquiryEditBlockedReason(submitted)), /Copy it to a new version/);
  });

  it('one label wording for every screen', () => {
    assert.equal(inquiryVersionLabel(draft).text, 'V3 · Current');
    assert.equal(inquiryVersionLabel(approved).text, 'V2 · Approved');
    assert.equal(inquiryVersionLabel(older).text, 'V1 · Superseded');
  });

  it('sorts newest first and numbers the next version after the highest', () => {
    const rows = [{ versionNo: 1 }, { versionNo: 3 }, { versionNo: 2 }];
    assert.deepEqual(sortInquiryVersionsNewestFirst(rows).map((r) => r.versionNo), [3, 2, 1]);
    assert.equal(nextInquiryVersionNo(rows), 4);
  });
});

describe('Copy to new version decision', () => {
  it('refuses with a conflict while another version is Draft', () => {
    const decision = decideCopyToNewVersion({ source: older, family: [older, draft], mode: 'STAFF' });
    assert.equal(decision.ok, false);
    assert.equal(decision.ok === false && decision.conflict, true);
  });

  it('copies an approved current version to V(n+1)', () => {
    const decision = decideCopyToNewVersion({ source: approved, family: [older, approved], mode: 'STAFF' });
    assert.deepEqual(decision, { ok: true, nextVersionNo: 3 });
  });

  it('copies an older version; the copy is numbered after the newest', () => {
    const decision = decideCopyToNewVersion({ source: older, family: [older, approved], mode: 'STAFF' });
    assert.deepEqual(decision, { ok: true, nextVersionNo: 3 });
  });

  it('a customer copy of an older version follows the rules of the current version (no revision window)', () => {
    const open = { ...approved, commercialMetadata: { portalLifecycle: 'ACCEPTED', acceptedAt: '2026-01-01T00:00:00Z' } };
    const closed = { ...approved, commercialMetadata: { portalLifecycle: 'ACCEPTED', acceptedAt: '2020-01-01T00:00:00Z' } };
    const now = Date.parse('2026-01-01T01:00:00Z');
    const allowed = decideCopyToNewVersion({ source: older, family: [older, open], mode: 'PORTAL', vip: true, now });
    assert.deepEqual(allowed, { ok: true, nextVersionNo: 3 });
    const late = decideCopyToNewVersion({ source: older, family: [older, closed], mode: 'PORTAL', vip: true, now });
    assert.deepEqual(late, { ok: true, nextVersionNo: 3 });
    const notVip = decideCopyToNewVersion({ source: older, family: [older, open], mode: 'PORTAL', vip: false, now });
    assert.equal(notVip.ok, false);
    const ordered = decideCopyToNewVersion({ source: older, family: [older, open], mode: 'PORTAL', vip: true, salesOrderSent: true, now });
    assert.equal(ordered.ok, false);
  });

  it('a Draft source is edited in place, not copied', () => {
    const decision = decideCopyToNewVersion({ source: draft, family: [draft], mode: 'STAFF' });
    assert.equal(decision.ok, false);
  });

  it('an approved current version can be revised long after approval, until its sales order exists', () => {
    const old = { ...approved, commercialMetadata: { portalLifecycle: 'ACCEPTED', acceptedAt: '2020-01-01T00:00:00Z' } };
    const decision = decideCopyToNewVersion({ source: old, family: [old], mode: 'PORTAL', vip: true, now: Date.parse('2026-01-01') });
    assert.equal(decision.ok, true);
    const ordered = { ...approved, commercialMetadata: { portalLifecycle: 'ACCEPTED', acceptedAt: '2020-01-01T00:00:00Z', releasedSalesOrderId: 'so-1' } };
    const blocked = decideCopyToNewVersion({ source: ordered, family: [ordered], mode: 'PORTAL', vip: true });
    assert.equal(blocked.ok, false);
    assert.match(blocked.ok === false ? blocked.reason : '', /sales order was created/);
  });
});

describe('quotation version identity (item 6)', () => {
  it('takes the inquiry version number and continues the quotation number', () => {
    assert.deepEqual(
      resolveQuotationVersionIdentity({ inquiryVersionNo: 4, previousQuotationNumber: 'Q-1', takenVersionNos: [3] }),
      { versionNo: 4, reuseNumber: 'Q-1' }
    );
  });

  it('allocates a new number when that version is already taken, never renumbering issued quotations', () => {
    assert.deepEqual(
      resolveQuotationVersionIdentity({ inquiryVersionNo: 2, previousQuotationNumber: 'Q-1', takenVersionNos: [1, 2] }),
      { versionNo: 2, reuseNumber: null }
    );
  });

  it('a first quotation is V1 with a new number', () => {
    assert.deepEqual(resolveQuotationVersionIdentity({ inquiryVersionNo: 1 }), { versionNo: 1, reuseNumber: null });
  });
});

describe('quotation version label (item 6)', () => {
  it('a V3 quotation on the superseded inquiry V3 reads as history; the V4 quotation reads current', () => {
    const v3Inquiry = { versionNo: 3, isCurrent: false, status: 'SUBMITTED', commercialMetadata: {} };
    const v4Inquiry = { versionNo: 4, isCurrent: true, status: 'SUBMITTED', commercialMetadata: {} };
    const v3Quote = { versionNo: 3, isCurrent: true, status: 'SUBMITTED' };
    const v4Quote = { versionNo: 4, isCurrent: true, status: 'OPEN' };
    assert.equal(inquiryVersionLabel(quotationVersionRow(v3Quote, v3Inquiry)).text, 'V3 · Superseded');
    assert.equal(inquiryVersionLabel(quotationVersionRow(v4Quote, v4Inquiry)).text, 'V4 · Current');
    assert.equal(inquiryVersionLabel(quotationVersionRow({ versionNo: 4, status: 'ACCEPTED' }, v4Inquiry)).text, 'V4 · Approved');
  });
});

describe('the shared write lock (item 8)', () => {
  it('locks approved, earlier and cancelled versions; leaves the current Draft open', () => {
    assert.equal(inquiryWriteLockedReason(approved), INQUIRY_LOCKED_LINE);
    assert.match(inquiryWriteLockedReason(older) || '', /earlier version/);
    assert.match(inquiryWriteLockedReason({ ...draft, status: 'CANCELLED' }) || '', /cancelled/);
    assert.equal(inquiryWriteLockedReason(draft), null);
    // VIP approval keeps status DRAFT; the lifecycle still locks it.
    assert.equal(inquiryWriteLockedReason({ ...draft, commercialMetadata: { portalLifecycle: 'ACCEPTED' } }), INQUIRY_LOCKED_LINE);
  });
});

describe('register nesting (item 5)', () => {
  it('nests every earlier version newest first and leaves the current one out', () => {
    const family = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `v${n}`, versionNo: n, isCurrent: n === 6, status: 'DRAFT' }));
    const nested = earlierInquiryVersions(family, 'v6');
    assert.deepEqual(nested.map((row) => row.versionNo), [5, 4, 3, 2, 1]);
    assert.equal(inquiryHasEarlierVersions({ versionNo: 6 }), true);
    assert.equal(inquiryHasEarlierVersions({ versionNo: 1 }), false);
  });
});
