/**
 * B2: the rules for Sales recording the customer's reply on the customer's behalf, and Close as lost (pure).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CUSTOMER_REPLY_ON_BEHALF_KEY,
  CUSTOMER_REPLY_REFUSED,
  cairoToday,
  closeAsLostRefusal,
  customerReplyRefusal,
  customerReplyStateRefusal,
  customerReplySummary,
  customerReplyFileMime,
  customerReplyFileRefusal,
  CUSTOMER_REPLY_FILE_ACCEPT,
  isVipCustomerOnPortal,
  offerAlreadyAnswered,
  lostReasonFor,
  onBehalfDecidedBy,
  parseCustomerReplyInput,
  readCustomerReplyRecord,
  replyRecordMatchesDecision,
  seesCustomerReplyLoadError,
} from './customerDecisionOnBehalf';

const TODAY = '2026-12-19';

describe('customer reply input', () => {
  it('Accepted needs a date, not after today; the PO / reference number is optional (owner decision, 26 Dec: Sales does not wait for the customer)', () => {
    assert.deepEqual(parseCustomerReplyInput({ decision: 'ACCEPT', customerReference: ' PO-4500 ', customerDecisionDate: '2026-12-18' }, TODAY), {
      ok: true,
      value: { decision: 'ACCEPT', customerReference: 'PO-4500', customerDecisionDate: '2026-12-18', reason: null },
    });
    const refused = (body: Record<string, unknown>) => {
      const r = parseCustomerReplyInput({ decision: 'ACCEPT', ...body }, TODAY);
      return r.ok === false ? r.message : null;
    };
    assert.deepEqual(parseCustomerReplyInput({ decision: 'ACCEPT', customerReference: ' ', customerDecisionDate: '2026-12-18' }, TODAY), {
      ok: true,
      value: { decision: 'ACCEPT', customerReference: null, customerDecisionDate: '2026-12-18', reason: null },
    });
    assert.match(refused({ customerReference: 'PO-1' }) ?? '', /date of the PO/);
    assert.match(refused({ customerReference: 'PO-1', customerDecisionDate: '18/12/2026' }) ?? '', /YYYY-MM-DD/);
    assert.match(refused({ customerReference: 'PO-1', customerDecisionDate: '2026-02-30' }) ?? '', /YYYY-MM-DD/);
    assert.match(refused({ customerReference: 'PO-1', customerDecisionDate: '2026-12-20' }) ?? '', /future/);
    assert.match(refused({ customerReference: 'x'.repeat(101), customerDecisionDate: '2026-12-18' }) ?? '', /under 100/);
    assert.equal(refused({ customerReference: 'PO-1', customerDecisionDate: TODAY }), null, 'today is allowed');
  });

  it('Rejected needs a reason; Clarification needs what the customer asks; an unknown decision is refused', () => {
    assert.deepEqual(parseCustomerReplyInput({ decision: 'REJECT', reason: ' Price too high ' }, TODAY), {
      ok: true,
      value: { decision: 'REJECT', customerReference: null, customerDecisionDate: null, reason: 'Price too high' },
    });
    const reject = parseCustomerReplyInput({ decision: 'REJECT', reason: '  ' }, TODAY);
    assert.equal(reject.ok, false);
    assert.match(reject.ok === false ? reject.message : '', /reason the customer gave/);
    const clarify = parseCustomerReplyInput({ decision: 'CLARIFICATION' }, TODAY);
    assert.match(clarify.ok === false ? clarify.message : '', /what the customer asks/);
    const unknown = parseCustomerReplyInput({ decision: 'MAYBE' }, TODAY);
    assert.match(unknown.ok === false ? unknown.message : '', /Accepted, Rejected or Clarification/);
    assert.equal(parseCustomerReplyInput(null, TODAY).ok, false);
    // A reject keeps no PO even when one was sent.
    const withPo = parseCustomerReplyInput({ decision: 'REJECT', reason: 'No budget', customerReference: 'PO-9' }, TODAY);
    assert.equal(withPo.ok && withPo.value.customerReference, null);
  });

  it('cairoToday is the Cairo date (UTC+2), not the UTC date', () => {
    assert.equal(cairoToday(new Date('2026-12-18T23:30:00Z')), '2026-12-19');
    assert.equal(cairoToday(new Date('2026-12-19T10:00:00Z')), '2026-12-19');
  });
});

describe('who records the customer reply', () => {
  const base = { isSalesQuotation: true, customerResolved: true, vipCustomerOnPortal: false, isSalesOwner: true, isSalesManager: false };

  it('the Sales owner or a Sales manager, on a Sales quotation', () => {
    assert.equal(customerReplyRefusal(base), null);
    assert.equal(customerReplyRefusal({ ...base, isSalesOwner: false, isSalesManager: true }), null);
    assert.equal(customerReplyRefusal({ ...base, isSalesOwner: false }), CUSTOMER_REPLY_REFUSED.NOT_OWNER);
  });

  it('never on a customer’s own (Eland / VIP) inquiry, nor for a VIP customer on the portal; an ordinary customer on the portal does not stop Sales (owner decision, 26 Dec)', () => {
    assert.equal(customerReplyRefusal({ ...base, isSalesQuotation: false, isSalesManager: true }), CUSTOMER_REPLY_REFUSED.NOT_SALES_QUOTATION);
    assert.equal(customerReplyRefusal({ ...base, vipCustomerOnPortal: true, isSalesManager: true }), CUSTOMER_REPLY_REFUSED.ON_PORTAL);
    assert.equal(CUSTOMER_REPLY_REFUSED.ON_PORTAL, 'This customer is on the portal and records their decision there.');
    assert.equal(isVipCustomerOnPortal({ isVipCustomer: true, activePortalUsers: 1 }), true, 'a VIP customer with a portal user decides there');
    assert.equal(isVipCustomerOnPortal({ isVipCustomer: false, activePortalUsers: 1 }), false, 'an ordinary customer does not');
    assert.equal(isVipCustomerOnPortal({ isVipCustomer: true, activePortalUsers: 0 }), false, 'a customer not on the portal replies to Sales');
  });

  it('fails closed when the quotation’s customer does not resolve to a customer record', () => {
    assert.equal(customerReplyRefusal({ ...base, customerResolved: false, isSalesManager: true }), CUSTOMER_REPLY_REFUSED.NO_CUSTOMER);
    assert.match(CUSTOMER_REPLY_REFUSED.NO_CUSTOMER, /not linked to a customer record/);
    assert.equal(customerReplyRefusal({ ...base, isSalesQuotation: false, customerResolved: false }), CUSTOMER_REPLY_REFUSED.NOT_SALES_QUOTATION, 'a customer’s own inquiry keeps its own message');
  });

  it('the Sales owner and Sales managers are told when the reply could not be loaded', () => {
    const roles = (...r: string[]) => new Set(r);
    assert.equal(seesCustomerReplyLoadError({ userId: 'u1', salesOwnerUserId: 'u1', roles: roles('SALES_REPRESENTATIVE') }), true);
    assert.equal(seesCustomerReplyLoadError({ userId: 'u2', salesOwnerUserId: 'u1', roles: roles('SALES_MANAGER') }), true);
    assert.equal(seesCustomerReplyLoadError({ userId: 'u2', salesOwnerUserId: 'u1', roles: roles('SALES_REPRESENTATIVE') }), false);
    assert.equal(seesCustomerReplyLoadError({ userId: null, salesOwnerUserId: null, roles: roles('SALES_REPRESENTATIVE') }), false);
  });

  it('only on the current version, once the offer is issued, until a final decision', () => {
    const open = { isCurrent: true, issued: true, decision: null };
    assert.equal(customerReplyStateRefusal(open), null);
    assert.equal(customerReplyStateRefusal({ ...open, decision: 'CLARIFICATION' }), null, 'a clarification is followed by the final reply');
    assert.match(customerReplyStateRefusal({ ...open, isCurrent: false }) ?? '', /earlier version/);
    assert.match(customerReplyStateRefusal({ ...open, issued: false }) ?? '', /Issue the offer/);
    assert.match(customerReplyStateRefusal({ ...open, decision: 'ACCEPT' }) ?? '', /already recorded \(Accepted\)/);
    assert.match(customerReplyStateRefusal({ ...open, decision: 'REJECT' }) ?? '', /already recorded \(Rejected\)/);
  });
});

describe('two answers to one offer', () => {
  it('the later one is told the offer is already answered, and how', () => {
    assert.equal(offerAlreadyAnswered('ACCEPT'), 'This offer is already answered (Accepted). Reload the page to see the answer.');
    assert.equal(offerAlreadyAnswered('REJECT'), 'This offer is already answered (Rejected). Reload the page to see the answer.');
    assert.equal(offerAlreadyAnswered(null), 'This offer is already answered. Reload the page to see the answer.');
  });
});

describe('Close as lost', () => {
  const base = { isSalesQuotation: true, isSalesOwner: true, isSalesManager: false, decision: 'REJECT', salesOutcome: null };
  it('after the customer rejected, once, by the owner or a Sales manager', () => {
    assert.equal(closeAsLostRefusal(base), null);
    assert.equal(closeAsLostRefusal({ ...base, isSalesOwner: false, isSalesManager: true }), null);
    assert.match(closeAsLostRefusal({ ...base, isSalesOwner: false }) ?? '', /Sales owner or a Sales manager/);
    assert.match(closeAsLostRefusal({ ...base, decision: 'CLARIFICATION' }) ?? '', /customer rejected/);
    assert.match(closeAsLostRefusal({ ...base, decision: null }) ?? '', /customer rejected/);
    assert.match(closeAsLostRefusal({ ...base, salesOutcome: 'LOST' }) ?? '', /already closed/);
    assert.match(closeAsLostRefusal({ ...base, isSalesQuotation: false }) ?? '', /Only a Sales quotation/);
  });

  it('the reason: what Sales entered, else the customer’s; never empty, at most 2000 characters', () => {
    assert.deepEqual(lostReasonFor(' Lost on price ', 'Too high'), { ok: true, reason: 'Lost on price' });
    assert.deepEqual(lostReasonFor('', ' Too high '), { ok: true, reason: 'Too high' });
    assert.deepEqual(lostReasonFor(undefined, null), { ok: false, message: 'Enter the reason the quotation was lost.' });
    assert.deepEqual(lostReasonFor('x'.repeat(2000), null), { ok: true, reason: 'x'.repeat(2000) });
    assert.deepEqual(lostReasonFor('x'.repeat(2001), null), { ok: false, message: 'Keep the reason under 2000 characters.' });
  });
});

describe('the customer’s written acceptance (attachment)', () => {
  it('allows PDF, pictures, Word, Excel and e-mails up to 8 MB; the type comes from the extension', () => {
    assert.equal(CUSTOMER_REPLY_FILE_ACCEPT, '.pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx,.msg,.eml');
    for (const name of ['po.pdf', 'scan.PNG', 'a.jpg', 'a.jpeg', 'a.doc', 'a.docx', 'a.xls', 'a.xlsx', 'mail.msg', 'mail.eml']) {
      assert.equal(customerReplyFileRefusal({ fileName: name, byteSize: 10 }), null, name);
    }
    assert.match(customerReplyFileRefusal({ fileName: 'run.exe', byteSize: 10 }) ?? '', /Attach a PDF/);
    assert.match(customerReplyFileRefusal({ fileName: 'noext', byteSize: 10 }) ?? '', /Attach a PDF/);
    assert.match(customerReplyFileRefusal({ fileName: 'a.pdf', byteSize: 0 }) ?? '', /empty/);
    assert.equal(customerReplyFileRefusal({ fileName: 'a.pdf', byteSize: 8 * 1024 * 1024 }), null);
    assert.match(customerReplyFileRefusal({ fileName: 'a.pdf', byteSize: 8 * 1024 * 1024 + 1 }) ?? '', /larger than 8 MB/);
    assert.equal(customerReplyFileMime('PO.PDF'), 'application/pdf');
    assert.equal(customerReplyFileMime('mail.eml'), 'message/rfc822');
    assert.equal(customerReplyFileMime('run.exe'), null);
  });
});

describe('the record Sales keeps', () => {
  it('reads back what was written, and says who recorded it on the customer’s behalf', () => {
    const record = {
      decision: 'ACCEPT',
      customerReference: 'PO-4500',
      customerDecisionDate: '2026-12-18',
      reason: null,
      recordedByUserId: 'u1',
      recordedByName: 'Sara Sales',
      recordedAt: '2026-12-19T08:00:00.000Z',
      attachmentId: 'att1',
      attachmentName: 'po.pdf',
    };
    assert.deepEqual(readCustomerReplyRecord({ [CUSTOMER_REPLY_ON_BEHALF_KEY]: record, other: 1 }), record);
    assert.equal(readCustomerReplyRecord({}), null);
    assert.equal(readCustomerReplyRecord(null), null);
    assert.equal(readCustomerReplyRecord({ [CUSTOMER_REPLY_ON_BEHALF_KEY]: { decision: 'WHAT' } }), null);
    const at = '2026-12-19T08:00:00.000Z';
    assert.equal(replyRecordMatchesDecision(record, { decision: 'ACCEPT', at }), true);
    assert.equal(replyRecordMatchesDecision(record, { decision: 'ACCEPT', at: '2026-12-19T09:00:00.000Z' }), false, 'a later decision on the portal');
    assert.equal(replyRecordMatchesDecision(record, { decision: 'REJECT', at }), false);
    assert.equal(replyRecordMatchesDecision(record, { decision: 'ACCEPT', at: null }), false);
    assert.equal(replyRecordMatchesDecision(null, { decision: 'ACCEPT', at }), false);
    assert.equal(onBehalfDecidedBy('Sara Sales'), 'Sara Sales (on behalf of the customer)');
    assert.equal(
      customerReplySummary(record as Parameters<typeof customerReplySummary>[0]),
      'Customer reply: Accepted · PO / reference PO-4500 · dated 2026-12-18. Recorded by Sara Sales on behalf of the customer.'
    );
    assert.equal(
      customerReplySummary({ decision: 'REJECT', customerReference: null, customerDecisionDate: null, reason: 'Price too high', recordedByName: 'Mona' }),
      'Customer reply: Rejected · Price too high. Recorded by Mona on behalf of the customer.'
    );
  });
});
