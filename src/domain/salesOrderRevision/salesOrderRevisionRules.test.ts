import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  AMENDMENT_REASON_MAX, SALES_ORDER_HEADER_FIELDS, amendmentApprovalRefusal, amendmentPrepareRefusal, compareRevisionContent, readHeaderSnapshot, readLineSnapshot, revisionLabel,
} from './salesOrderRevisionRules';

const header = (over: Record<string, unknown> = {}) => readHeaderSnapshot({ salesOrderNumber: 'SO-001', customerName: 'Acme', currency: 'USD', quotationId: 'q1', requestedDeliveryDate: '2026-12-30T00:00:00.000Z', ...over });
const line = (n: number, over: Record<string, unknown> = {}) => readLineSnapshot({ lineNumber: n, materialNumber: 'CBL-1', itemDescription: `Cable ${n}`, quantity: '10.000000000000', quantityUom: 'KM', unitPrice: 100, ...over });

describe('R13-10B Sales Order revision rules (pure)', () => {
  it('labels a revision "SO-001 Rev.0"; the number never changes', () => {
    assert.equal(revisionLabel('SO-001', 0), 'SO-001 Rev.0');
    assert.equal(revisionLabel('SO-001', 2), 'SO-001 Rev.2');
  });

  it('a changed quantity and price are the line differences; the database\'s trailing zeros and a date\'s time are no difference', () => {
    const rev0 = { header: header(), lines: [line(1), line(2)] };
    const rev1 = { header: header({ requestedDeliveryDate: '2026-12-30' }), lines: [line(1, { quantity: 12.5, unitPrice: '95.0000' }), line(2)] };
    const diff = compareRevisionContent(rev0, rev1);
    assert.deepEqual(diff.map((d) => [d.scope, d.lineNumber, d.key, d.from, d.to]), [['LINE', 1, 'quantity', 10, 12.5], ['LINE', 1, 'unitPrice', 100, 95]]);
  });

  it('an added line, a removed line and a header change are listed', () => {
    const a = { header: header(), lines: [line(1), line(2)] };
    const b = { header: header({ currency: 'EUR' }), lines: [line(1), line(3)] };
    const diff = compareRevisionContent(a, b);
    assert.deepEqual(diff.map((d) => [d.scope, d.lineNumber, d.kind, d.key]), [['HEADER', null, 'CHANGED', 'currency'], ['LINE', 2, 'REMOVED', 'line'], ['LINE', 3, 'ADDED', 'line']]);
  });

  it('two equal revisions have no difference', () => {
    assert.deepEqual(compareRevisionContent({ header: header(), lines: [line(1)] }, { header: header(), lines: [line(1)] }), []);
  });

  it('a cancelled or superseded order takes no amendment; others do', () => {
    assert.match(amendmentPrepareRefusal({ orderStatus: 'CANCELLED' }) ?? '', /cancelled/);
    assert.match(amendmentPrepareRefusal({ orderStatus: 'SUPERSEDED' }) ?? '', /superseded/);
    assert.equal(amendmentPrepareRefusal({ orderStatus: 'CONFIRMED' }), null);
    assert.equal(amendmentPrepareRefusal({ orderStatus: 'DRAFT' }), null);
  });

  it('approval: refused for a decided amendment, a cancelled order, an order sent to the ERP, a quotation that is no longer the accepted one, and no or too long a reason', () => {
    const ok = { amendmentStatus: 'PENDING_APPROVAL', orderStatus: 'CONFIRMED', integrationStatus: 'NOT_SENT', quotationStillAccepted: true, reason: 'Customer revised the quantities' };
    assert.equal(amendmentApprovalRefusal(ok), null);
    assert.equal(amendmentApprovalRefusal({ ...ok, amendmentStatus: 'APPROVED' })?.code, 'NOT_PENDING');
    assert.equal(amendmentApprovalRefusal({ ...ok, amendmentStatus: 'SUPERSEDED' })?.code, 'NOT_PENDING');
    assert.equal(amendmentApprovalRefusal({ ...ok, orderStatus: 'CANCELLED' })?.code, 'ORDER_CANCELLED');
    assert.equal(amendmentApprovalRefusal({ ...ok, integrationStatus: 'SENT' })?.code, 'ORDER_SENT_TO_ERP');
    assert.equal(amendmentApprovalRefusal({ ...ok, quotationStillAccepted: false })?.code, 'QUOTATION_NOT_CURRENT');
    assert.equal(amendmentApprovalRefusal({ ...ok, reason: '   ' })?.code, 'REASON_REQUIRED');
    assert.equal(amendmentApprovalRefusal({ ...ok, reason: 'x'.repeat(AMENDMENT_REASON_MAX + 1) })?.code, 'REASON_TOO_LONG');
  });

  it('the header field list is the one the database keeps (the migration\'s snapshot function names every key and no other)', () => {
    const sql = fs.readFileSync(path.join(process.cwd(), 'prisma/migrations/20261226100000_r13_sales_order_revisions/migration.sql'), 'utf8');
    const fn = sql.slice(sql.indexOf('CREATE FUNCTION r13_so_header_snapshot'), sql.indexOf('-- Writes Rev.0'));
    const keys = [...fn.matchAll(/'([A-Za-z]+)', o\./g)].map((m) => m[1]);
    assert.deepEqual([...keys].sort(), SALES_ORDER_HEADER_FIELDS.map((f) => f.key).sort());
  });
});
