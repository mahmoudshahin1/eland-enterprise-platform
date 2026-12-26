import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ATTACH_REQUEST_BEFORE_SENDING,
  CUSTOMER_REQUEST_IS_EMPTY,
  customerMaySendRequest,
  customerRequestMissing,
  isCustomerRequestFile,
  isCustomerRequestOnPath,
  isOrdinaryQuotation,
  requestMissingForTechnicalOffice,
} from './customerRequest';

const own = { inquiryProcessCode: 'STANDARD_WORKFLOW' };
const bySales = { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES' };
const vip = { inquiryProcessCode: 'VIP_FAST_TRACK' };
const lock = { quotationFlowLock: { inquiryId: 'i1', stage: 'SALES', toStatus: 'NOT_SENT', holderUserId: null, sentOnce: false } };

describe('What an ordinary request needs', () => {
  it('the customer sends a file, or cable lines; neither is refused', () => {
    assert.equal(customerRequestMissing({ lineCount: 0, requestFileCount: 1 }), null);
    assert.equal(customerRequestMissing({ lineCount: 1, requestFileCount: 0 }), null);
    assert.equal(customerRequestMissing({ lineCount: 0, requestFileCount: 0 }), CUSTOMER_REQUEST_IS_EMPTY);
  });

  it('Sales needs a file whatever the lines; a customer who sent lines alone sent their request', () => {
    const missing = (commercialMetadata: unknown, lineCount: number, requestFileCount: number) => requestMissingForTechnicalOffice({ commercialMetadata, lineCount, requestFileCount });
    assert.equal(missing(bySales, 3, 0), ATTACH_REQUEST_BEFORE_SENDING);
    assert.equal(missing(bySales, 0, 1), null);
    assert.equal(missing({ ...own, submittedToSales: true }, 2, 0), null);
    assert.equal(missing({ ...own, submittedToSales: true }, 0, 0), ATTACH_REQUEST_BEFORE_SENDING);
    assert.equal(missing({ ...bySales, submittedToSales: true }, 2, 0), ATTACH_REQUEST_BEFORE_SENDING);
  });

  it("a file the Technical Office or Costing added is not the customer's request", () => {
    assert.deepEqual(['SALES', 'ADMIN', null, undefined, 'TECHNICAL_OFFICE', 'COSTING'].map((uploadedByDepartment) => isCustomerRequestFile({ uploadedByDepartment })), [true, true, true, true, false, false]);
  });

  it('the customer sends their own ordinary draft, once', () => {
    const draft = { status: 'DRAFT', isCurrent: true, commercialMetadata: own };
    assert.equal(customerMaySendRequest(draft), true);
    assert.equal(customerMaySendRequest({ ...draft, commercialMetadata: vip }), false);
    assert.equal(customerMaySendRequest({ ...draft, commercialMetadata: bySales }), false);
    assert.equal(customerMaySendRequest({ ...draft, commercialMetadata: { ...own, submittedToSales: true } }), false);
    assert.equal(customerMaySendRequest({ ...draft, isCurrent: false }), false);
    assert.equal(customerMaySendRequest({ ...draft, status: 'QUOTED' }), false);
  });

  it('on the path: an ordinary customer request with its own lock, never a VIP inquiry; with quotations Sales made it is an ordinary quotation', () => {
    const at = (commercialMetadata: unknown) => ({ id: 'i1', commercialMetadata });
    assert.equal(isCustomerRequestOnPath(at({ ...own, ...lock })), true);
    assert.equal(isCustomerRequestOnPath(at(own)), false);
    assert.equal(isCustomerRequestOnPath(at({ ...vip, ...lock })), false);
    assert.equal(isCustomerRequestOnPath(at({ ...bySales, ...lock })), false);
    assert.deepEqual([at({ ...own, ...lock }), at(bySales), at(own), at({ ...vip, ...lock }), null].map(isOrdinaryQuotation), [true, true, false, false, false]);
  });
});
