// Approve container dimensions, activate the container algorithm and add packing profiles for the E2E drums
// (eland_e2e only), so the Technical Office page can calculate containers.
import { getPrisma, disconnectPrisma } from '/home/user/wt-ui/src/server/db';
import { createContainerTypeVersion } from '/home/user/wt-ui/src/server/containerMasterRepository';
import { activateAlgorithmConfiguration } from '/home/user/wt-ui/src/server/algorithmConfigurationRepository';
import { createPackingProfile } from '/home/user/wt-ui/src/server/packingProfileRepository';
if (!/\/eland_e2e(\?|$)/.test(process.env.DATABASE_URL || '')) throw new Error('Refusing: DATABASE_URL must point at eland_e2e');
const prisma = getPrisma()!;
const actor = { id: 'e2e-seed', name: 'E2E seed', email: 'e2e-seed@energya.local', userType: 'internal', roles: ['SYSTEM_ADMINISTRATOR'] } as any;
const dims: Record<string, { usableLengthMm: number; internalWidthMm: number; payloadCapacityKg: number }> = {
  '20 STD': { usableLengthMm: 5898, internalWidthMm: 2352, payloadCapacityKg: 21700 },
  '40 STD': { usableLengthMm: 12032, internalWidthMm: 2352, payloadCapacityKg: 26700 },
  '40 HQ': { usableLengthMm: 12001, internalWidthMm: 2351, payloadCapacityKg: 25000 },
};
const types = await prisma.containerType.findMany({ include: { versions: { where: { isCurrent: true } } } });
for (const t of types) {
  const v = t.versions[0];
  const d = v && dims[v.parityLabel];
  if (!d || v.dimensionsStatus === 'APPROVED') continue;
  await createContainerTypeVersion(t.code ?? t.id, { parityLabel: v.parityLabel, ...d, dimensionsStatus: 'APPROVED' }, actor).catch(async (e) => {
    await createContainerTypeVersion(t.id, { parityLabel: v.parityLabel, ...d, dimensionsStatus: 'APPROVED' }, actor);
  });
}
const cfg = await prisma.algorithmConfiguration.findFirst();
if (cfg) await activateAlgorithmConfiguration(cfg.id, actor).catch((e) => console.log('activate:', e.message));
const drums = await prisma.drumMaster.findMany({ where: { drumCode: { startsWith: 'E2E-' } } });
for (const d of drums) {
  const exists = await prisma.drumPackingProfile.findFirst({ where: { drumCode: d.drumCode } }).catch(() => null);
  if (exists) continue;
  const flange = Number(d.flange);
  await createPackingProfile({ drumCode: d.drumCode, packedLengthMm: flange, packedWidthMm: Number(d.outerWidth), packedHeightMm: flange }, actor).catch((e) => console.log('packing', d.drumCode, e.message));
}
console.log((await prisma.containerTypeVersion.findMany({ where: { isCurrent: true }, select: { parityLabel: true, dimensionsStatus: true } })));
console.log('algorithm configs', await prisma.algorithmConfiguration.findMany({ select: { status: true } }), 'packing', await prisma.drumPackingProfile.count());
await disconnectPrisma();
