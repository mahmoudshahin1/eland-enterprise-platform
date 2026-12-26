import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { portalLifecycleFromInquiry } from '../domain/inquiryPortalLifecycle';
import { projectInquiryForActor } from './commercialProjection';
import { acceptPortalInquiry } from './inquiryPortalLifecycleRepository';
import { listInquiries, listQuotations } from './commercialRepository';
import { INQUIRY_KPI_BUCKETS } from '../domain/customerListKpi';
import { getInquiryKpis, listInquiryPage } from './customerListKpiService';
import { listInquiryKpiRows, loadInquiriesByIds } from './customerListKpiRepository';
import { checkDatabase, disconnectPrisma, getPrisma } from './db';

dotenv.config();

describe('inquiry portal status counts', () => {
  const stamp = `PSC${Date.now().toString(36)}`;
  const customerId = `cust-${stamp}`;
  const historyCustomerId = `cust-${stamp}-hist`;
  const approveCustomerId = `cust-${stamp}-appr`;
  const ids: string[] = [];

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      const customers = [customerId, historyCustomerId, approveCustomerId];
      await prisma.salesAgreement.deleteMany({ where: { customerId: { in: customers } } });
      await prisma.epcSalesOrder.deleteMany({ where: { customerId: { in: customers } } });
      await prisma.commercialCommitment.deleteMany({ where: { customerId: { in: customers } } });
      await prisma.commercialQuotation.deleteMany({ where: { customerId: { in: customers } } });
      await prisma.commercialInquiry.deleteMany({ where: { customerId: { in: customers } } });
    }
    await disconnectPrisma();
  });

  it('matches each card to the list, and every quotation belongs to that inquiry', async () => {
    const prisma = getPrisma();
    assert.ok(prisma);

    async function addInquiry(input: {
      suffix: string;
      status: 'DRAFT' | 'QUOTED' | 'CANCELLED';
      lifecycle?: 'OPEN' | 'NOT_SUBMITTED' | 'CANCELED' | 'ACCEPTED';
      isCurrent?: boolean;
      groupKey?: string;
      supersedesInquiryId?: string;
      withQuotation?: boolean;
    }) {
      const inquiry = await prisma!.commercialInquiry.create({
        data: {
          inquiryNumber: `INQ-${stamp}-${input.suffix}`,
          customerId,
          customerName: `Portal Count ${stamp}`,
          status: input.status,
          currency: 'USD',
          isCurrent: input.isCurrent !== false,
          inquiryGroupKey: input.groupKey,
          supersedesInquiryId: input.supersedesInquiryId,
          commercialMetadata: input.lifecycle ? { portalLifecycle: input.lifecycle } : undefined,
        },
      });
      ids.push(inquiry.id);
      if (input.withQuotation) {
        await prisma!.commercialQuotation.create({
          data: {
            quotationNumber: `QUO-${stamp}-${input.suffix}`,
            inquiryId: inquiry.id,
            customerId,
            customerName: inquiry.customerName,
            status: 'DRAFT',
            currency: 'USD',
            isCurrent: true,
            materialCostTotal: 0,
          },
        });
      }
      return inquiry;
    }

    await addInquiry({ suffix: 'OPEN', status: 'DRAFT', lifecycle: 'OPEN' });
    await addInquiry({ suffix: 'SUB', status: 'DRAFT', lifecycle: 'NOT_SUBMITTED', withQuotation: true });
    const canceled = await addInquiry({
      suffix: 'V1',
      status: 'CANCELLED',
      lifecycle: 'CANCELED',
      isCurrent: false,
      groupKey: `GRP-${stamp}`,
      withQuotation: true,
    });
    await addInquiry({
      suffix: 'V2',
      status: 'DRAFT',
      lifecycle: 'NOT_SUBMITTED',
      groupKey: `GRP-${stamp}`,
      supersedesInquiryId: canceled.id,
      withQuotation: true,
    });
    await addInquiry({ suffix: 'OK', status: 'DRAFT', lifecycle: 'ACCEPTED', withQuotation: true });
    await addInquiry({ suffix: 'OLD', status: 'QUOTED', withQuotation: true });
    await addInquiry({
      suffix: 'META',
      status: 'DRAFT',
      withQuotation: false,
    });
    const metaOnly = ids[ids.length - 1];
    await prisma.commercialInquiry.update({
      where: { id: metaOnly },
      data: { commercialMetadata: { displayInquiryNumber: `INQ-${stamp}-META` } },
    });

    const scope = { customerId, isCurrent: undefined as boolean | undefined };
    const counts = await getInquiryKpis(scope, { loadKpiRows: listInquiryKpiRows });
    const deps = { loadKpiRows: listInquiryKpiRows, loadByIds: loadInquiriesByIds };

    for (const bucket of INQUIRY_KPI_BUCKETS) {
      const listed = await listInquiryPage({ ...scope, bucket, page: 1, pageSize: 100 }, deps);
      assert.equal(listed.total, counts.buckets[bucket], bucket);
      assert.equal(listed.inquiries.length, counts.buckets[bucket], bucket);
    }
    const all = await listInquiries({ ...scope, page: 1, pageSize: 100 });
    assert.equal(all.total, counts.total);
    assert.equal(counts.total, Object.values(counts.buckets).reduce((sum, value) => sum + value, 0));
    assert.deepEqual(counts.buckets, {
      DRAFT: 2,
      SUBMITTED: 3,
      APPROVED: 1,
      ORDERED: 0,
      CANCELED: 0,
      SUPERSEDED: 1,
    });

    const quotations = await listQuotations({ customerId, portalStatus: 'NOT_SUBMITTED', isCurrent: true });
    assert.equal(quotations.length, 3);
    const inquiryIds = new Set(all.inquiries.map((row) => row.id));
    for (const quotation of quotations) {
      assert.equal(portalLifecycleFromInquiry(quotation.inquiry), 'NOT_SUBMITTED');
      assert.equal(inquiryIds.has(quotation.inquiryId), true);
    }
  });

  it('keeps the same version when the inquiry moves from Draft to Submitted', async () => {
    const prisma = getPrisma();
    assert.ok(prisma);
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-LIVE`,
        customerId: historyCustomerId,
        customerName: `Portal History ${stamp}`,
        status: 'DRAFT',
        currency: 'USD',
        isCurrent: true,
        versionNo: 1,
        commercialMetadata: { portalLifecycle: 'OPEN', displayInquiryNumber: `INQ-${stamp}-LIVE` },
      },
    });
    ids.push(inquiry.id);
    await prisma.commercialInquiry.update({
      where: { id: inquiry.id },
      data: { commercialMetadata: { portalLifecycle: 'NOT_SUBMITTED', displayInquiryNumber: `INQ-${stamp}-LIVE` } },
    });
    const family = await listInquiries({
      customerId: historyCustomerId,
      isCurrent: undefined,
      page: 1,
      pageSize: 20,
    });
    assert.equal(family.inquiries.length, 1);
    assert.equal(family.inquiries[0].versionNo, 1);
    assert.equal(portalLifecycleFromInquiry(family.inquiries[0]), 'NOT_SUBMITTED');
  });

  it('keeps portal lifecycle on the customer projection', () => {
    const projected = projectInquiryForActor(
      {
        status: 'DRAFT',
        commercialMetadata: { portalLifecycle: 'NOT_SUBMITTED', calculatedLineFingerprint: 'hidden' },
        lines: [{ materialCost: 9, commercialUnitPrice: 12 }],
      },
      { userType: 'customer' }
    );
    assert.equal(portalLifecycleFromInquiry(projected), 'NOT_SUBMITTED');
    const line = projected.lines?.[0] as Record<string, unknown>;
    assert.equal('materialCost' in line, false);
    assert.equal(line.commercialUnitPrice, 12);
  });

  it('rejects portal accept when the quotation is not issued (SA-1)', async () => {
    const prisma = getPrisma();
    assert.ok(prisma);
    const actor = { id: 'portal-approve-test', name: 'Portal Approve', email: 'portal-approve@example.com', userType: 'customer', customerId: approveCustomerId, customerScopeKeys: [approveCustomerId], customerMasterIds: [approveCustomerId] };
    const number = `INQ-${stamp}-UNISSUED`;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: number,
        customerId: approveCustomerId,
        customerName: `Approve ${stamp}`,
        status: 'DRAFT',
        currency: 'USD',
        isCurrent: true,
        versionNo: 1,
        inquiryGroupKey: number,
        commercialMetadata: { portalLifecycle: 'NOT_SUBMITTED', displayInquiryNumber: number },
      },
    });
    await prisma.commercialQuotation.create({
      data: {
        quotationNumber: `QUO-${stamp}-UNISSUED`,
        inquiryId: inquiry.id,
        customerId: approveCustomerId,
        customerName: `Approve ${stamp}`,
        versionNo: 1,
        isCurrent: true,
        status: 'OPEN',
        currency: 'USD',
        commercialPricingStatus: 'PRICING_APPROVED',
        sellingPrice: 100,
        issuedAt: null,
        lines: {
          create: [{ lineNumber: 1, itemDescription: 'Test cable', quantity: 1, sellingPrice: 100 }],
        },
      },
    });
    await assert.rejects(
      () => acceptPortalInquiry(inquiry.id, actor, 'DIRECT_ORDER'),
      (err: unknown) => {
        const e = err as { code?: string; message?: string };
        assert.equal(e.code, 'INVALID_STATE');
        assert.match(String(e.message || ''), /Issue the quotation/i);
        return true;
      }
    );
    assert.equal(
      await prisma.epcSalesOrder.count({ where: { inquiryId: inquiry.id, status: { not: 'CANCELLED' } } }),
      0
    );
  });

  it('approves a calculated inquiry in place as a direct order or a sales agreement', async () => {
    const prisma = getPrisma();
    assert.ok(prisma);
    const actor = { id: 'portal-approve-test', name: 'Portal Approve', email: 'portal-approve@example.com', userType: 'customer', customerId: approveCustomerId, customerScopeKeys: [approveCustomerId], customerMasterIds: [approveCustomerId] };

    async function seed(suffix: string) {
      const number = `INQ-${stamp}-${suffix}`;
      const inquiry = await prisma!.commercialInquiry.create({
        data: {
          inquiryNumber: number,
          customerId: approveCustomerId,
          customerName: `Approve ${stamp}`,
          status: 'DRAFT',
          currency: 'USD',
          isCurrent: true,
          versionNo: 1,
          inquiryGroupKey: number,
          commercialMetadata: { portalLifecycle: 'NOT_SUBMITTED', displayInquiryNumber: number },
        },
      });
      await prisma!.commercialQuotation.create({
        data: {
          quotationNumber: `QUO-${stamp}-${suffix}`,
          inquiryId: inquiry.id,
          customerId: approveCustomerId,
          customerName: `Approve ${stamp}`,
          versionNo: 1,
          isCurrent: true,
          status: 'SUBMITTED',
          currency: 'USD',
          commercialPricingStatus: 'PRICING_APPROVED',
          sellingPrice: 100,
          issuedAt: new Date('2026-11-28T12:00:00.000Z'),
          issuedBy: 'sa1-test',
          lines: {
            create: [{ lineNumber: 1, itemDescription: 'Test cable', quantity: 1, sellingPrice: 100 }],
          },
        },
      });
      return inquiry.id;
    }

    const directId = await seed('SO');
    const direct = await acceptPortalInquiry(directId, actor, 'DIRECT_ORDER');
    assert.equal(portalLifecycleFromInquiry(direct), 'ACCEPTED');
    const directQuote = await prisma.commercialQuotation.findFirst({ where: { inquiryId: directId, isCurrent: true } });
    assert.equal(directQuote?.status, 'ACCEPTED');
    assert.equal(directQuote?.fulfillmentType, 'DIRECT_ORDER');
    const vipDrafts = await prisma.epcSalesOrder.findMany({
      where: { inquiryId: directId, status: { not: 'CANCELLED' } },
    });
    assert.equal(vipDrafts.length, 1, 'VIP portal accept still creates exactly one DRAFT order');
    assert.equal(vipDrafts[0].status, 'DRAFT');
    assert.equal(vipDrafts[0].idempotencyKey, `accept-draft:${directQuote!.id}`);
    await assert.rejects(() => acceptPortalInquiry(directId, actor, 'DIRECT_ORDER'), /already approved/);
    assert.equal(direct.versionNo, 1);
    assert.equal(
      await prisma.commercialInquiry.count({ where: { customerId: approveCustomerId, inquiryGroupKey: direct.inquiryGroupKey } }),
      1
    );

    const agreementId = await seed('SA');
    const agreement = await acceptPortalInquiry(agreementId, actor, 'SALES_AGREEMENT');
    assert.equal(portalLifecycleFromInquiry(agreement), 'ACCEPTED');
    const agreementQuote = await prisma.commercialQuotation.findFirst({ where: { inquiryId: agreementId, isCurrent: true } });
    assert.equal(agreementQuote?.status, 'ACCEPTED');
    assert.equal(agreementQuote?.fulfillmentType, 'SALES_AGREEMENT');
    assert.equal(await prisma.salesAgreement.count({ where: { quotationId: agreementQuote?.id } }), 1);
    await assert.rejects(() => acceptPortalInquiry(agreementId, actor, 'SALES_AGREEMENT'), /already approved/);
  });
});
