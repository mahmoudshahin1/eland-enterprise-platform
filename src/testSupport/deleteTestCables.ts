/**
 * Test support: deletes a test's own cables with everything the database keeps for a cable (governed BOM lines, BOM lines, BOM versions,
 * cable versions, mapping). The guard on CableVersion keeps the BOM link of a real cable for good; it is lifted here for the throw-away
 * cables only, in one transaction. Test databases only.
 */
import type { PrismaClient } from '@prisma/client';

const TEST_DATABASE = /(^|[_-])(test|dev|e2e|fixtest|a\d)([_-]|$)/i;

export async function deleteTestCables(prisma: PrismaClient, materialNumber: { in: string[] } | { startsWith: string }): Promise<void> {
  if ('startsWith' in materialNumber && materialNumber.startsWith.length < 4) throw new Error('deleteTestCables: the prefix is too short.');
  const [{ name }] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database()::text AS name`;
  if (!TEST_DATABASE.test(name)) throw new Error(`deleteTestCables: ${name} is not a test database.`);
  const cable = { cableMaterialNumber: materialNumber };
  await prisma.$transaction(async (tx) => {
    await tx.governedBomLine.deleteMany({ where: cable });
    await tx.bomDuplicateObservation.deleteMany({ where: cable });
    await tx.cableBomLine.deleteMany({ where: cable });
    await tx.cableEngineeringMapping.deleteMany({ where: { materialNumber } });
    await tx.$executeRawUnsafe('ALTER TABLE "CableVersion" DISABLE TRIGGER "CableVersion_r13_guard_upd"');
    await tx.cableVersion.updateMany({ where: cable, data: { bomVersionId: null } });
    await tx.$executeRawUnsafe('ALTER TABLE "CableVersion" ENABLE TRIGGER "CableVersion_r13_guard_upd"');
    await tx.bomVersion.deleteMany({ where: cable });
    await tx.cableMaster.deleteMany({ where: { materialNumber } });
  });
}
