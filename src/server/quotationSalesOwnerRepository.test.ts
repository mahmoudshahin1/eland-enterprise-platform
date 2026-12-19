import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Prisma } from '@prisma/client';
import { loadQuotationSalesOwners, loadSalesOwnersOfFamilies, type SalesOwnerFamilyRow } from './quotationSalesOwnerRepository';

interface FakeUser {
  id: string;
  email: string;
  fullName: string;
  userType: string;
  roles: Array<{ role: { code: string } }>;
}

const rep = (id: string, email: string, fullName: string): FakeUser => ({ id, email, fullName, userType: 'internal', roles: [{ role: { code: 'SALES_REPRESENTATIVE' } }] });

/**
 * A stand-in for the two reads the owner rules make, matching as Postgres does: `in` lists compare exactly
 * (case-sensitive), as the userAccount query in loadSalesOwnersOfFamilies asks.
 */
function fakeDb(users: FakeUser[], sends: Array<{ inquiryId: string; actorUserId: string }> = []) {
  type In = { in: string[] };
  type UserWhere = { OR: Array<{ id?: In; email?: In; fullName?: In }> };
  return {
    quotationFlowEvent: {
      findMany: async ({ where }: { where: { inquiryId: In } }) => sends.filter((s) => where.inquiryId.in.includes(s.inquiryId)),
    },
    userAccount: {
      findMany: async ({ where }: { where: UserWhere }) =>
        users.filter((u) =>
          where.OR.some((c) => (c.id && c.id.in.includes(u.id)) || (c.email && c.email.in.includes(u.email)) || (c.fullName && c.fullName.in.includes(u.fullName)))
        ),
    },
  } as unknown as Prisma.TransactionClient;
}

const version = (id: string, createdBy: string): SalesOwnerFamilyRow => ({ id, versionNo: 1, createdBy, commercialMetadata: {} });

describe('Sales owners read in a batch match the creator as one quotation alone does (B1)', () => {
  // Stored with capitals: the users query matches a name only as stored or in lower case.
  const mixedCase = rep('u-mixed', 'Mona.Rep@Energya.test', 'Mona Rep');

  it('an email in another case is not matched just because another quotation of the page loaded that user', async () => {
    const exact = [version('q-exact', 'Mona.Rep@Energya.test')];
    const otherCase = [version('q-other', 'MONA.REP@ENERGYA.TEST')];
    const db = fakeDb([mixedCase]);

    const alone = await loadQuotationSalesOwners(db, otherCase);
    assert.deepEqual(alone.ownerUserIds, [], 'alone, the users query does not find the other-case email');

    const [withExact, withOther] = await loadSalesOwnersOfFamilies(db, [exact, otherCase]);
    assert.deepEqual(withExact.ownerUserIds, ['u-mixed']);
    assert.equal(withExact.source, 'CREATED');
    assert.deepEqual(withOther, alone, 'the batch gives the same answer as the quotation alone');
  });

  it('a user loaded as a sender of another quotation is not matched by a looser email', async () => {
    const sent = [version('q-sent', 'Customer portal')];
    const otherCase = [version('q-other', 'mona.rep@energya.test')];
    const db = fakeDb([mixedCase], [{ inquiryId: 'q-sent', actorUserId: 'u-mixed' }]);
    const [bySend, byName] = await loadSalesOwnersOfFamilies(db, [sent, otherCase]);
    assert.deepEqual(bySend.ownerUserIds, ['u-mixed']);
    assert.equal(bySend.source, 'SENT');
    assert.deepEqual(byName, await loadQuotationSalesOwners(db, otherCase));
    assert.deepEqual(byName.ownerUserIds, []);
  });

  it('still matches the email in lower case, the email as stored, the full name and the id', async () => {
    const lower = rep('u-lower', 'sara.rep@energya.test', 'Sara Rep');
    const db = fakeDb([mixedCase, lower]);
    const families = [
      [version('a', 'SARA.REP@ENERGYA.TEST')],
      [version('b', 'Mona.Rep@Energya.test')],
      [version('c', 'Sara Rep')],
      [version('d', 'u-mixed')],
    ];
    const batch = await loadSalesOwnersOfFamilies(db, families);
    assert.deepEqual(
      batch.map((o) => o.ownerUserIds),
      [['u-lower'], ['u-mixed'], ['u-lower'], ['u-mixed']]
    );
    for (const [i, family] of families.entries()) assert.deepEqual(batch[i], await loadQuotationSalesOwners(db, family), `family ${i}`);
  });
});
