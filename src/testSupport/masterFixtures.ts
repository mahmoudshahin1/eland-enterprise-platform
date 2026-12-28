/** Test support: rows several database suites count on. Each call adds only what is missing. Test databases only. */
import type { PrismaClient } from '@prisma/client';
import { I4_FIXTURE_CABLE_ROW as ROW, I4_FIXTURE_EXISTING_MATERIAL } from '../fixtures/increment4/cableMasterFixtures';

/** The approved fixture cable that the increment 4 suite imports and leaves in the database. */
export async function ensureI4FixtureCable(prisma: PrismaClient): Promise<void> {
  await prisma.cableMaster.upsert({
    where: { materialNumber: I4_FIXTURE_EXISTING_MATERIAL },
    update: { approvalStatus: 'APPROVED' },
    create: {
      materialNumber: I4_FIXTURE_EXISTING_MATERIAL,
      itemCode: ROW['Item Code'],
      customerCode: ROW['Specification Code'],
      description: ROW['Cable Desc'],
      weight: ROW['Total Cable Weight'],
      diameter: ROW['Cable Diameter'],
      family: ROW['Cable Family'],
      voltage: ROW.Voltage,
      conductor: 'Copper',
      conductorSize: ROW['Conductor Size'],
      cores: ROW['Core Count'],
      insulation: ROW.Insulation,
      screen: ROW.Screen,
      armour: ROW.Armour,
      sheath: ROW.Sheath,
      standard: ROW.Standard,
      uom: ROW.UOM,
      status: 'ACTIVE',
      approvalStatus: 'APPROVED',
    },
  });
}

/**
 * The packing rules of the migration are dated with the database server's own clock. On a server that keeps Egypt time a new database reads
 * them as starting two or three hours from now; here they start at once.
 */
export async function startPackingRulesNow(prisma: PrismaClient): Promise<void> {
  const past = new Date(Date.now() - 86_400_000);
  await prisma.packingOption.updateMany({ where: { createdBy: null, validFrom: { gt: new Date() } }, data: { validFrom: past } });
}
