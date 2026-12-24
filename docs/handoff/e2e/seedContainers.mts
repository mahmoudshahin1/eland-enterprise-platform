// Approve container dimensions, activate the container algorithm and add packing profiles for the E2E drums
// (an _e2e database only), so the Technical Office page can calculate containers. App: E2E_APP_ROOT.
import { appImport, assertE2eDatabase } from './e2eEnv.mjs';
await assertE2eDatabase();
const { getPrisma, disconnectPrisma } = await appImport('src/server/db.ts');
const { createContainerTypeVersion } = await appImport('src/server/containerMasterRepository.ts');
const { activateAlgorithmConfiguration } = await appImport('src/server/algorithmConfigurationRepository.ts');
const { createPackingProfile } = await appImport('src/server/packingProfileRepository.ts');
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
