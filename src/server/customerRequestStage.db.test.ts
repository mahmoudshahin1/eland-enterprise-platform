import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { withCustomerRequestStages } from './customerRequestStageService';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/** The customer's "Where your request is" read from the database: custom cable states, Sales holder, issued offer. */
describe('customer request stage from the database', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CRS${Date.now().toString(36)}`;
  let salesUserId = '';

  before(async () => {
    const prisma = getPrisma()!;
    const user = await prisma.userAccount.create({
      data: { username: `sales-${stamp}`.toLowerCase(), email: `sales-${stamp}@test.local`.toLowerCase(), fullName: `Sales ${stamp}`, passwordHash: 'x' },
    });
    salesUserId = user.id;
  });

  after(async () => {
    const prisma = getPrisma()!;
    const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } }, select: { id: true } });
    const ids = inquiries.map((i) => i.id);
    await prisma.technicalOfficeRequest.deleteMany({ where: { inquiryId: { in: ids } } });
    await prisma.commercialQuotation.deleteMany({ where: { inquiryId: { in: ids } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
    await prisma.userAccount.deleteMany({ where: { id: salesUserId } });
    await disconnectPrisma();
  });

  async function inquiry(
    name: string,
    data: { status?: 'DRAFT' | 'SUBMITTED' | 'CANCELLED' | 'CLOSED'; submittedToSales?: boolean; salesHasIt?: boolean; salesOutcome?: string } = {}
  ) {
    return getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-${name}`,
        customerId: `C-${stamp}`,
        customerName: 'Eland',
        status: data.status ?? 'DRAFT',
        commercialMetadata: data.submittedToSales ? { submittedToSales: true } : {},
        salesAssigneeUserId: data.salesHasIt ? salesUserId : null,
        salesOutcome: data.salesOutcome ?? null,
      },
    });
  }

  async function cable(inquiryId: string, n: number, state: string) {
    await getPrisma()!.technicalOfficeRequest.create({
      data: {
        requestNumber: `TCR-${stamp}-${n}`,
        canonicalStatus: 'X',
        displayStatus: 'X',
        configuration: {},
        reason: 'custom cable',
        inquiryId,
        customCableState: state,
        // An engineer holds it: the customer still sees only the department.
        assignedToUserId: salesUserId,
      },
    });
  }

  it('maps each request to its stage', async () => {
    const draft = await inquiry('DRAFT');
    const sent = await inquiry('SENT', { submittedToSales: true });
    const taken = await inquiry('TAKEN', { status: 'SUBMITTED', salesHasIt: true });
    const review = await inquiry('REVIEW');
    await cable(review.id, 1, 'TO_IN_REVIEW');
    const costing = await inquiry('COSTING', { submittedToSales: true });
    await cable(costing.id, 2, 'COSTING_IN_PROGRESS');
    await cable(costing.id, 3, 'REJECTED');
    const offered = await inquiry('OFFERED', { status: 'SUBMITTED', salesHasIt: true });
    await getPrisma()!.commercialQuotation.create({
      data: { quotationNumber: `QUO-${stamp}`, inquiryId: offered.id, customerId: `C-${stamp}`, customerName: 'Eland', isCurrent: true, issuedAt: new Date() },
    });
    const cancelled = await inquiry('CANCELLED', { status: 'CANCELLED', submittedToSales: true });
    const closed = await inquiry('CLOSED', { status: 'CLOSED', submittedToSales: true, salesHasIt: true });
    // The customer cancelled this version and made a new one: Sales still held it, the stage goes with the new one.
    const replaced = await inquiry('REPLACED', { status: 'SUBMITTED', submittedToSales: true, salesHasIt: true, salesOutcome: 'CANCELLED_BY_CUSTOMER' });

    const rows = await withCustomerRequestStages(
      [draft, sent, taken, review, costing, offered, cancelled, closed, replaced].map((r) => ({ id: r.id, inquiryNumber: r.inquiryNumber }))
    );
    assert.deepEqual(
      rows.map((r) => [r.inquiryNumber.replace(`INQ-${stamp}-`, ''), r.customerStage]),
      [
        ['DRAFT', null],
        ['SENT', 'RECEIVED'],
        ['TAKEN', 'PREPARING_OFFER'],
        ['REVIEW', 'TECHNICAL_REVIEW'],
        ['COSTING', 'COSTING'],
        ['OFFERED', 'OFFER_SENT'],
        ['CANCELLED', null],
        ['CLOSED', null],
        ['REPLACED', null],
      ]
    );
    // Only the stage is added: no holder, engineer or internal note rides along.
    assert.deepEqual(Object.keys(rows[3]).sort(), ['customerStage', 'id', 'inquiryNumber']);
  });
});
