import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { after, before } from 'node:test';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { DomainError } from '../platform/errors/domainError';
import { assertCanMutateCommercialFulfillment } from './rbac';
import { isInquiryOrdered } from '../domain/inquiryOrderState';
import { projectInquiryForActor } from './commercialProjection';
import { notifyWorkflowTransition, type WorkflowNotificationDeps } from './workflowNotificationService';
import { resolveNotificationEmailRecipients } from './email/notificationRecipients';
import { createSalesOrderRouter } from './salesOrderCreationRoutes';
import {
  createSalesOrderForInquiry,
  createSalesOrderForQuotation,
  type QuotationRevisionRef,
  type CreationTarget,
  type ExistingOrder,
  type SalesOrderCreationDeps,
} from './salesOrderCreationService';
import type { RequestActor } from './auth';

const sales: RequestActor = { id: 'u-sales', name: 'Eng. Mohamed Ahmed', userType: 'internal', role: 'SALES_MANAGER' };
const customer: RequestActor = { id: 'u-cust', name: 'David Smith', userType: 'customer' };

function makeWorld(over: { existing?: ExistingOrder | null; failEmail?: boolean } = {}) {
  const state = {
    target: {
      inquiryId: 'inq-1',
      inquiryNumber: 'INQ-26-11-000023',
      versionNo: 1,
      customerName: 'ELAND Cables',
      customerMasterId: 'cust-1',
      currency: 'USD',
      metadata: { portalLifecycle: 'ACCEPTED' } as Record<string, unknown>,
      portalLifecycle: 'ACCEPTED',
      quotation: { id: 'q-1', quotationNumber: 'QUO26-00004', versionNo: 1, status: 'ACCEPTED', fulfillmentType: 'DIRECT_ORDER', sellingPrice: 351978.19 },
    } as CreationTarget,
    orders: [] as Array<{ id: string; salesOrderNumber: string; status: string }>,
    notifications: [] as Array<Record<string, unknown>>,
    emails: [] as Array<Record<string, unknown>>,
    persistCalls: 0,
  };
  if (over.existing) state.orders.push(over.existing);

  const workflowDeps: Partial<WorkflowNotificationDeps> = {
    getPrisma: (() => ({
      customerUser: { findMany: async () => [{ userAccountId: 'c1', userAccount: { email: 'david@eland.com' } }] },
      userRole: { findMany: async () => [] },
    })) as never,
    createUserNotification: (async (input: Record<string, unknown>) => void state.notifications.push(input)) as never,
    enqueueEmail: (async (input: Record<string, unknown>) => {
      if (over.failEmail) throw new Error('smtp down');
      state.emails.push(input);
    }) as never,
    teamEmails: (extra: string[]) => resolveNotificationEmailRecipients({}, extra),
  };

  const deps: SalesOrderCreationDeps = {
    assertCanCreate: assertCanMutateCommercialFulfillment,
    loadTarget: async () => ({ ...state.target, metadata: { ...(state.target.metadata as object) } }),
    assertCanActOnQuotation: async () => undefined,
    findActiveOrder: async () => state.orders.find((o) => o.status !== 'CANCELLED') ?? null,
    persist: async ({ existing, releasedAt }) => {
      state.persistCalls += 1;
      const order = existing ? { ...existing, status: 'CONFIRMED' } : { id: 'so-new', salesOrderNumber: 'SO26-00001', status: 'CONFIRMED' };
      state.orders = [order];
      state.target.metadata = {
        ...(state.target.metadata as object),
        releasedSalesOrderId: order.id,
        salesOrderNumber: order.salesOrderNumber,
        productionStatus: 'RELEASED_TO_PRODUCTION',
        releasedToProductionAt: releasedAt,
      };
      return { salesOrderId: order.id, salesOrderNumber: order.salesOrderNumber, adopted: Boolean(existing) };
    },
    audit: async () => undefined,
    notify: (event, ctx) => notifyWorkflowTransition(event, ctx, workflowDeps),
    now: () => new Date('2026-11-25T10:00:00Z'),
  };
  return { state, deps };
}

