/**
 * B3 inside the write transaction, without a database: a Change owner that lands between the first owner check and
 * the write (Price, Issue, Create Sales Order) is seen by the re-check through the transaction, so the removed owner
 * is refused (403) and the new owner goes on. A fake transaction records the order of its calls: the versions are
 * locked (as Change owner locks them) before the owners are read again. Also: the V2 quotation read names the exact
 * inquiry version, else the newest version with that number.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Prisma } from '@prisma/client';
import { DomainError } from '../platform/errors/domainError';
import { SALES_OWNER_CHANGE_KEY } from '../domain/quotationSalesOwner';
import {
  SalesOfferOwnerError,
  assertSalesOfferOwnerDomainInTx,
  assertSalesOfferOwnerInTx,
  assertSalesOfferOwnerOfInquiryDomainInTx,
  findSalesOfferInquiry,
  salesOfferOwnerRefusalInTx,
  salesOfferOwnerViewFor,
  type SalesOfferInquiryReader,
  type SalesOfferOwnerInquiry,
} from './salesOfferOwnerGuard';
import { lockQuotationForSalesIssue, lockQuotationForSalesPrice } from './salesPricingApproval';
import type { RequestActor } from './auth';

const oldOwner: RequestActor = { id: 'rep-old', name: 'Old Owner', roles: ['SALES_REPRESENTATIVE'] };
const newOwner: RequestActor = { id: 'rep-new', name: 'New Owner', roles: ['SALES_REPRESENTATIVE'] };
const manager: RequestActor = { id: 'mgr', name: 'Manager', roles: ['SALES_MANAGER'] };

const SALES_META = { inquiryProcessSource: 'CREATED_BY_SALES' };
const salesInquiry: SalesOfferOwnerInquiry = { id: 'inq-1', inquiryNumber: 'QUO26-00040', customerId: 'cust', commercialMetadata: SALES_META };
const vipInquiry: SalesOfferOwnerInquiry = { id: 'inq-v', inquiryNumber: 'INQ-26-00041', customerId: 'cust', commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK' } };

/** A quotation row as the Price / Issue write locks read it again (nothing changed since the step read it). */
const quotationRow = {
  id: 'q-1',
  quotationNumber: 'QUO26-00040',
  versionNo: 1,
  commercialApprovalStatus: null,
  issuedAt: null,
  commercialPricingStatus: 'PRICING_APPROVED',
  quotationApprovedAt: new Date('2026-12-20T00:00:00Z'),
  quotationApprovedBy: 'mgr',
  sellingPrice: '100',
  lines: [],
};

/**
 * A transaction in which Change owner has already committed: the current version records the new owner. `calls`
 * keeps what was asked, in order ('lock-quotation', 'lock-versions', 'read-versions').
 */
function txAfterChangeOwner(opts: { ownerNow?: string; inquiryExists?: boolean; meta?: Record<string, unknown> } = {}) {
  const calls: string[] = [];
  const ownerNow = opts.ownerNow ?? 'rep-new';
  const change = { userId: ownerNow, at: '2026-12-20T10:00:00Z', byUserId: 'mgr', byName: 'Manager', previousUserId: 'rep-old' };
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join('?');
      calls.push(sql.includes('"CommercialQuotation"') ? 'lock-quotation' : 'lock-versions');
      if (sql.includes('"CommercialInquiry"')) assert.match(sql, /ORDER BY id FOR UPDATE/);
      return [];
    },
    commercialQuotation: { findUnique: async () => quotationRow },
    commercialInquiry: {
      findUnique: async () =>
        opts.inquiryExists === false
          ? null
          : { id: 'inq-1', inquiryNumber: 'QUO26-00040', inquiryGroupKey: null, customerId: 'cust', commercialMetadata: opts.meta ?? SALES_META },
      findMany: async () => {
        calls.push('read-versions');
        return [
          {
            id: 'inq-1',
            versionNo: 1,
            salesAssigneeUserId: ownerNow,
            createdBy: null,
            commercialMetadata: { ...SALES_META, [SALES_OWNER_CHANGE_KEY]: change },
          },
        ];
      },
    },
  } as unknown as Prisma.TransactionClient;
  return { tx, calls };
}

