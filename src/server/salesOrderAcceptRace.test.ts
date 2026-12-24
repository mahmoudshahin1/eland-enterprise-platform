/**
 * SO-1 race gates: concurrent Standard V2 ACCEPT and concurrent DRAFT→CONFIRMED.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { readFileSync } from 'node:fs';
import { checkDatabase, disconnectPrisma, getPrisma } from './db';
import { recordCustomerQuotationDecision } from './v2QuotationRepository';
import { confirmDraftSalesOrder, draftOrderIdempotencyKey } from './inquiryPortalLifecycleRepository';
import { portalLifecycleFromInquiry } from '../domain/inquiryPortalLifecycle';
import type { RequestActor } from './auth';

dotenv.config();

describe('SO-1 accept / confirm race gates', () => {
  const stamp = `SO1${Date.now().toString(36)}`;
  const customerId = `cust-${stamp}`;
  const actor: RequestActor = {
    id: `cust-user-${stamp}`,
    name: 'SO1 Customer',
    email: `so1-${stamp}@example.com`,
    userType: 'customer',
    customerId,
    customerScopeKeys: [customerId],
  };

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      await prisma.epcSalesOrder.deleteMany({ where: { customerId } });
      await prisma.commercialCommitment.deleteMany({ where: { customerId } });
      await prisma.commercialQuotation.deleteMany({ where: { customerId } });
      await prisma.commercialInquiry.deleteMany({ where: { customerId } });
    }
    await disconnectPrisma();
  });

  async function seedIssuedQuotation(suffix: string, isCurrent = true) {
    const prisma = getPrisma()!;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-${suffix}`,
        customerId,
        customerName: `SO1 ${stamp}`,
        status: 'QUOTED',
        currency: 'USD',
        isCurrent,
        versionNo: 1,
        commercialMetadata: {
          portalLifecycle: 'NOT_SUBMITTED',
          workflowChannel: 'V2_CONFIGURATION',
          displayInquiryNumber: `INQ-${stamp}-${suffix}`,
        },
      },
    });
    const quotation = await prisma.commercialQuotation.create({
      data: {
        quotationNumber: `QUO-${stamp}-${suffix}`,
        inquiryId: inquiry.id,
        customerId,
        customerName: `SO1 ${stamp}`,
        versionNo: 1,
        isCurrent: true,
        status: 'SUBMITTED',
        currency: 'USD',
        workflowChannel: 'V2_CONFIGURATION',
        issuedAt: new Date(),
        commercialPricingStatus: 'PRICING_APPROVED',
        commercialOfferStatus: 'ISSUED',
        technicalOfferStatus: 'ISSUED',
        sellingPrice: 250,
        lines: {
          create: [{ lineNumber: 1, itemDescription: 'SO1 race cable', quantity: 2, sellingPrice: 125 }],
        },
      },
    });
    return { inquiry, quotation };
  }

  it('concurrent ACCEPT: exactly one DRAFT order and one winner (Promise.all)', async () => {
    const prisma = getPrisma()!;
    const { inquiry, quotation } = await seedIssuedQuotation('ACC');

    const settled = await Promise.allSettled([
      recordCustomerQuotationDecision(inquiry.id, actor, { decision: 'ACCEPT' }),
      recordCustomerQuotationDecision(inquiry.id, actor, { decision: 'ACCEPT' }),
    ]);

    const fulfilled = settled.filter((r) => r.status === 'fulfilled');
    const rejected = settled.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1, `expected one ACCEPT success, got ${JSON.stringify(settled)}`);
    assert.equal(rejected.length, 1);
    const rejectErr = (rejected[0] as PromiseRejectedResult).reason as Error & { code?: string };
    assert.equal(rejectErr.code, 'CONFLICT');

    const orders = await prisma.epcSalesOrder.findMany({
      where: { quotationId: quotation.id, status: { not: 'CANCELLED' } },
    });
    assert.equal(orders.length, 1);
    assert.equal(orders[0].status, 'DRAFT');
    assert.equal(orders[0].idempotencyKey, draftOrderIdempotencyKey(quotation.id));

    const quote = await prisma.commercialQuotation.findUnique({ where: { id: quotation.id } });
    assert.equal(quote?.customerDecision, 'ACCEPT');
    assert.equal(quote?.status, 'ACCEPTED');

    const refreshed = await prisma.commercialInquiry.findUnique({ where: { id: inquiry.id } });
    assert.equal(portalLifecycleFromInquiry(refreshed!), 'ACCEPTED');

    const commitment = await prisma.commercialCommitment.findFirst({ where: { quotationId: quotation.id } });
    assert.equal(commitment, null);
  });

  it('concurrent DRAFT→CONFIRMED: confirmDraftSalesOrder wins once (Promise.all)', async () => {
    const prisma = getPrisma()!;
    const { inquiry, quotation } = await seedIssuedQuotation('CNF');
    await recordCustomerQuotationDecision(inquiry.id, actor, { decision: 'ACCEPT' });
    const draft = await prisma.epcSalesOrder.findFirstOrThrow({
      where: { quotationId: quotation.id, status: 'DRAFT' },
    });

    const settled = await Promise.allSettled([
      prisma.$transaction((tx) => confirmDraftSalesOrder(tx, draft.id)),
      prisma.$transaction((tx) => confirmDraftSalesOrder(tx, draft.id)),
    ]);

    const winners = settled.filter((r) => r.status === 'fulfilled' && r.value != null);
    const losers = settled.filter(
      (r) => r.status === 'fulfilled' && r.value == null
    );
    assert.equal(winners.length, 1);
    assert.equal(losers.length, 1);

    const order = await prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: draft.id } });
    assert.equal(order.status, 'CONFIRMED');
  });

  it('T2: REJECT decision transitions CommercialQuotation.status to REJECTED without creating an order', async () => {
    const prisma = getPrisma()!;
    const { inquiry, quotation } = await seedIssuedQuotation('REJ');
    const updated = await recordCustomerQuotationDecision(inquiry.id, actor, {
      decision: 'REJECT',
      reason: 'Exceeds project budget',
    });
    assert.equal(updated?.status, 'REJECTED');
    assert.equal(updated?.customerDecision, 'REJECT');
    const orderCount = await prisma.epcSalesOrder.count({ where: { quotationId: quotation.id } });
    assert.equal(orderCount, 0);
  });

  it('owner decision 4: an earlier (not current) version cannot accept, reject or clarify its offer', async () => {
    const prisma = getPrisma()!;
    const { inquiry, quotation } = await seedIssuedQuotation('OLD', false);
    for (const decision of ['ACCEPT', 'REJECT', 'CLARIFICATION'] as const) {
      await assert.rejects(
        recordCustomerQuotationDecision(inquiry.id, actor, { decision, reason: 'x' }),
        (err: Error & { code?: string }) => err.code === 'CONFLICT' && /earlier version/i.test(err.message)
      );
    }
    const quote = await prisma.commercialQuotation.findUniqueOrThrow({ where: { id: quotation.id } });
    assert.equal(quote.customerDecision, null);
    assert.equal(await prisma.epcSalesOrder.count({ where: { quotationId: quotation.id } }), 0);
    // The check also holds inside the update, and a refused update names the earlier version as the reason.
    const repo = readFileSync('src/server/v2QuotationRepository.ts', 'utf8');
    assert.match(repo, /OR: \[\{ customerDecision: null \}, \{ customerDecision: 'CLARIFICATION' as const \}\],\s*\/\/[^\n]*\n\s*inquiry: \{ isCurrent: true \},/);
    assert.equal((repo.match(/if \(gated\.count === 0\) \{\s*await throwIfVersionSuperseded\(/g) || []).length, 2);
  });
});