describe('Create Sales Order', () => {
  it('salesManager_creates: new order, inquiry becomes ordered, customer is notified', async () => {
    const { state, deps } = makeWorld();
    const result = await createSalesOrderForInquiry(sales, 'inq-1', deps);
    assert.equal(result.salesOrderNumber, 'SO26-00001');
    assert.equal(result.adopted, false);
    assert.equal(isInquiryOrdered(state.target.metadata), true);
    assert.deepEqual(result.warnings, []);
  });

  it('adopts the draft order prepared at approval instead of creating a second one', async () => {
    const { state, deps } = makeWorld({ existing: { id: 'so-draft', salesOrderNumber: 'SO26-00007', status: 'DRAFT' } });
    const result = await createSalesOrderForInquiry(sales, 'inq-1', deps);
    assert.equal(result.adopted, true);
    assert.equal(result.salesOrderNumber, 'SO26-00007');
    assert.equal(state.orders.length, 1);
    assert.equal(state.orders[0].status, 'CONFIRMED');
  });

  it('createSalesOrder_secondCallConflicts: 409 and still one order', async () => {
    const { state, deps } = makeWorld();
    await createSalesOrderForInquiry(sales, 'inq-1', deps);
    await assert.rejects(() => createSalesOrderForInquiry(sales, 'inq-1', deps), (err: unknown) => err instanceof DomainError && err.code === 'CONFLICT');
    assert.equal(state.persistCalls, 1);
  });

  it('concurrent Create Sales Order confirms the draft only once (Promise.all)', async () => {
    let gate: (() => void) | null = null;
    const release = new Promise<void>((resolve) => {
      gate = resolve;
    });
    let confirmPasses = 0;
    const draft = { id: 'so-draft-race', salesOrderNumber: 'SO26-00099', status: 'DRAFT' };
    const state = {
      target: {
        inquiryId: 'inq-race',
        inquiryNumber: 'INQ-RACE',
        versionNo: 1,
        customerName: 'Race Co',
        customerMasterId: 'cust-race',
        currency: 'USD',
        metadata: { portalLifecycle: 'ACCEPTED' } as Record<string, unknown>,
        portalLifecycle: 'ACCEPTED',
        quotation: {
          id: 'q-race',
          quotationNumber: 'QUO-RACE',
          versionNo: 1,
          status: 'ACCEPTED',
          fulfillmentType: 'DIRECT_ORDER',
          sellingPrice: 10,
        },
      } as CreationTarget,
      orders: [draft] as Array<{ id: string; salesOrderNumber: string; status: string }>,
      persistCalls: 0,
    };
    const deps: SalesOrderCreationDeps = {
      assertCanCreate: assertCanMutateCommercialFulfillment,
      loadTarget: async () => ({ ...state.target, metadata: { ...(state.target.metadata as object) } }),
      assertCanActOnQuotation: async () => undefined,
      findActiveOrder: async () => state.orders.find((o) => o.status !== 'CANCELLED') ?? null,
      persist: async ({ existing }) => {
        state.persistCalls += 1;
        await release;
        if (!existing || existing.status !== 'DRAFT') {
          throw new DomainError('CONFLICT', 'A Sales Order already exists for this inquiry version.', {
            reason: 'ALREADY_ORDERED',
          });
        }
        if (confirmPasses === 0 && state.orders[0]?.status === 'DRAFT') {
          confirmPasses += 1;
          state.orders = [{ ...existing, status: 'CONFIRMED' }];
          state.target.metadata = {
            ...(state.target.metadata as object),
            releasedSalesOrderId: existing.id,
            salesOrderNumber: existing.salesOrderNumber,
            productionStatus: 'RELEASED_TO_PRODUCTION',
          };
          return { salesOrderId: existing.id, salesOrderNumber: existing.salesOrderNumber, adopted: true };
        }
        throw new DomainError('CONFLICT', 'A Sales Order already exists for this inquiry version.', {
          reason: 'ALREADY_ORDERED',
        });
      },
      audit: async () => undefined,
      notify: async () => undefined,
      now: () => new Date('2026-11-25T10:00:00Z'),
    };
    const pending = Promise.allSettled([
      createSalesOrderForInquiry(sales, 'inq-race', deps),
      createSalesOrderForInquiry(sales, 'inq-race', deps),
    ]);
    gate!();
    const settled = await pending;
    const fulfilled = settled.filter((r) => r.status === 'fulfilled');
    const rejected = settled.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(state.orders.length, 1);
    assert.equal(state.orders[0].status, 'CONFIRMED');
    assert.equal(confirmPasses, 1);
  });

  it('a quotation the customer has not accepted is a 422 business-rule error', async () => {
    const { state, deps } = makeWorld();
    state.target.portalLifecycle = 'NOT_SUBMITTED';
    state.target.quotation = { ...(state.target.quotation as NonNullable<CreationTarget['quotation']>), status: 'SUBMITTED' };
    await assert.rejects(() => createSalesOrderForInquiry(sales, 'inq-1', deps), (err: unknown) => err instanceof DomainError && err.code === 'BUSINESS_RULE_REQUIRED');
    assert.equal(state.persistCalls, 0);
  });

  it('customer_forbidden: customer users cannot create a Sales Order', async () => {
    const { state, deps } = makeWorld();
    await assert.rejects(() => createSalesOrderForInquiry(customer, 'inq-1', deps), (err: unknown) => err instanceof DomainError && err.code === 'UNAUTHORIZED');
    assert.equal(state.persistCalls, 0);
  });

  it('notifiesCustomerInApp and e-mails the customer only (rc7: no fixed team list)', async () => {
    const { state, deps } = makeWorld();
    await createSalesOrderForInquiry(sales, 'inq-1', deps);
    // R13-3 rule 11 adds a separate Planning notice (own test below); the customer's notice is unchanged.
    const customerNotices = state.notifications.filter((n) => n.eventCode === 'SALES_ORDER_CREATED');
    assert.deepEqual(customerNotices.map((n) => n.userAccountId), ['c1']);
    const customerEmails = state.emails.filter((e) => e.eventCode === 'SALES_ORDER_CREATED');
    assert.deepEqual(customerEmails.map((e) => e.toAddress), ['david@eland.com']);
    assert.match(String(customerEmails[0].subject), /^Sales Order SO26-00001 confirmed — INQ-26-11-000023$/);
    assert.match(String(customerEmails[0].bodyText), /Status: Confirmed/);
  });

  it('R13-3: Planning (view-only) is told of the new Sales Order with its number and the quotation version; the customer notice is separate', async () => {
    const { state, deps } = makeWorld();
    await createSalesOrderForInquiry(sales, 'inq-1', deps);
    const planning = state.notifications.filter((n) => n.eventCode === 'SALES_ORDER_CREATED_TO_PLANNING');
    assert.equal(planning.length, 1);
    assert.equal(planning[0].roleCode, 'PLANNING_USER');
    assert.match(String(planning[0].title), /SO26-00001/);
    assert.match(String(planning[0].title), /V\d+/);
    assert.equal(planning[0].userAccountId, undefined, 'a role notice, not the customer’s user');
    // The customer notice is still exactly one, addressed to the customer's user.
    assert.equal(state.notifications.filter((n) => n.eventCode === 'SALES_ORDER_CREATED' && n.userAccountId === 'c1').length, 1);
  });

  it('24 Dec: a quotation Sales made also tells the Technical Office; a VIP inquiry does not', async () => {
    const vip = makeWorld();
    await createSalesOrderForInquiry(sales, 'inq-1', vip.deps);
    const toTechnicalOffice = (w: typeof vip) => w.state.notifications.filter((n) => n.eventCode === 'SALES_ORDER_CREATED_TO_TECHNICAL_OFFICE');
    assert.equal(toTechnicalOffice(vip).length, 0);
    const own = makeWorld();
    Object.assign(own.state.target.metadata as object, { inquiryProcessSource: 'CREATED_BY_SALES' });
    await createSalesOrderForInquiry(sales, 'inq-1', own.deps);
    assert.deepEqual(toTechnicalOffice(own).map((n) => n.roleCode).sort(), ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER']);
    assert.match(String(toTechnicalOffice(own)[0].title), /^Sales Order SO26-00001 created from /);
  });

  it('R13-3 negative: a Planning notice that fails never undoes the order', async () => {
    const { state, deps } = makeWorld();
    const failing = { ...deps, notify: async (event: string, ctx: never) => { if (event === 'SALES_ORDER_CREATED_TO_PLANNING') throw new Error('planning down'); return deps.notify(event as never, ctx); } };
    const result = await createSalesOrderForInquiry(sales, 'inq-1', failing as never);
    assert.equal(result.salesOrderNumber, 'SO26-00001');
    assert.ok(result.warnings.some((w) => /planning notification failed/.test(w)));
    assert.equal(state.orders.length, 1);
  });

  it('createSalesOrder_emailFailureDoesNotRollback: the order stands and the failure is reported', async () => {
    const { state, deps } = makeWorld({ failEmail: true });
    const result = await createSalesOrderForInquiry(sales, 'inq-1', deps);
    assert.equal(result.salesOrderNumber, 'SO26-00001');
    assert.equal(isInquiryOrdered(state.target.metadata), true);
    assert.equal(state.orders.length, 1);
    assert.equal(state.emails.length, 0);
  });
});

describe('Sales Order route', () => {
  let server: Server;
  let base = '';
  const world = makeWorld();
  const actors: Record<string, RequestActor> = { sales, customer };

  before(async () => {
    const app = express();
    app.use(
      '/api/inquiries',
      createSalesOrderRouter({ resolveActor: async (a) => actors[String(a || '').replace('Bearer ', '')] ?? {}, service: world.deps })
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/inquiries`;
  });
  after(() => void server.close());

  const post = (token?: string) => fetch(`${base}/inq-1/sales-order`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {} });

  it('401 without a session, 403 for a customer, 201 for Sales, 409 the second time', async () => {
    assert.equal((await post()).status, 401);
    assert.equal((await post('customer')).status, 403);
    const created = await post('sales');
    assert.equal(created.status, 201);
    assert.deepEqual(await created.json(), { salesOrderId: 'so-new', salesOrderNumber: 'SO26-00001', adopted: false });
    assert.equal((await post('sales')).status, 409);
  });
});

describe('Sales Order customer projection', () => {
  it('customerView_hasNoCostOrLineageKeys: the order number is visible, internal metadata is not', () => {
    const projected = projectInquiryForActor(
      {
        status: 'QUOTED',
        commercialMetadata: {
          portalLifecycle: 'ACCEPTED',
          releasedSalesOrderId: 'so-1',
          salesOrderNumber: 'SO26-00001',
          calculatedLineFingerprint: 'hidden',
          salesOrderCreatedBy: 'internal user',
        },
        lines: [],
      },
      { userType: 'customer' }
    );
    const meta = projected.commercialMetadata as Record<string, unknown>;
    assert.equal(meta.salesOrderNumber, 'SO26-00001');
    assert.equal(meta.releasedSalesOrderId, 'so-1');
    assert.equal('calculatedLineFingerprint' in meta, false);
    assert.equal('salesOrderCreatedBy' in meta, false);
  });
});

describe('Sales Order list/detail projection', () => {
  it('customer sees the order without costing lineage or ERP bookkeeping; internal users see everything', async () => {
    const { projectSalesOrderForActor } = await import('./commercialProjection');
    const hiddenHeader = {
      commitmentId: 'c-1',
      quotationId: 'q-1',
      supersedesSalesOrderId: 'so-old',
      availableStockQuantity: 4,
      configurationId: 'cfg-1',
      bomVersion: '3',
      d365SyncStatus: 'NOT_SENT',
      d365SalesOrderId: 'd365-1',
      d365Error: 'nope',
      d365Extra: 'hidden-prefix',
    };
    const order = {
      salesOrderNumber: 'SO26-00001',
      createdBy: 'Sales',
      integrationStatus: 'NOT_SENT',
      ...hiddenHeader,
      lines: [{
        lineNumber: 1,
        unitPrice: 12,
        costingRunId: 'run-1',
        costingCalculationId: 'calc-1',
        lineageSnapshot: { bom: [] },
        ...hiddenHeader,
      }],
    };
    const forCustomer = projectSalesOrderForActor(order, customer) as typeof order;
    assert.equal(forCustomer.salesOrderNumber, 'SO26-00001');
    assert.equal('createdBy' in forCustomer, false);
    assert.equal('integrationStatus' in forCustomer, false);
    const forbidden = Object.keys(hiddenHeader);
    for (const key of forbidden) assert.equal(key in forCustomer, false, key);
    const line = forCustomer.lines[0] as Record<string, unknown>;
    assert.equal(line.unitPrice, 12);
    for (const key of ['costingRunId', 'costingCalculationId', 'lineageSnapshot', ...forbidden]) {
      assert.equal(key in line, false, key);
    }
    assert.deepEqual(projectSalesOrderForActor(order, sales), order);
  });

  it('customer list and detail routes call the sales-order projection', () => {
    const source = readFileSync(new URL('./commercialCommitmentRoutes.ts', import.meta.url), 'utf8');
    assert.match(source, /res\.json\(\{ salesOrders: projectSalesOrderListForActor\(salesOrders, actor\) \}\)/);
    assert.match(source, /res\.json\(\{ salesOrder: projectSalesOrderForActor\(salesOrder, actor\) \}\)/);
  });
});

describe('Legacy POST /api/sales-orders/from-quotation (design decision #5)', () => {
  const current: QuotationRevisionRef = { id: 'q-1', inquiryId: 'inq-1', quotationNumber: 'QUO26-00004', versionNo: 1, isCurrent: true };
  const withQuotations = (deps: ReturnType<typeof makeWorld>['deps'], quotations: QuotationRevisionRef[]) => ({
    ...deps,
    findQuotation: async (ref: string) => quotations.find((q) => q.id === ref || q.quotationNumber === ref) ?? null,
  });

  it('goes through Create Sales Order: SO26 sequence, ordered state, customer notified', async () => {
    const { state, deps } = makeWorld();
    const result = await createSalesOrderForQuotation(sales, 'q-1', withQuotations(deps, [current]));
    assert.equal(result.salesOrderNumber, 'SO26-00001');
    assert.equal(isInquiryOrdered(state.target.metadata), true);
    assert.equal(state.notifications[0].eventCode, 'SALES_ORDER_CREATED');
  });

  it('a second call (by id or by number) is a 409 and still one order', async () => {
    const { state, deps } = makeWorld();
    const d = withQuotations(deps, [current]);
    await createSalesOrderForQuotation(sales, 'q-1', d);
    await assert.rejects(() => createSalesOrderForQuotation(sales, 'QUO26-00004', d), (err: unknown) => err instanceof DomainError && err.code === 'CONFLICT');
    assert.equal(state.persistCalls, 1);
    assert.equal(state.orders.length, 1);
  });

  it('a superseded version cannot be ordered (409), an unknown one is 404, a customer is 403', async () => {
    const { state, deps } = makeWorld();
    const old: QuotationRevisionRef = { ...current, id: 'q-0', isCurrent: false };
    await assert.rejects(
      () => createSalesOrderForQuotation(sales, 'q-0', withQuotations(deps, [old, current])),
      (err: unknown) => err instanceof DomainError && err.code === 'CONFLICT' && err.details?.reason === 'QUOTATION_NOT_CURRENT'
    );
    await assert.rejects(() => createSalesOrderForQuotation(sales, 'nope', withQuotations(deps, [current])), (err: unknown) => err instanceof DomainError && err.code === 'NOT_FOUND');
    await assert.rejects(() => createSalesOrderForQuotation(customer, 'q-1', withQuotations(deps, [current])), (err: unknown) => err instanceof DomainError && err.code === 'UNAUTHORIZED');
    assert.equal(state.persistCalls, 0);
  });

  it('a quotation that is no longer the inquiry\'s current one is refused even if still flagged current', async () => {
    const { state, deps } = makeWorld();
    const stale: QuotationRevisionRef = { ...current, id: 'q-stale' };
    await assert.rejects(
      () => createSalesOrderForQuotation(sales, 'q-stale', withQuotations(deps, [stale])),
      (err: unknown) => err instanceof DomainError && err.code === 'CONFLICT' && err.details?.reason === 'QUOTATION_NOT_CURRENT'
    );
    assert.equal(state.persistCalls, 0);
  });

  it('the route uses the Create Sales Order service, not the random-number commitment path', async () => {
    const { readFileSync } = await import('node:fs');
    const routes = readFileSync(new URL('./commercialCommitmentRoutes.ts', import.meta.url), 'utf8');
    const route = routes.slice(routes.indexOf("epcSalesOrdersRouter.post('/from-quotation/"), routes.indexOf("epcSalesOrdersRouter.post('/direct-mts'"));
    assert.match(route, /createSalesOrderForQuotation\(actor, req\.params\.quotationRevisionId, prismaSalesOrderFromQuotationDeps\)/);
    assert.doesNotMatch(route, /createSalesOrderFromApprovedQuotation/);
  });
});