describe('B3: the owner checked again inside the write transaction', () => {
  it('the owner replaced in between is refused; the new owner goes on; the versions are locked before they are read', async () => {
    const { tx, calls } = txAfterChangeOwner();
    const refused = await salesOfferOwnerRefusalInTx(tx, { inquiry: salesInquiry, actor: oldOwner, step: 'PRICE' });
    assert.equal(refused, "Only the quotation's Sales owner or a Sales manager can price the offer.");
    assert.deepEqual(calls, ['lock-versions', 'read-versions']);
    assert.equal(await salesOfferOwnerRefusalInTx(txAfterChangeOwner().tx, { inquiry: salesInquiry, actor: newOwner, step: 'PRICE' }), null);
  });

  it('as a 403 (FORBIDDEN) for Price and Issue, and as UNAUTHORIZED (403 on the Sales Order routes) for Create Sales Order', async () => {
    await assert.rejects(assertSalesOfferOwnerInTx(txAfterChangeOwner().tx, { inquiry: salesInquiry, actor: oldOwner, step: 'ISSUE' }), (err: unknown) => {
      assert.ok(err instanceof SalesOfferOwnerError);
      assert.equal(err.statusCode, 403);
      assert.match(err.message, /can issue the offer/);
      return true;
    });
    await assert.rejects(
      assertSalesOfferOwnerDomainInTx(txAfterChangeOwner().tx, { inquiry: salesInquiry, actor: oldOwner, step: 'CREATE_SALES_ORDER' }),
      (err: unknown) => {
        assert.ok(err instanceof DomainError);
        assert.equal(err.code, 'UNAUTHORIZED');
        assert.deepEqual(err.details, { reason: 'NOT_SALES_OWNER' });
        return true;
      }
    );
    await assertSalesOfferOwnerDomainInTx(txAfterChangeOwner().tx, { inquiry: salesInquiry, actor: newOwner, step: 'CREATE_SALES_ORDER' });
  });

  it('a Sales manager and an Eland (VIP) inquiry: nothing locked or read; a vanished version or no id: refused (fail closed)', async () => {
    for (const [inquiry, actor] of [
      [salesInquiry, manager],
      [vipInquiry, oldOwner],
    ] as const) {
      const { tx, calls } = txAfterChangeOwner();
      assert.equal(await salesOfferOwnerRefusalInTx(tx, { inquiry, actor, step: 'PRICE' }), null);
      assert.deepEqual(calls, []);
    }
    const gone = txAfterChangeOwner({ inquiryExists: false, ownerNow: 'rep-old' });
    assert.match(String(await salesOfferOwnerRefusalInTx(gone.tx, { inquiry: salesInquiry, actor: oldOwner, step: 'PRICE' })), /can price the offer/);
    const noId = txAfterChangeOwner();
    assert.match(String(await salesOfferOwnerRefusalInTx(noId.tx, { inquiry: salesInquiry, actor: { roles: ['SALES_MANAGER'] }, step: 'ISSUE' })), /Sign in again/);
  });

  it('the Price write lock: quotation row first, then the versions; the replaced owner gets 403, the new owner the locked row', async () => {
    const { tx, calls } = txAfterChangeOwner();
    await assert.rejects(lockQuotationForSalesPrice(tx, quotationRow, { inquiry: salesInquiry, actor: oldOwner }), (err: unknown) => {
      assert.ok(err instanceof SalesOfferOwnerError);
      assert.equal(err.statusCode, 403);
      return true;
    });
    assert.deepEqual(calls, ['lock-quotation', 'lock-versions', 'read-versions']);
    const ok = await lockQuotationForSalesPrice(txAfterChangeOwner().tx, quotationRow, { inquiry: salesInquiry, actor: newOwner });
    assert.equal(ok.id, 'q-1');
    // null: no owner re-check (the VIP bypass); only the row lock.
    const bypass = txAfterChangeOwner();
    await lockQuotationForSalesPrice(bypass.tx, quotationRow, null);
    assert.deepEqual(bypass.calls, ['lock-quotation']);
  });

  it('the Issue write lock: the replaced owner gets 403, the new owner the locked row', async () => {
    const { tx, calls } = txAfterChangeOwner();
    await assert.rejects(lockQuotationForSalesIssue(tx, quotationRow, { inquiry: salesInquiry, actor: oldOwner }), /can issue the offer/);
    assert.deepEqual(calls, ['lock-quotation', 'lock-versions', 'read-versions']);
    assert.equal((await lockQuotationForSalesIssue(txAfterChangeOwner().tx, quotationRow, { inquiry: salesInquiry, actor: newOwner })).id, 'q-1');
  });
});

