/**
 * One quotation with transport and VAT, from the offer to the order: the same total at every step (the offer, My Orders, the order's
 * document, Order release and its PO check). Found on 28 December: the release compared the PO with the cables alone.
 */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import dotenv from 'dotenv';
import type { RequestActor } from './auth';
import { createSalesOrderFromApprovedQuotation, getSalesOrderById, listSalesOrders } from './commercialCommitmentRepository';
import { disconnectPrisma, getPrisma } from './db';
import { getRelease, listReleaseQueue, validatePurchaseOrder } from './salesOrderReleaseService';
import { buildSalesOrderDocument } from '../domain/salesOrderDocument';
import { quotationTermsResult } from '../domain/salesTerms';
import { permissionCode } from '../domain/permissionCatalog';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

describe('an order totals what its offer totalled', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `tot${Date.now().toString(36)}`;
  after(async () => {
    await disconnectPrisma();
  });

  it('offer, order list, document and PO check agree, transport and VAT included', async () => {
    const prisma = getPrisma()!;
    const admin = await prisma.userAccount.findFirstOrThrow({ where: { roles: { some: { role: { code: 'SYSTEM_ADMINISTRATOR' } } } } });
    const actor = { id: admin.id, name: admin.fullName, email: admin.email, userType: 'internal', role: 'SYSTEM_ADMINISTRATOR', roles: ['SYSTEM_ADMINISTRATOR'],
      permissionCodes: ['COMMERCIAL.INQUIRY.VIEW', 'COMMERCIAL.INQUIRY.UPDATE'].map((c) => { const [module, resource, action] = c.split('.'); return permissionCode({ module, resource, action }); }) } as RequestActor;
    const metadata = {
      inquiryProcessCode: 'STANDARD_WORKFLOW',
      inquiryProcessSource: 'CREATED_BY_SALES',
      salesTerms: { delivery: 'SITE_SEPARATE', vatMode: 'ADDED' },
      quotationVat: { ratePercent: 14, source: 'GENERAL' },
      quotationFreight: { mode: 'AMOUNT', containers: [], total: 1000, currency: 'USD' },
    };
    const inquiry = await prisma.commercialInquiry.create({
      data: { inquiryNumber: stamp, customerId: stamp, customerName: stamp, status: 'QUOTED', currency: 'USD', marketRegion: 'LOCAL', commercialMetadata: metadata } as never,
    });
    const quotation = await prisma.commercialQuotation.create({
      data: {
        quotationNumber: `Q-${stamp}`, inquiryId: inquiry.id, customerId: stamp, customerName: stamp, currency: 'USD', status: 'SUBMITTED', commercialApprovalStatus: 'APPROVED', commercialPricingStatus: 'APPROVED', sellingPrice: 16272,
        issuedAt: new Date(), fulfillmentType: 'DIRECT_ORDER', workflowChannel: 'V2_CONFIGURATION',
        lines: { create: [{ lineNumber: 1, itemDescription: 'Cable', quantity: 1, quantityUom: 'KM', plannedLengthM: 1000, sellingPrice: 16272 }] },
      } as never,
    });
    const offer = quotationTermsResult([16272], metadata, 'USD').grandTotal;
    assert.equal(offer, 19690.08);

    const order = await createSalesOrderFromApprovedQuotation(quotation.id, {}, actor);
    const listed = ((await listSalesOrders(actor)) as unknown as Array<{ id: string; grandTotal: number }>).find((o) => o.id === order.id)!;
    assert.equal(listed.grandTotal, offer, 'My Orders');

    const shown = (await getSalesOrderById(order.id, actor)) as never;
    const commercial = buildSalesOrderDocument(shown, { printedBy: 'x', printedAt: new Date() }).commercial;
    assert.equal(commercial.find((f) => f.label === 'Order Total (USD)')?.value.replace(/,/g, ''), offer.toFixed(2), 'the order document');

    assert.equal((await getRelease(actor, order.id)).salesOrder.figures.totalValue, offer, 'Order release');
    assert.equal((await listReleaseQueue(actor)).rows.find((r) => r.salesOrderId === order.id)?.totalValue, offer, 'the release queue');

    const km = (await getRelease(actor, order.id)).salesOrder.figures.totalQuantityKm;
    const validated = await validatePurchaseOrder(actor, order.id, { poNumber: 'PO-1', poDate: new Date().toISOString().slice(0, 10), poValue: offer, poCurrency: 'USD', poQuantityKm: km });
    assert.equal(validated.checks.po.find((c) => c.code === 'PO_VALUE')?.result, 'PASS');
  });
});
