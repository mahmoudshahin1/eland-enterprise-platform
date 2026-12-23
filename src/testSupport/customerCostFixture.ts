import { randomBytes, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { signTestToken, type RequestActor } from '../server/auth';
import { ensureDefaultCustomerPortalPermissions } from '../server/customerPortalPermissions';

/**
 * Test support (R13-18): three companies (two ordinary, one VIP), each with one priced quotation of every offer path (the first path and the V2 path) and what follows it
 * (commitment, sales order, agreement, release). Every internal cost field holds its own recognisable value, so a test can search an
 * answer for it. Needs a test database.
 */
export interface CompanyRecords {
  customerId: string;
  code: string;
  name: string;
  /** Something only this company's records say: found in an answer to the other company, it is a leak. */
  marker: string;
  token: string;
  userId: string;
  ids: Record<'legacyInquiry' | 'legacyLine' | 'legacyQuotation' | 'v2Inquiry' | 'v2Line' | 'v2Quotation' | 'commitment' | 'salesOrder' | 'agreement' | 'release' | 'offer' | 'calculation' | 'thread', string>;
  legacyQuotationNumber: string;
}

export interface CostFixture {
  stamp: string;
  a: CompanyRecords;
  b: CompanyRecords;
  /** A company whose own process is VIP; its records are the same as the others', and recorded as Standard, as Sales makes them. */
  vip: CompanyRecords;
  /** Internal readers, by role code. */
  staff: Record<string, string>;
  /** Field name -> the value put in it. No customer may ever receive one of these values. */
  forbidden: Map<string, string>;
  /** What the customer is offered: selling prices and other values that must stay. */
  offered: { legacyUnit: string; legacyTotal: string; v2Unit: string; v2Total: string };
}

/** Values no real figure of the app reaches, one per field. */
class Secrets {
  readonly values = new Map<string, string>();
  private next = 7_310_001;
  number(field: string): number {
    const known = this.values.get(field);
    if (known) return Number(known);
    this.next += 137;
    this.values.set(field, String(this.next));
    return this.next;
  }
  text(field: string): string {
    const known = this.values.get(field);
    if (known) return known;
    const value = `ZZHIDDEN-${field.toUpperCase()}-${randomBytes(3).toString('hex')}`;
    this.values.set(field, value);
    return value;
  }
}

export async function createCostFixture(prisma: PrismaClient): Promise<CostFixture> {
  const stamp = `CCH${Date.now().toString(36)}${randomBytes(2).toString('hex')}`.toUpperCase();
  const s = new Secrets();
  const offered = { legacyUnit: '4411.25', legacyTotal: '8822.5', v2Unit: '5522.75', v2Total: '11045.5' };

  const sessionToken = async (user: { id: string; fullName: string; email: string | null; userType: string }, extra: Partial<RequestActor> = {}) => {
    const session = await prisma.userSession.create({ data: { userId: user.id, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) } });
    return signTestToken({ id: user.id, name: user.fullName, email: user.email ?? undefined, userType: user.userType, sessionId: session.id, ...extra });
  };

  const staff: Record<string, string> = {};
  let salesOwnerId = '';
  for (const code of ['SALES_MANAGER', 'SYSTEM_ADMINISTRATOR', 'COSTING_MANAGER']) {
    const role = await prisma.role.findUnique({ where: { code } });
    if (!role) continue;
    const user = await prisma.userAccount.create({
      data: { username: `${code}-${stamp}`.toLowerCase(), email: `${code}-${stamp}@test.local`.toLowerCase(), fullName: `Staff ${code}`, passwordHash: randomUUID(), userType: 'internal', roles: { create: { roleId: role.id } } },
    });
    if (code === 'SALES_MANAGER') salesOwnerId = user.id;
    staff[code] = await sessionToken(user, { roles: [code] });
  }

  /** The JSON snapshots carry the same internal values, as the real ones do. */
  const internalJson = (where: string): Prisma.InputJsonObject => ({
    materialCost: s.number('materialCost'),
    totalCost: s.number(`${where}TotalCost`),
    marginPercent: s.number('marginPercent'),
    costingRunId: s.text('costingRunId'),
    bomLines: [{ rawMaterialCode: s.text('rawMaterialCode'), cost: s.number('rawMaterialCost') }],
  });

  const pricing = (currencyTotals: { unit: string; total: string }, quotationId: string, quotationNumber: string, v2: boolean, material: string) => ({
    quotationId,
    quotationNumber,
    versionNo: 1,
    materialNumber: material,
    costingRunId: s.text('costingRunId'),
    v2CostingCalculationId: v2 ? s.text('v2CostingCalculationId') : null,
    drumPlanId: s.text('drumPlanId'),
    materialCost: s.number('materialCost'),
    currency: 'USD',
    pricingRuleRevision: s.number('pricingRuleRevision'),
    pricingRuleType: 'GROSS_MARGIN' as const,
    pricingRuleScope: 'GLOBAL' as const,
    percentageValue: s.number('percentageValue'),
    resolutionReason: s.text('resolutionReason'),
    baseSellingPrice: s.number('baseSellingPrice'),
    discountPercentage: s.number('discountPercentage'),
    discountAmount: s.number('discountAmount'),
    finalSellingPrice: currencyTotals.total,
    unitSellingPrice: currencyTotals.unit,
    freightAtCost: s.number('freightAtCost'),
    pricingStatus: 'PRICING_APPROVED' as const,
    approvalReason: s.text('approvalReason'),
    approvedBy: s.text('pricingApprovedBy'),
    alarmCodes: [s.text('alarmCodes')],
  });

  const quotationHeader = () => ({
    materialCostTotal: s.number('materialCostTotal'),
    commercialPricingStatus: 'PRICING_APPROVED',
    commerciallyApprovedBy: s.text('commerciallyApprovedBy'),
    pricingAlarmApprovalReason: s.text('pricingAlarmApprovalReason'),
    pricingAlarmApprovedCodes: [{ codes: [s.text('alarmCodes')] }],
    quotationApprovedBy: s.text('quotationApprovedBy'),
    quotationReturnReason: s.text('quotationReturnReason'),
    inquirySnapshot: internalJson('inquirySnapshot'),
    technicalOfferSnapshot: internalJson('technicalOfferSnapshot'),
  });

  const lineInternals = () => ({
    costingRunId: s.text('costingRunId'),
    materialCost: s.number('materialCost'),
    alarmCodes: [s.text('alarmCodes')],
    bomVersion: s.text('bomVersion'),
    configurationId: s.text('configurationId'),
    lineageSnapshot: internalJson('lineageSnapshot'),
    technicalSummarySnapshot: internalJson('technicalSummarySnapshot'),
  });

  async function company(key: 'a' | 'b' | 'vip'): Promise<CompanyRecords> {
    const code = `C-${stamp}-${key}`.toUpperCase();
    const name = `Company ${key} ${stamp}`;
    const marker = `ONLY-${key}-${stamp}`.toUpperCase();
    const customer = await prisma.customer.create({ data: { code, name, status: 'ACTIVE', defaultInquiryProcessCode: key === 'vip' ? 'VIP_FAST_TRACK' : 'STANDARD_WORKFLOW' } });
    const user = await prisma.userAccount.create({
      data: { username: `buyer-${key}-${stamp}`.toLowerCase(), email: `buyer-${key}-${stamp}@test.local`.toLowerCase(), fullName: `Buyer ${key}`, passwordHash: randomUUID(), userType: 'customer', customerUsers: { create: [{ customerId: customer.id, status: 'ACTIVE' }] } },
      include: { customerUsers: true },
    });
    await ensureDefaultCustomerPortalPermissions(prisma, user.customerUsers[0].id, 'test');
    const token = await sessionToken(user);
    const owner = { customerId: code, customerMasterId: customer.id, customerName: name };
    const material = `CBL-${stamp}-${key}`.toUpperCase();

    const inquiryOf = async (suffix: 'L' | 'V', metadata: Prisma.InputJsonObject) => {
      const inquiry = await prisma.commercialInquiry.create({
        data: {
          inquiryNumber: `INQ-${stamp}-${key}-${suffix}`.toUpperCase(), ...owner, status: 'SUBMITTED', projectName: marker, salesAssigneeUserId: salesOwnerId || null,
          salesOutcomeReason: s.text('salesOutcomeReason'),
          commercialMetadata: { ...metadata, submittedToSales: true, internalNote: s.text('internalNote'), costingLock: internalJson('costingLock') },
        },
      });
      const calculation = await prisma.costingCalculation.create({
        data: {
          calculationNumber: `CAL-${stamp}-${key}-${suffix}`, inquiryId: inquiry.id, materialNumber: material, costingDate: new Date(), status: 'COMPLETED',
          inputSnapshot: internalJson('calculationInput'), referenceSnapshot: internalJson('calculationReference'),
          outputSnapshot: { status: 'READY', currency: 'USD', ...internalJson('calculationOutput') },
          snapshots: { create: [{ snapshotType: 'BOM', payload: internalJson('calculationBom') }] },
        },
      });
      const line = await prisma.commercialInquiryLine.create({
        data: {
          inquiryId: inquiry.id, materialNumber: material, cableDescription: `Cable ${marker}`, requestedQuantity: 2, requestedLengthMeters: 1000,
          costingReadinessStatus: 'READY', costingRunId: s.text('costingRunId'), costingCalculationId: calculation.id, materialCost: s.number('materialCost'),
          alarmCodes: [s.text('alarmCodes')], reelCode: s.text('reelCode'), packingPlan: { note: s.text('packingPlan') },
        },
      });
      return { inquiry, line, calculation };
    };

    const legacy = await inquiryOf('L', { inquiryProcessCode: 'STANDARD_WORKFLOW' });
    const v2 = await inquiryOf('V', { workflowChannel: 'V2_CONFIGURATION', inquiryProcessCode: 'STANDARD_WORKFLOW' });

    const legacyQuotationNumber = `QUO-${stamp}-${key}-L`.toUpperCase();
    const legacyQuotation = await prisma.commercialQuotation.create({
      data: {
        quotationNumber: legacyQuotationNumber, inquiryId: legacy.inquiry.id, ...owner, ...quotationHeader(), sellingPrice: offered.legacyTotal, status: 'SUBMITTED',
        issuedAt: new Date(), commercialApprovalStatus: 'APPROVED', fulfillmentType: 'DIRECT_ORDER', validityDays: 30,
        commercialOfferSnapshot: internalJson('commercialOfferSnapshot'),
        lines: { create: [{ inquiryLineId: legacy.line.id, materialNumber: material, itemDescription: `Cable ${marker}`, quantity: 2, sellingPrice: offered.legacyTotal, costingCalculationId: legacy.calculation.id, ...lineInternals() }] },
      },
      include: { lines: true },
    });
    const legacySnapshot = await prisma.commercialPricingSnapshot.create({
      data: { quotationLineId: legacyQuotation.lines[0].id, ...pricing({ unit: offered.legacyUnit, total: offered.legacyTotal }, legacyQuotation.id, legacyQuotationNumber, false, material) },
    });
    await prisma.commercialQuotationLine.update({ where: { id: legacyQuotation.lines[0].id }, data: { pricingSnapshotId: legacySnapshot.id } });

    const v2Number = `QUO-${stamp}-${key}-V`.toUpperCase();
    const v2Quotation = await prisma.commercialQuotation.create({
      data: {
        quotationNumber: v2Number, inquiryId: v2.inquiry.id, ...owner, ...quotationHeader(), sellingPrice: offered.v2Total, status: 'SUBMITTED', workflowChannel: 'V2_CONFIGURATION',
        issuedAt: new Date(), commercialApprovalStatus: 'APPROVED', fulfillmentType: 'SALES_AGREEMENT', validityDays: 30, technicalOfferStatus: 'READY', commercialOfferStatus: 'READY',
        commercialOfferSnapshot: internalJson('commercialOfferSnapshot'),
        lines: { create: [{ inquiryLineId: v2.line.id, workflowChannel: 'V2_CONFIGURATION', materialNumber: material, itemDescription: `Cable ${marker}`, quantity: 2, plannedLengthM: 1000, sellingPrice: offered.v2Total, costingCalculationId: v2.calculation.id, ...lineInternals() }] },
      },
      include: { lines: true },
    });
    const v2Snapshot = await prisma.commercialPricingSnapshot.create({
      data: { quotationLineId: v2Quotation.lines[0].id, ...pricing({ unit: offered.v2Unit, total: offered.v2Total }, v2Quotation.id, v2Number, true, material) },
    });
    await prisma.commercialQuotationLine.update({ where: { id: v2Quotation.lines[0].id }, data: { pricingSnapshotId: v2Snapshot.id } });
    const offer = await prisma.financialOfferSnapshot.create({
      data: {
        inquiryId: v2.inquiry.id, versionNo: 1, hostQuotationId: v2Quotation.id, currencyCode: 'USD', productsTotal: offered.v2Total, shipmentTotal: 0, inquiryTotal: offered.v2Total,
        pricingSnapshotIdsJson: [v2Snapshot.id], shipmentCostSnapshotIdsJson: [], createdBy: s.text('offerCreatedBy'),
        productLines: { create: [{ inquiryLineId: v2.line.id, commercialPricingSnapshotId: v2Snapshot.id, materialNumber: material, description: `Cable ${marker}`, quantity: 2, quantityUom: 'KM', lengthMeters: 1000, unitPrice: offered.v2Unit, lineTotal: offered.v2Total, currencyCode: 'USD' }] },
      },
    });

    const orderLine = { lineNumber: 1, materialNumber: material, itemDescription: `Cable ${marker}`, configurationId: s.text('configurationId'), bomVersion: s.text('bomVersion'), costingRunId: s.text('costingRunId'), costingCalculationId: legacy.calculation.id, lineageSnapshot: internalJson('lineageSnapshot') };
    const commitment = await prisma.commercialCommitment.create({
      data: {
        commitmentNumber: `COM-${stamp}-${key}`, quotationId: legacyQuotation.id, quotationNumber: legacyQuotationNumber, quotationVersionNo: 1, inquiryId: legacy.inquiry.id, ...owner,
        fulfillmentType: 'DIRECT_ORDER', totalCommittedQuantity: 2, totalCommittedAmount: offered.legacyTotal, remainingQuantity: 2, d365RecordId: s.text('d365RecordId'), createdBy: s.text('commitmentCreatedBy'),
      },
    });
    const agreement = await prisma.salesAgreement.create({
      data: {
        agreementNumber: `AGR-${stamp}-${key}`, commitmentId: commitment.id, quotationId: legacyQuotation.id, ...owner, totalCommittedQuantity: 2, remainingQuantity: 1, d365RecordId: s.text('d365RecordId'), createdBy: s.text('agreementCreatedBy'),
        lines: { create: [{ ...orderLine, committedQuantity: 2, remainingQuantity: 1, unitPrice: offered.legacyUnit }] },
      },
    });
    const release = await prisma.agreementRelease.create({
      data: { releaseNumber: `REL-${stamp}-${key}`, agreementId: agreement.id, totalReleasedQuantity: 1, notes: s.text('releaseNotes'), createdBy: s.text('releaseCreatedBy'), lines: { create: [{ itemDescription: `Cable ${marker}`, quantity: 1, unitPrice: offered.legacyUnit }] } },
    });
    const salesOrder = await prisma.epcSalesOrder.create({
      data: {
        salesOrderNumber: `SO-${stamp}-${key}`, commitmentId: commitment.id, quotationId: legacyQuotation.id, inquiryId: legacy.inquiry.id, agreementReleaseId: release.id, orderOrigin: 'QUOTATION', orderFulfillmentMode: 'MTO', ...owner,
        d365RecordId: s.text('d365RecordId'), idempotencyKey: `${s.text('idempotencyKey')}-${key}`, createdBy: s.text('orderCreatedBy'),
        lines: { create: [{ ...orderLine, quantity: 2, unitPrice: offered.legacyUnit, netPrice: offered.legacyUnit, lineAmount: offered.legacyTotal, availableStockQuantity: s.number('availableStockQuantity') }] },
        release: { create: { poNumber: 'PO-1', financeCheckJson: internalJson('financeCheck'), technicalCheckJson: internalJson('technicalCheck'), poNote: s.text('poNote') } },
      },
    });

    for (const record of [legacy, v2]) {
      await prisma.auditEvent.createMany({
        data: [
          { entity: 'CommercialInquiry', entityId: record.inquiry.id, action: 'UPDATE', oldValue: internalJson('auditOld'), newValue: internalJson('auditNew'), actorName: 'Staff', message: 'Inquiry changed' },
          { entity: 'CommercialInquiryLine', entityId: record.line.id, action: 'UPDATE', oldValue: internalJson('auditOld'), newValue: internalJson('auditNew'), actorName: 'Staff', message: 'Line changed' },
        ],
      });
    }
    const thread = await prisma.technicalClarificationThread.create({ data: { inquiryId: legacy.inquiry.id, customerId: customer.id, quotationId: legacyQuotation.id, topic: marker, createdByUserId: salesOwnerId || user.id, visibility: 'CUSTOMER' } });
    await prisma.userNotification.create({ data: { userAccountId: user.id, title: `Offer ${marker}`, message: 'Your offer is ready.', eventCode: 'QUOTATION_ISSUED', entityType: 'CommercialQuotation', entityId: legacyQuotation.id } });

    return {
      customerId: customer.id, code, name, marker, token, userId: user.id, legacyQuotationNumber,
      ids: {
        legacyInquiry: legacy.inquiry.id, legacyLine: legacy.line.id, legacyQuotation: legacyQuotation.id, v2Inquiry: v2.inquiry.id, v2Line: v2.line.id, v2Quotation: v2Quotation.id,
        commitment: commitment.id, salesOrder: salesOrder.id, agreement: agreement.id, release: release.id, offer: offer.id, calculation: legacy.calculation.id, thread: thread.id,
      },
    };
  }

  const a = await company('a');
  const b = await company('b');
  const vip = await company('vip');
  return { stamp, a, b, vip, staff, forbidden: s.values, offered };
}