describe('B3: the legacy Sales Order transactions re-check the owner by inquiry id', () => {
  it('the replaced owner: UNAUTHORIZED (403), the versions locked first; the new owner and a Sales manager go on', async () => {
    const { tx, calls } = txAfterChangeOwner();
    await assert.rejects(assertSalesOfferOwnerOfInquiryDomainInTx(tx, 'inq-1', oldOwner, 'CREATE_SALES_ORDER'), (err: unknown) => {
      assert.ok(err instanceof DomainError);
      assert.equal(err.code, 'UNAUTHORIZED');
      assert.deepEqual(err.details, { reason: 'NOT_SALES_OWNER' });
      assert.match(err.message, /can create the Sales Order/);
      return true;
    });
    assert.deepEqual(calls, ['lock-versions', 'read-versions']);
    await assertSalesOfferOwnerOfInquiryDomainInTx(txAfterChangeOwner().tx, 'inq-1', newOwner, 'CREATE_SALES_ORDER');
    await assertSalesOfferOwnerOfInquiryDomainInTx(txAfterChangeOwner().tx, 'inq-1', manager, 'CREATE_SALES_ORDER');
  });

  it('an Eland (VIP) inquiry is not covered (nothing locked); an unknown inquiry is left to the service', async () => {
    const vip = txAfterChangeOwner({ meta: { inquiryProcessCode: 'VIP_FAST_TRACK' } });
    await assertSalesOfferOwnerOfInquiryDomainInTx(vip.tx, 'inq-1', oldOwner, 'CREATE_SALES_ORDER');
    assert.deepEqual(vip.calls, []);
    const gone = txAfterChangeOwner({ inquiryExists: false });
    await assertSalesOfferOwnerOfInquiryDomainInTx(gone.tx, 'missing', oldOwner, 'CREATE_SALES_ORDER');
    assert.deepEqual(gone.calls, []);
  });
});

describe('B3: the V2 quotation read names the exact version, else the newest version of that number', () => {
  type Row = SalesOfferOwnerInquiry & { versionNo: number };
  const rows: Row[] = [
    { id: 'inq-v1', inquiryNumber: 'QUO26-00050', customerId: 'cust', commercialMetadata: SALES_META, versionNo: 1 },
    { id: 'inq-v3', inquiryNumber: 'QUO26-00050', customerId: 'cust', commercialMetadata: SALES_META, versionNo: 3 },
    { id: 'inq-v2', inquiryNumber: 'QUO26-00050', customerId: 'cust', commercialMetadata: SALES_META, versionNo: 2 },
  ];
  function reader(asked: unknown[] = []): SalesOfferInquiryReader {
    return {
      commercialInquiry: {
        findUnique: async (args: { where: { id: string } }) => {
          asked.push(['findUnique', args.where]);
          return rows.find((r) => r.id === args.where.id) ?? null;
        },
        findFirst: async (args: { where: { inquiryNumber: string }; orderBy: { versionNo: 'desc' } }) => {
          asked.push(['findFirst', args.where, args.orderBy]);
          const matching = rows.filter((r) => r.inquiryNumber === args.where.inquiryNumber).sort((a, b) => b.versionNo - a.versionNo);
          return matching[0] ?? null;
        },
      },
    } as unknown as SalesOfferInquiryReader;
  }

  it('an id names that version (no number lookup); a number names its newest version', async () => {
    const asked: unknown[] = [];
    assert.equal((await findSalesOfferInquiry(reader(asked), 'inq-v1'))?.id, 'inq-v1');
    assert.deepEqual(asked, [['findUnique', { id: 'inq-v1' }]]);
    const byNumber: unknown[] = [];
    assert.equal((await findSalesOfferInquiry(reader(byNumber), 'QUO26-00050'))?.id, 'inq-v3');
    assert.deepEqual(byNumber[1], ['findFirst', { inquiryNumber: 'QUO26-00050' }, { versionNo: 'desc' }]);
    assert.equal(await findSalesOfferInquiry(reader(), 'NOPE'), null);
  });

  it('salesOfferOwnerViewFor reads the owners of the version it named; no database: not covered', async () => {
    const seen: string[] = [];
    const view = await salesOfferOwnerViewFor('QUO26-00050', oldOwner, reader(), async (inquiry) => {
      seen.push(inquiry.id);
      return ['rep-old'];
    });
    assert.deepEqual(view, { applies: true, canAct: true, refusedReason: null });
    assert.deepEqual(seen, ['inq-v3']);
    assert.deepEqual(await salesOfferOwnerViewFor('QUO26-00050', oldOwner, null), { applies: false, canAct: true, refusedReason: null });
  });
});
