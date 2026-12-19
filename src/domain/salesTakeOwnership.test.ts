import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  TAKE_OWNERSHIP_ALREADY_OWNED,
  TAKE_OWNERSHIP_NO_REGION,
  TAKE_OWNERSHIP_NO_TEAM,
  TAKE_OWNERSHIP_OTHER_REGION,
  TAKE_OWNERSHIP_REPS_ONLY,
  isSalesRepresentative,
  planTakeOwnershipNotices,
  takeOwnershipRefusal,
  type TakeOwnershipFacts,
} from './salesTakeOwnership';
import { SALES_LIST_PAGE_SIZES, isSalesListPageSize, isTransactionType, salesListParamsRefusal } from './salesQuotationListFilters';
import { TRANSACTION_TYPE_OPTIONS as HEADER_FORM_TYPES } from '../services/inquiryHeaderFormService';

const rep: TakeOwnershipFacts = {
  isSalesRepresentative: true,
  canChangeOwner: false,
  actorRegions: ['LOCAL'],
  quotationRegion: 'LOCAL',
  status: 'DRAFT',
  vip: false,
  onSalesPath: true,
  ownerUserIds: [],
};

describe('Take ownership rule (B1)', () => {
  it('a Sales representative takes an unowned quotation of their own region', () => {
    assert.equal(takeOwnershipRefusal(rep), null);
    assert.equal(takeOwnershipRefusal({ ...rep, actorRegions: ['EXPORT_AFRICA', 'LOCAL'] }), null);
  });

  it('refuses a quotation that already has an owner', () => {
    assert.deepEqual(takeOwnershipRefusal({ ...rep, ownerUserIds: ['u2'] }), { message: TAKE_OWNERSHIP_ALREADY_OWNED, code: 'CONFLICT' });
  });

  it('refuses another region, a quotation without a region, and a rep without a Sales team', () => {
    assert.deepEqual(takeOwnershipRefusal({ ...rep, quotationRegion: 'EXPORT_EUROPE' }), { message: TAKE_OWNERSHIP_OTHER_REGION, code: 'FORBIDDEN' });
    assert.deepEqual(takeOwnershipRefusal({ ...rep, quotationRegion: null }), { message: TAKE_OWNERSHIP_NO_REGION, code: 'FORBIDDEN' });
    assert.deepEqual(takeOwnershipRefusal({ ...rep, actorRegions: [] }), { message: TAKE_OWNERSHIP_NO_TEAM, code: 'FORBIDDEN' });
  });

  it('is for representatives only: a manager (or administrator) uses Change owner', () => {
    assert.deepEqual(takeOwnershipRefusal({ ...rep, canChangeOwner: true }), { message: TAKE_OWNERSHIP_REPS_ONLY, code: 'FORBIDDEN' });
    assert.deepEqual(takeOwnershipRefusal({ ...rep, isSalesRepresentative: false }), { message: TAKE_OWNERSHIP_REPS_ONLY, code: 'FORBIDDEN' });
  });

  it('refuses VIP inquiries, closed or cancelled quotations, and records off the Sales path', () => {
    assert.equal(takeOwnershipRefusal({ ...rep, vip: true })?.code, 'INVALID_STATE');
    assert.match(takeOwnershipRefusal({ ...rep, status: 'CLOSED' })?.message ?? '', /closed/);
    assert.match(takeOwnershipRefusal({ ...rep, status: 'CANCELLED' })?.message ?? '', /cancelled/);
    assert.equal(takeOwnershipRefusal({ ...rep, onSalesPath: false })?.code, 'INVALID_STATE');
  });

  it('reads the representative role from the session roles', () => {
    assert.equal(isSalesRepresentative({ roles: ['SALES_REPRESENTATIVE'] }), true);
    assert.equal(isSalesRepresentative({ roles: [], role: 'Sales Representative' }), true);
    assert.equal(isSalesRepresentative({ roles: ['SALES_MANAGER'] }), false);
    assert.equal(isSalesRepresentative(null), false);
  });

  it('tells each Sales manager of the region once, never the one who took it', () => {
    const notices = planTakeOwnershipNotices({
      inquiryId: 'q1',
      label: 'QUO-1 V1',
      customerName: 'Delta Grid',
      regionLabel: 'Local',
      actorUserId: 'rep1',
      actorName: 'Rana Rep',
      managerUserIds: ['m1', 'm1', 'rep1', 'm2'],
      link: '/internal/quotations?inquiry=q1',
    });
    assert.deepEqual(notices.map((n) => n.userAccountId), ['m1', 'm2']);
    assert.equal(notices[0].eventCode, 'SALES_OWNER_TAKEN');
    assert.equal(notices[0].title, 'Rana Rep took QUO-1 V1');
    assert.match(notices[0].message, /Sales owner of QUO-1 V1 for Delta Grid \(Local\)/);
    assert.equal(notices[0].link, '/internal/quotations?inquiry=q1');
  });
});

describe('Sales list parameters (B1)', () => {
  it('accepts the filters the screen sends', () => {
    assert.equal(salesListParamsRefusal({}, false), null);
    assert.equal(salesListParamsRefusal({ dateFrom: '2026-12-01', dateTo: '2026-12-31', transactionType: 'Tender Inquiry', hasAttachments: 'true' }, false), null);
    assert.equal(salesListParamsRefusal({ owner: 'u1' }, true), null);
  });

  it('refuses bad days, a range the wrong way round, unknown types and a bad attachments flag', () => {
    assert.equal(salesListParamsRefusal({ dateFrom: '2026-13-01' }, false)?.code, 'VALIDATION_FAILED');
    assert.match(salesListParamsRefusal({ dateTo: 'yesterday' }, false)?.message ?? '', /Created to/);
    assert.match(salesListParamsRefusal({ dateFrom: '2026-12-10', dateTo: '2026-12-01' }, false)?.message ?? '', /on or before/);
    assert.equal(salesListParamsRefusal({ transactionType: 'Barter' }, false)?.code, 'VALIDATION_FAILED');
    assert.equal(salesListParamsRefusal({ hasAttachments: 'maybe' }, false)?.code, 'VALIDATION_FAILED');
  });

  it('keeps the owner filter for a Sales manager', () => {
    assert.deepEqual(salesListParamsRefusal({ owner: 'u1' }, false), { message: 'Only a Sales manager filters by Sales owner.', code: 'FORBIDDEN' });
  });

  it('offers 25, 50 or 100 rows and the header form\'s transaction types', () => {
    assert.deepEqual([...SALES_LIST_PAGE_SIZES], [25, 50, 100]);
    assert.equal(isSalesListPageSize(50), true);
    assert.equal(isSalesListPageSize(40), false);
    assert.equal(isTransactionType('Sales Quotation'), true);
    assert.deepEqual([...HEADER_FORM_TYPES], ['Customer Request', 'Sales Quotation', 'Tender Inquiry']);
  });
});
