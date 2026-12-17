import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { getOrCreateSupportChatSession } from './supportChatRepository';
import type { RequestActor } from './auth';

dotenv.config();

/**
 * Clean-install finding: the customer's first visit to /customer/support asked for the chat twice at once; both
 * find-or-create calls missed, both created, and one answered 500 with a raw unique-constraint error. Now every
 * call gets the one chat.
 */
describe('Support chat: two first-visit calls at once', { skip: getPrisma() ? false : 'PostgreSQL is not configured' }, () => {
  const code = `CHATRACE-${Date.now()}`;
  let customerId = '';
  // A customer actor without a user id: its scope comes from the token claims (customerMasterIds).
  let actor: RequestActor;

  before(async () => {
    const prisma = getPrisma()!;
    const customer = await prisma.customer.create({ data: { code, name: 'Chat Race Customer' } });
    customerId = customer.id;
    actor = {
      email: `chat-race-${Date.now()}@test.local`,
      name: 'Rana Customer',
      userType: 'customer',
      roles: ['CUSTOMER_USER'],
      permissionCodes: ['COMMERCIAL:SERVICE_CASE:VIEW', 'COMMERCIAL:SERVICE_CASE:CREATE', 'COMMERCIAL:SERVICE_CASE:UPDATE'],
      customerMasterIds: [customerId],
      customerCode: code,
    };
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.supportChatMessage.deleteMany({ where: { session: { customerId } } });
    await prisma.supportChatSession.deleteMany({ where: { customerId } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await disconnectPrisma();
  });

  for (const channel of ['AI_ASSISTANT', 'ENGINEER'] as const) {
    it(`concurrent opens of the ${channel} chat all succeed with the same chat`, async () => {
      const prisma = getPrisma()!;
      for (let round = 0; round < 3; round += 1) {
        await prisma.supportChatMessage.deleteMany({ where: { session: { customerId, channel } } });
        await prisma.supportChatSession.deleteMany({ where: { customerId, channel } });
        const results = await Promise.allSettled(Array.from({ length: 6 }, () => getOrCreateSupportChatSession(actor, channel)));
        const failures = results.filter((r) => r.status === 'rejected').map((r) => String((r as PromiseRejectedResult).reason));
        assert.deepEqual(failures, [], 'no call failed');
        const sessions = results.map((r) => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof getOrCreateSupportChatSession>>>).value);
        assert.equal(new Set(sessions.map((s) => s.id)).size, 1, 'every call got the same chat');
        assert.equal(await prisma.supportChatSession.count({ where: { customerId, channel } }), 1);
        if (channel === 'AI_ASSISTANT') {
          for (const s of sessions) assert.equal(s.messages.filter((m) => m.role === 'ASSISTANT').length, 1, 'one greeting');
        }
      }
    });
  }
});
