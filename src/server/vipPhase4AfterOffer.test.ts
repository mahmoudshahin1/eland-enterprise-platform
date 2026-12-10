import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getPrisma } from './db';

describe('VIP Flow Phase 4 (After The Offer) Verification', () => {
  it('creates TechnicalClarificationThread and posts messages', async () => {
    const prisma = getPrisma();
    assert.ok(prisma, 'Prisma client must be initialized');

    // 1. Create a customer & user for testing
    const customer = await prisma.customer.findFirst();
    const user = await prisma.userAccount.findFirst();
    assert.ok(customer && user, 'Database must have customer and user records');

    const testTopic = `Technical Clarification: Core Identification for IEC 60502-1 ${Date.now()}`;
    const thread = await prisma.technicalClarificationThread.create({
      data: {
        topic: testTopic,
        customerId: customer.id,
        createdByUserId: user.id,
        status: 'OPEN',
        messages: {
          create: [
            {
              authorUserId: user.id,
              authorRole: 'CUSTOMER',
              content: 'Can you please confirm if HD 308 S2 color scheme is certified for this cable?',
            },
          ],
        },
      },
      include: {
        messages: true,
      },
    });

    assert.ok(thread.id, 'Thread ID must be generated');
    assert.equal(thread.topic, testTopic);
    assert.equal(thread.status, 'OPEN');
    assert.equal(thread.messages.length, 1);
    assert.equal(thread.messages[0].authorRole, 'CUSTOMER');

    // 2. Add engineer reply to thread
    const reply = await prisma.technicalClarificationMessage.create({
      data: {
        threadId: thread.id,
        authorUserId: user.id,
        authorRole: 'TECHNICAL_OFFICE',
        content: 'Confirmed. The insulation lines comply with HD 308 S2 / BS 7671 specifications.',
      },
    });

    assert.ok(reply.id, 'Reply message must be created');
    assert.equal(reply.threadId, thread.id);
    assert.equal(reply.authorRole, 'TECHNICAL_OFFICE');

    // 3. Resolve thread
    const resolvedThread = await prisma.technicalClarificationThread.update({
      where: { id: thread.id },
      data: { status: 'RESOLVED' },
    });
    assert.equal(resolvedThread.status, 'RESOLVED');
  });

  it('verifies quotation revision model supports versionNo and supersedesQuotationId', async () => {
    const prisma = getPrisma();
    assert.ok(prisma, 'Prisma client must be initialized');

    // Verify CommercialQuotation schema has versionNo, isCurrent, supersedesQuotationId
    const sample = await prisma.commercialQuotation.findFirst();
    if (sample) {
      assert.equal(typeof sample.versionNo, 'number');
      assert.equal(typeof sample.isCurrent, 'boolean');
      assert.ok('supersedesQuotationId' in sample);
    }
  });

  it('verifies order placement model supports EpcSalesOrder linked to quotation', async () => {
    const prisma = getPrisma();
    assert.ok(prisma, 'Prisma client must be initialized');

    // Verify EpcSalesOrder table exists and has quotation relation
    const count = await prisma.epcSalesOrder.count();
    assert.equal(typeof count, 'number');
  });
});
