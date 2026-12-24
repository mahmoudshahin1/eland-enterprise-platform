import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildFamilies, isRenumbered, isRenumberedRow } from './salesQuotationRenumber';
import { nextOfferVersionNo, salesQuotationFirstNumber } from './salesQuotationOfferNumber';
import { commercialMetadataForCopy } from '../domain/inquiryPortalLifecycle';

type Row = { id: string; inquiryNumber: string; versionNo: number; supersedesInquiryId?: string | null; commercialMetadata: Record<string, unknown> };

function row(id: string, inquiryNumber: string, versionNo: number, meta: Record<string, unknown> = {}, supersedesInquiryId: string | null = null): Row {
  return { id, inquiryNumber, versionNo, supersedesInquiryId, commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', ...meta } };
}

function familyOf(result: ReturnType<typeof buildFamilies<Row>>, rootId: string) {
  return result.families.find((f) => f.root.id === rootId)?.rows.map((r) => r.id).sort();
}

describe('renumber families come from the version chain, not the shared group key (item 6 fix)', () => {
  it('two V1s sharing a customer-reference key are two quotations', () => {
    const result = buildFamilies([
      row('a1', 'INQ26-00001', 1, { displayInquiryNumber: 'INQ26-00001' }),
      row('b1', 'INQ26-00002', 1, { displayInquiryNumber: 'INQ26-00002' }),
      // Version stored "<first>-V2".
      row('a2', 'INQ26-00001-V2', 2, { displayInquiryNumber: 'INQ26-00001' }),
      // Own number, display names B; its previous-current link points at A (it must not win).
      row('b2', 'INQ26-00009', 2, { displayInquiryNumber: 'INQ26-00002', previousCurrentInquiryId: 'a1' }),
      // Old style: no display number, only the supersedes link.
      row('b3', 'INQ26-00011', 3, {}, 'b2'),
      // Copy link only.
      row('a3', 'INQ26-00012', 3, { revisionOfInquiryId: 'a2' }),
    ]);
    assert.deepEqual(familyOf(result, 'a1'), ['a1', 'a2', 'a3']);
    assert.deepEqual(familyOf(result, 'b1'), ['b1', 'b2', 'b3']);
    assert.equal(result.unresolved.length, 0);
  });

  it('a later version that fits no V1 is left out (reported, not renumbered)', () => {
    const result = buildFamilies([
      row('a1', 'INQ26-00001', 1),
      row('b1', 'INQ26-00002', 1),
      row('x2', 'INQ26-00050', 2),
    ]);
    assert.deepEqual(result.unresolved.map((r) => r.id), ['x2']);
  });

  it('one V1 takes every later version of its bucket, even without links', () => {
    const result = buildFamilies([row('a1', 'INQ26-00001', 1), row('a2', 'INQ26-00050', 2)]);
    assert.deepEqual(familyOf(result, 'a1'), ['a1', 'a2']);
  });

  it('a copy loop does not hang', () => {
    const result = buildFamilies([
      row('a1', 'INQ26-00001', 1),
      row('b1', 'INQ26-00002', 1),
      row('x2', 'INQ26-00051', 2, { revisionOfInquiryId: 'y2' }),
      row('y2', 'INQ26-00052', 2, { revisionOfInquiryId: 'x2' }),
    ]);
    assert.deepEqual(result.unresolved.map((r) => r.id).sort(), ['x2', 'y2']);
  });
});

describe('Sales quotation offer number (item 6 fix)', () => {
  it('takes the preferred version when free, else one past the highest used', () => {
    assert.equal(nextOfferVersionNo(1, []), 1);
    assert.equal(nextOfferVersionNo(2, [1]), 2);
    assert.equal(nextOfferVersionNo(2, [1, 2]), 3);
    assert.equal(nextOfferVersionNo(2, [1, 2, 5]), 6);
  });

  it("is the quotation's first number for any version, and none for VIP or a not yet renumbered INQ quotation", () => {
    assert.equal(salesQuotationFirstNumber({ inquiryNumber: 'QUO26-00019-V3', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', displayInquiryNumber: 'QUO26-00019' } }), 'QUO26-00019');
    assert.equal(salesQuotationFirstNumber({ inquiryNumber: 'QUO26-00019', commercialMetadata: { inquiryProcessSource: 'CUSTOMER_OVERRIDE' } }), null);
    assert.equal(salesQuotationFirstNumber({ inquiryNumber: 'INQ26-00019', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' } }), null);
  });
});

describe('copy as new drops the renumber bookkeeping (item 6 fix)', () => {
  it('legacyInquiryNumbers and the renumber marks are not copied', () => {
    const copied = commercialMetadataForCopy({
      inquiryProcessSource: 'CREATED_BY_SALES',
      projectNote: 'kept',
      legacyInquiryNumbers: ['INQ26-00001'],
      salesQuotationRenumberedAt: '2026-12-17T00:00:00Z',
      salesQuotationReferencesAt: '2026-12-17T00:00:00Z',
    });
    assert.equal(copied.projectNote, 'kept');
    assert.equal('legacyInquiryNumbers' in copied, false);
    assert.equal('salesQuotationRenumberedAt' in copied, false);
    assert.equal('salesQuotationReferencesAt' in copied, false);
  });

  it('a row counts as renumbered only from its own number, not from marks copied with its metadata', () => {
    const mark = { salesQuotationRenumberedAt: '2026-12-01T00:00:00.000Z' };
    assert.equal(isRenumbered({ inquiryNumber: 'QUO26-00019-V2', commercialMetadata: { ...mark, legacyInquiryNumbers: ['INQ26-00019-V2', 'INQ26-00019'] } }, 'INQ'), true);
    // Kept its old stored number on a clash: its list starts with that number.
    assert.equal(isRenumbered({ inquiryNumber: 'INQ26-00019-V2', commercialMetadata: { ...mark, legacyInquiryNumbers: ['INQ26-00019-V2', 'INQ26-00019'] } }, 'INQ'), true);
    // Copied by an older release: the mark and the list are the source version's.
    assert.equal(isRenumbered({ inquiryNumber: 'INQ26-00044', commercialMetadata: { ...mark, legacyInquiryNumbers: ['INQ26-00019'] } }, 'INQ'), false);
    assert.equal(isRenumbered({ inquiryNumber: 'QUO26-00019', commercialMetadata: { legacyInquiryNumbers: ['INQ26-00019'] } }, 'INQ'), false);
  });

  it('the bucket scan decides from the mark and the first old number alone, as isRenumbered does', () => {
    const at = '2026-12-01T00:00:00.000Z';
    // Renumbered: its own number lost the INQ prefix.
    assert.equal(isRenumberedRow({ inquiryNumber: 'QUO26-00019-V2', renumberedAt: at, firstLegacyNumber: 'INQ26-00019-V2' }, 'INQ'), true);
    // Kept its old stored number on a clash: the first old number is that number (case does not matter).
    assert.equal(isRenumberedRow({ inquiryNumber: 'INQ26-00019-V2', renumberedAt: at, firstLegacyNumber: 'inq26-00019-v2' }, 'INQ'), true);
    // Copied by an older release: the first old number is the source's, not its own.
    assert.equal(isRenumberedRow({ inquiryNumber: 'INQ26-00044', renumberedAt: at, firstLegacyNumber: 'INQ26-00019' }, 'INQ'), false);
    assert.equal(isRenumberedRow({ inquiryNumber: 'INQ26-00044', renumberedAt: at, firstLegacyNumber: null }, 'INQ'), false);
    // No mark (missing, empty or not a string): never renumbered.
    for (const renumberedAt of [null, undefined, '', 17]) {
      assert.equal(isRenumberedRow({ inquiryNumber: 'QUO26-00019', renumberedAt, firstLegacyNumber: 'INQ26-00019' }, 'INQ'), false);
    }
    // isRenumbered reads the same two values from the whole metadata: the first non-empty string old number.
    const meta = { salesQuotationRenumberedAt: at, legacyInquiryNumbers: [3, '  ', 'INQ26-00019-V2'] };
    assert.equal(isRenumbered({ inquiryNumber: 'INQ26-00019-V2', commercialMetadata: meta }, 'INQ'), true);
    assert.equal(isRenumbered({ inquiryNumber: 'INQ26-00019-V2', commercialMetadata: { ...meta, legacyInquiryNumbers: 'INQ26-00019-V2' } }, 'INQ'), false);
  });
});
