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
import { buildCurrentCommercialOfferDocument } from './v2QuotationRepository';
import { buildSalesOrderDocument } from '../domain/salesOrderDocument';
import { quotationTermsResult } from '../domain/salesTerms';
import { permissionCode } from '../domain/permissionCatalog';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

describe('an order totals what its offer totalled', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `tot${Date.now().toString(36)}`;
  after(async () => {
    // Other tests take the newest V2 quotation: these made-up ones must not be it.
    await getPrisma()!.commercialQuotation.updateMany({ where: { OR: [{ quotationNumber: { startsWith: 'Q-tot' } }, { quotationNumber: { startsWith: 'Q-vip' } }] }, data: { workflowChannel: null, isCurrent: false } });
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

describe('a VIP offer carries the sea freight the customer approved', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  after(async () => {
    // Other tests take the newest V2 quotation: these made-up ones must not be it.
    await getPrisma()!.commercialQuotation.updateMany({ where: { OR: [{ quotationNumber: { startsWith: 'Q-tot' } }, { quotationNumber: { startsWith: 'Q-vip' } }] }, data: { workflowChannel: null, isCurrent: false } });
    await disconnectPrisma();
  });

  /** A VIP quotation of 20,000 to Rotterdam in one 20ft container: its sea freight estimate is 1,800. */
  async function vip(stamp: string, incoterms: string, issued: { grandTotal: number } | null) {
    const prisma = getPrisma()!;
    const admin = await prisma.userAccount.findFirstOrThrow({ where: { roles: { some: { role: { code: 'SYSTEM_ADMINISTRATOR' } } } } });
    const actor = { id: admin.id, name: admin.fullName, email: admin.email, userType: 'internal', role: 'SYSTEM_ADMINISTRATOR', roles: ['SYSTEM_ADMINISTRATOR'],
      permissionCodes: ['COMMERCIAL.INQUIRY.VIEW', 'COMMERCIAL.INQUIRY.UPDATE'].map((c) => { const [module, resource, action] = c.split('.'); return permissionCode({ module, resource, action }); }) } as RequestActor;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: stamp, customerId: stamp, customerName: stamp, status: 'QUOTED', currency: 'USD', marketRegion: 'EXPORT_EUROPE', incoterms,
        commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK', incoterms, deliveryDestination: 'Rotterdam', preferredContainerType: '20STD', preferredContainerCount: 1 },
      } as never,
    });
    const quotation = await prisma.commercialQuotation.create({
      data: {
        quotationNumber: `Q-${stamp}`, inquiryId: inquiry.id, customerId: stamp, customerName: stamp, currency: 'USD', status: 'SUBMITTED', commercialApprovalStatus: 'APPROVED', commercialPricingStatus: 'APPROVED', sellingPrice: 20000, incoterms,
        issuedAt: new Date(), fulfillmentType: 'DIRECT_ORDER', workflowChannel: 'V2_CONFIGURATION',
        ...(issued ? { commercialOfferSnapshot: { productsTotal: 20000, grandTotal: issued.grandTotal } } : {}),
        lines: { create: [{ lineNumber: 1, itemDescription: 'Cable', quantity: 1, quantityUom: 'KM', plannedLengthM: 1000, sellingPrice: 20000 }] },
      } as never,
    });
    return { actor, quotation };
  }

  async function orderOf({ actor, quotation }: Awaited<ReturnType<typeof vip>>) {
    const order = await createSalesOrderFromApprovedQuotation(quotation.id, {}, actor);
    const listed = ((await listSalesOrders(actor)) as unknown as Array<{ id: string; grandTotal: number }>).find((o) => o.id === order.id)!;
    return { id: order.id, total: listed.grandTotal };
  }

  it('an offer built now has the freight on its own row, naming the container and port; FOB has none', async () => {
    const cif = await vip(`vipa${Date.now().toString(36)}`, 'CIF', null);
    const doc = await buildCurrentCommercialOfferDocument(cif.quotation.id, cif.actor);
    assert.deepEqual([doc.shipmentTotal, doc.grandTotal], [1800, 21800]);
    assert.match(doc.shippingLabel, /CIF Rotterdam.*1 x 20ft container/);

    const fob = await vip(`vipb${Date.now().toString(36)}`, 'FOB', null);
    const without = await buildCurrentCommercialOfferDocument(fob.quotation.id, fob.actor);
    assert.deepEqual([without.shipmentTotal, without.grandTotal, without.hideShipping], [0, 20000, true]);
  });

  it('the order charges the issued offer: with its freight, or without it on an offer issued before', async () => {
    const now = await orderOf(await vip(`vipc${Date.now().toString(36)}`, 'CIF', { grandTotal: 21800 }));
    assert.equal(now.total, 21800);

    const old = await vip(`vipd${Date.now().toString(36)}`, 'CIF', { grandTotal: 20000 });
    const order = await orderOf(old);
    assert.equal(order.total, 20000);
    const km = (await getRelease(old.actor, order.id)).salesOrder.figures.totalQuantityKm;
    const validated = await validatePurchaseOrder(old.actor, order.id, { poNumber: 'PO-2', poDate: new Date().toISOString().slice(0, 10), poValue: 20000, poCurrency: 'USD', poQuantityKm: km });
    assert.equal(validated.checks.po.find((c) => c.code === 'PO_VALUE')?.result, 'PASS', 'the PDF amount is accepted');
  });
});
