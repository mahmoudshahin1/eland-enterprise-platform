/**
 * R13-0 rule 7 (D8): UserAccount.isHeadOfSales is Admin-only to set, audited, and is the only source the Sales
 * dashboard scope reads — no managedRegions-count heuristic, no name/email comparison.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import dotenv from 'dotenv';
import { getPrisma } from './db';
import { getUserById, updateUser } from './identityAdminRepository';
import { isUserHeadOfSales } from './quotationSalesOwnerRepository';
import { INITIAL_ROLES, PERMISSION_CATALOG, permissionCode } from '../domain/permissionCatalog';
import { deriveLegacyPermissions } from '../domain/rbacCompatibility';
import type { RequestActor } from './auth';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

function actorFor(key: string, role: string): RequestActor {
  const def = INITIAL_ROLES.find((r) => r.code === role);
  assert.ok(def, `${role} is in the role catalog`);
  // SYSTEM_ADMINISTRATOR has no permissionFilter: it is granted every permission directly (see identityService.ts).
  const codes = role === 'SYSTEM_ADMINISTRATOR'
    ? PERMISSION_CATALOG.map(permissionCode)
    : PERMISSION_CATALOG.filter(def!.permissionFilter!).map(permissionCode);
  return {
    id: `u-hos-${key}`,
    name: `HOS ${key}`,
    email: `hos-${key}@energya.com`,
    userType: 'internal',
    role,
    roles: [role],
    permissionCodes: codes,
    permissions: deriveLegacyPermissions(codes) as unknown as Record<string, boolean>,
  };
}

describe('D8: isHeadOfSales is Admin-only, audited, and the only Head-of-Sales source', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `HOS${Date.now().toString(36)}`;
  const admin = actorFor('admin', 'SYSTEM_ADMINISTRATOR');
  const rep = actorFor('rep', 'SALES_REPRESENTATIVE');

  it('an Admin can set isHeadOfSales, and it is audited with the before/after value', async () => {
    const prisma = getPrisma()!;
    const user = await prisma.userAccount.create({
      data: {
        email: `hos-target-${stamp}@energya.com`,
        username: `hos-target-${stamp}`,
        fullName: 'HOS Target',
        passwordHash: 'x',
        userType: 'internal',
        department: 'Sales',
      },
    });
    assert.equal(user.isHeadOfSales, false, 'migration leaves the flag false by default');

    await updateUser(user.id, { isHeadOfSales: true }, admin);

    const after = await prisma.userAccount.findUnique({ where: { id: user.id } });
    assert.equal(after?.isHeadOfSales, true);

    const events = await prisma.auditEvent.findMany({
      where: { entity: 'UserAccount', entityId: user.id, action: 'UPDATE_USER' },
      orderBy: { at: 'desc' },
      take: 1,
    });
    assert.equal(events.length, 1, 'the change is audited');
    assert.equal((events[0].oldValue as { isHeadOfSales?: boolean })?.isHeadOfSales, false);
    assert.equal((events[0].newValue as { isHeadOfSales?: boolean })?.isHeadOfSales, true);

    const safe = await getUserById(user.id);
    assert.equal(safe?.isHeadOfSales, true, 'the safe-user serialization carries the flag');
  });

  it('a non-Admin cannot set isHeadOfSales', async () => {
    const prisma = getPrisma()!;
    const user = await prisma.userAccount.create({
      data: {
        email: `hos-guard-${stamp}@energya.com`,
        username: `hos-guard-${stamp}`,
        fullName: 'HOS Guard',
        passwordHash: 'x',
        userType: 'internal',
        department: 'Sales',
      },
    });
    await assert.rejects(
      () => updateUser(user.id, { isHeadOfSales: true }, rep),
      (err: any) => err.code === 'UNAUTHORIZED'
    );
    const after = await prisma.userAccount.findUnique({ where: { id: user.id } });
    assert.equal(after?.isHeadOfSales, false, 'refused: the flag is unchanged');
  });

  it('isUserHeadOfSales reads exactly the stored flag (no managedRegions or name/email heuristic)', async () => {
    const prisma = getPrisma()!;
    const flagged = await prisma.userAccount.create({
      data: {
        email: `hos-flagged-${stamp}@energya.com`,
        username: `hos-flagged-${stamp}`,
        fullName: 'Eng. Someone Else',
        passwordHash: 'x',
        userType: 'internal',
        department: 'Sales',
        isHeadOfSales: true,
      },
    });
    const notFlagged = await prisma.userAccount.create({
      data: {
        email: `hos-notflagged-${stamp}@energya.com`,
        username: `hos-notflagged-${stamp}`,
        // Same display name style as a real Head of Sales would have — proves there is no name-based match.
        fullName: 'Eng. Someone Else',
        passwordHash: 'x',
        userType: 'internal',
        department: 'Sales',
      },
    });
    assert.equal(await isUserHeadOfSales(prisma, flagged.id), true);
    assert.equal(await isUserHeadOfSales(prisma, notFlagged.id), false);
    assert.equal(await isUserHeadOfSales(prisma, 'does-not-exist'), false);
  });
});
