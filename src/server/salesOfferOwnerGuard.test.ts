/**
 * B3 on the server without a database: the guard every entry point calls (V2 Create draft / Price / Issue, the
 * legacy Price and legacy create, the workbench's Generate / Send through the V2 functions, both Create Sales Order
 * routes and the legacy commitment paths), with a fake owners loader. The Create Sales Order service and its route
 * are run end to end with stubbed collaborators.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { DomainError } from '../platform/errors/domainError';
import { FLOW_LOCK_META_KEY } from '../domain/quotationFlow';
import { SALES_OFFER_OWNER_ONLY, type SalesOfferOwnerStep } from '../domain/salesOfferOwnerRule';
import {
  SalesOfferOwnerError,
  assertSalesOfferOwner,
  assertSalesOfferOwnerDomain,
  salesOfferOwnerRefusalFor,
  salesOfferOwnerView,
  salesOrderOwnerCheck,
  type SalesOfferOwnerInquiry,
  type SalesOwnerIdsLoader,
} from './salesOfferOwnerGuard';
import { createSalesOrderForInquiry, type CreationTarget, type SalesOrderCreationDeps } from './salesOrderCreationService';
import { createSalesOrderRouter } from './salesOrderCreationRoutes';
import { legacyQuotationPriceErrorResponse } from './legacyQuotationPriceErrors';
import type { RequestActor } from './auth';

const owner: RequestActor = { id: 'rep-owner', name: 'Mai Owner', roles: ['SALES_REPRESENTATIVE'] };
const otherRep: RequestActor = { id: 'rep-other', name: 'Ahmed Other', roles: ['SALES_REPRESENTATIVE'] };
const manager: RequestActor = { id: 'mgr', name: 'Tamer Manager', roles: ['SALES_MANAGER'] };
const admin: RequestActor = { id: 'adm', name: 'Admin', roles: ['SYSTEM_ADMINISTRATOR'] };
const costing: RequestActor = { id: 'cost', name: 'Costing', roles: ['COSTING_MANAGER'] };

const salesQuotation: SalesOfferOwnerInquiry = {
  id: 'inq-s',
  inquiryNumber: 'QUO26-00010',
  customerId: 'cust',
  commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' },
};
/** A customer's inquiry Sales copied and sent on the Technical Office path: a Sales quotation for the rule (as D2). */
const sentOnPath: SalesOfferOwnerInquiry = {
  id: 'inq-p',
  inquiryNumber: 'INQ-26-00011',
  customerId: 'cust',
  commercialMetadata: { [FLOW_LOCK_META_KEY]: { inquiryId: 'inq-p', stage: 'SALES', toStatus: 'RELEASED', sentOnce: true } },
};
const vipInquiry: SalesOfferOwnerInquiry = { id: 'inq-v', inquiryNumber: 'INQ-26-00012', customerId: 'cust', commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK' } };
const customerInquiry: SalesOfferOwnerInquiry = { id: 'inq-c', inquiryNumber: 'INQ-26-00013', customerId: 'cust', commercialMetadata: {} };

/** A fake owners loader: the owner of every quotation is rep-owner; it counts its reads. */
function ownersLoader(ownerIds: string[] = ['rep-owner']) {
  const reads: string[] = [];
  const load: SalesOwnerIdsLoader = async (inquiry) => {
    reads.push(inquiry.id);
    return ownerIds;
  };
  return { load, reads };
}

const STEPS: SalesOfferOwnerStep[] = ['CREATE_DRAFT', 'PRICE', 'ISSUE', 'CREATE_SALES_ORDER'];

describe('B3 guard: which records, which people', () => {
  it('the owner takes Create draft, Price, Issue and Create Sales Order on a Sales quotation', async () => {
    const { load } = ownersLoader();
    for (const inquiry of [salesQuotation, sentOnPath]) {
      for (const step of STEPS) assert.equal(await salesOfferOwnerRefusalFor(inquiry, owner, step, load), null, `${inquiry.id} ${step}`);
    }
  });

  it('a Sales representative who is not the owner is refused each of the four steps (403, FORBIDDEN)', async () => {
    const { load } = ownersLoader();
    for (const step of STEPS) {
      await assert.rejects(assertSalesOfferOwner(salesQuotation, otherRep, step, load), (err: unknown) => {
        assert.ok(err instanceof SalesOfferOwnerError);
        assert.equal(err.code, 'FORBIDDEN');
        assert.equal(err.statusCode, 403);
        assert.match(err.message, /^Only the quotation's Sales owner or a Sales manager can /);
        return true;
      });
    }
    // Anyone else who is not a Sales manager, too.
    await assert.rejects(assertSalesOfferOwner(salesQuotation, costing, 'PRICE', load), SalesOfferOwnerError);
  });

  it('keeps the existing Sales manager (and administrator) exception, without reading the owners', async () => {
    const { load, reads } = ownersLoader([]);
    for (const step of STEPS) {
      await assertSalesOfferOwner(salesQuotation, manager, step, load);
      await assertSalesOfferOwner(sentOnPath, admin, step, load);
    }
    assert.deepEqual(reads, [], 'no owners read for an exception');
  });

  it('an Eland (VIP) inquiry and a customer inquiry never sent on the path are not covered (nothing read)', async () => {
    const { load, reads } = ownersLoader([]);
    for (const step of STEPS) {
      assert.equal(await salesOfferOwnerRefusalFor(vipInquiry, otherRep, step, load), null);
      assert.equal(await salesOfferOwnerRefusalFor(customerInquiry, costing, step, load), null);
      await assertSalesOfferOwner(vipInquiry, { roles: ['SALES_REPRESENTATIVE'] }, step, load);
    }
    assert.deepEqual(reads, []);
  });

  it('fails closed: no id is refused even for a Sales manager; a quotation with no owner refuses a representative', async () => {
    const { load } = ownersLoader([]);
    assert.match(String(await salesOfferOwnerRefusalFor(salesQuotation, { roles: ['SALES_MANAGER'] }, 'ISSUE', load)), /could not tell who you are/);
    assert.match(String(await salesOfferOwnerRefusalFor(salesQuotation, otherRep, 'CREATE_DRAFT', load)), /Only the quotation's Sales owner/);
  });

  it('the DomainError form (Sales Order and commitment routes) is UNAUTHORIZED with the reason NOT_SALES_OWNER', async () => {
    const { load } = ownersLoader();
    await assert.rejects(assertSalesOfferOwnerDomain(salesQuotation, otherRep, 'CREATE_SALES_ORDER', load), (err: unknown) => {
      assert.ok(err instanceof DomainError);
      assert.equal(err.code, 'UNAUTHORIZED');
      assert.deepEqual(err.details, { reason: 'NOT_SALES_OWNER' });
      assert.match(err.message, /can create the Sales Order\.$/);
      return true;
    });
    await assertSalesOfferOwnerDomain(salesQuotation, owner, 'CREATE_SALES_ORDER', load);
  });

  it('the legacy price route answers the refusal with 403', () => {
    const refusal = new SalesOfferOwnerError("Only the quotation's Sales owner or a Sales manager can price the offer.");
    assert.deepEqual(legacyQuotationPriceErrorResponse(refusal), { status: 403, body: { error: refusal.message, code: 'FORBIDDEN' } });
  });
});

describe('B3 view: what the Sales screens are told', () => {
  it('the owner and a Sales manager may act; another representative gets the one line; VIP is not covered', async () => {
    const { load } = ownersLoader();
    assert.deepEqual(await salesOfferOwnerView(salesQuotation, owner, load), { applies: true, canAct: true, refusedReason: null });
    assert.deepEqual(await salesOfferOwnerView(salesQuotation, manager, load), { applies: true, canAct: true, refusedReason: null });
    assert.deepEqual(await salesOfferOwnerView(salesQuotation, otherRep, load), { applies: true, canAct: false, refusedReason: SALES_OFFER_OWNER_ONLY });
    assert.deepEqual(await salesOfferOwnerView(vipInquiry, otherRep, load), { applies: false, canAct: true, refusedReason: null });
    assert.deepEqual(await salesOfferOwnerView(null, otherRep, load), { applies: false, canAct: true, refusedReason: null });
    const noId = await salesOfferOwnerView(salesQuotation, { roles: ['SALES_MANAGER'] }, load);
    assert.deepEqual([noId.canAct, /could not tell who you are/.test(String(noId.refusedReason))], [false, true]);
  });
});

/** Create Sales Order through the service, with the B3 check from the guard and stubbed storage. */
function salesOrderWorld(metadata: Record<string, unknown>) {
  const state = { persisted: 0 };
  const { load } = ownersLoader();
  const target: CreationTarget = {
    inquiryId: 'inq-s',
    inquiryNumber: 'QUO26-00010',
    versionNo: 1,
    customerName: 'Customer',
    customerMasterId: 'cust',
    currency: 'USD',
    metadata: { portalLifecycle: 'ACCEPTED', ...metadata },
    portalLifecycle: 'ACCEPTED',
    quotation: { id: 'q-1', quotationNumber: 'QUO26-00010', versionNo: 1, status: 'ACCEPTED', fulfillmentType: 'DIRECT_ORDER', sellingPrice: 100 },
  };
  const deps: SalesOrderCreationDeps = {
    assertCanCreate: () => undefined,
    loadTarget: async () => target,
    assertCanActOnQuotation: salesOrderOwnerCheck(load),
    findActiveOrder: async () => null,
    persist: async () => {
      state.persisted += 1;
      return { salesOrderId: 'so-1', salesOrderNumber: 'SO26-00001', adopted: false };
    },
    audit: async () => undefined,
    notify: async () => undefined,
    now: () => new Date('2026-12-20T10:00:00Z'),
  };
  return { state, deps };
}

describe('B3: Create Sales Order (service)', () => {
  const sales = { inquiryProcessSource: 'CREATED_BY_SALES' };

  it('the owner creates the Sales Order', async () => {
    const { state, deps } = salesOrderWorld(sales);
    assert.equal((await createSalesOrderForInquiry(owner, 'inq-s', deps)).salesOrderNumber, 'SO26-00001');
    assert.equal(state.persisted, 1);
  });

  it('another Sales representative is refused (403 UNAUTHORIZED) and nothing is written', async () => {
    const { state, deps } = salesOrderWorld(sales);
    await assert.rejects(createSalesOrderForInquiry(otherRep, 'inq-s', deps), (err: unknown) => err instanceof DomainError && err.code === 'UNAUTHORIZED');
    assert.equal(state.persisted, 0);
  });

  it('a Sales manager who does not own it creates it (the existing exception)', async () => {
    const { state, deps } = salesOrderWorld(sales);
    await createSalesOrderForInquiry(manager, 'inq-s', deps);
    assert.equal(state.persisted, 1);
  });

  it('an Eland (VIP) inquiry keeps its Create Sales Order for any Sales user', async () => {
    const { state, deps } = salesOrderWorld({ inquiryProcessCode: 'VIP_FAST_TRACK' });
    await createSalesOrderForInquiry(otherRep, 'inq-s', deps);
    assert.equal(state.persisted, 1);
  });
});

describe('B3: POST /api/inquiries/:id/sales-order', () => {
  let server: Server;
  let base = '';
  const people: Record<string, RequestActor> = { owner, other: otherRep, manager };
  const { deps } = salesOrderWorld({ inquiryProcessSource: 'CREATED_BY_SALES' });

  before(async () => {
    const app = express();
    app.use(
      '/api/inquiries',
      createSalesOrderRouter({ resolveActor: async (authorization) => people[String(authorization).replace(/^Bearer /, '')] ?? {}, service: deps })
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/inquiries`;
  });
  after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const post = async (who: string) => {
    const res = await fetch(`${base}/inq-s/sales-order`, { method: 'POST', headers: { Authorization: `Bearer ${who}` } });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  it('answers 403 with the reason to a representative who does not own the quotation', async () => {
    const { status, body } = await post('other');
    assert.equal(status, 403);
    assert.equal(body.code, 'UNAUTHORIZED');
    assert.match(String(body.error), /Only the quotation's Sales owner or a Sales manager can create the Sales Order\./);
  });

  it('answers 201 to the owner and to a Sales manager', async () => {
    assert.equal((await post('owner')).status, 201);
    assert.equal((await post('manager')).status, 201);
  });
});
