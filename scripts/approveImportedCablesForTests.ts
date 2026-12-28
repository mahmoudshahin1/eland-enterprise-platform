/**
 * Test databases only: approves the cables of `npm run import:masters` as the seeded Technical Office manager, so the suites that price official
 * cables find them approved. On a real server a manager or Section Head does it on Technical Office, Cable import. Safe to run again.
 */
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../src/server/db';
import { cableMasterRightsOf } from '../src/server/cableLibrary/cableMasterRights';
import { decideImportedCables, importedCablesWaiting } from '../src/server/cableLibrary/importedCablesWaiting';
import type { RequestActor } from '../src/server/auth';
import { decideTestAccountSeed } from './lib/testDatabaseGuard.mjs';

dotenv.config();

async function main() {
  // The name of the database decides, with no opt-in: a trial or real database is approved on the screen.
  const allowed = decideTestAccountSeed({ databaseUrl: process.env.DATABASE_URL, databaseUrlUnpooled: process.env.DATABASE_URL_UNPOOLED, nodeEnv: process.env.NODE_ENV });
  if ('reason' in allowed) throw new Error(`Refusing: ${allowed.reason}`);
  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL is required');
  const user = await prisma.userAccount.findUnique({ where: { email: 'to.manager@energya.local' }, select: { id: true, fullName: true, email: true } });
  if (!user) throw new Error('The test Technical Office manager is missing: run npm run seed:test-accounts first.');
  const actor: RequestActor = { id: user.id, name: user.fullName, email: user.email, userType: 'internal', role: 'TECHNICAL_OFFICE_MANAGER', roles: ['TECHNICAL_OFFICE_MANAGER'] };
  for (const batch of await importedCablesWaiting(prisma, actor, await cableMasterRightsOf(actor))) {
    const done = await decideImportedCables(batch.batchId, { decision: 'APPROVE', fingerprint: batch.fingerprint }, actor);
    console.log(`[test-masters] ${done.cables.length} cables of ${batch.fileName} approved as ${user.email}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(disconnectPrisma);
