/**
 * Test support for Costing done on the Technical Office path: a costable cable (Cable Master, BOM, raw materials
 * with approved prices), drums, people, and a quotation walked from Sales to Costing. Every row carries the
 * stamp so a test cleans up only its own data. Used by DB tests only.
 */
import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { runQuotationFlowAction } from './quotationFlowService';
import { uploadTechnicalOffer } from './quotationFlowTechnicalRepository';

export interface CostableMasters {
  material: string;
  noBomMaterial: string;
  unapprovedMaterial: string;
  unpricedMaterial: string;
  drums: { small: string; large: string };
  rawMaterials: string[];
}

export async function seedCostableMasters(stamp: string): Promise<CostableMasters> {
  const prisma = getPrisma()!;
  const up = stamp.toUpperCase();
  const rawMaterials = [
    { code: `RM-CU-${up}`, description: `Copper rod ${stamp}`, pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: 9.2 },
    { code: `RM-INS-${up}`, description: `PVC insulation ${stamp}`, pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: 1.6 },
    { code: `RM-SH-${up}`, description: `PVC sheath ${stamp}`, pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: 1.4 },
    // No approved price: a cable using it cannot be costed.
    { code: `RM-NOPRICE-${up}`, description: `Unpriced compound ${stamp}`, pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: null },
  ];
  for (const { price, ...rm } of rawMaterials) {
    await prisma.rawMaterial.create({ data: { ...rm, priceStatus: price == null ? 'PRICE_NOT_CONFIGURED' : 'CONFIGURED', currency: 'USD', sourceBatch: stamp } });
    if (price != null) {
      await prisma.rawMaterialPrice.create({
        data: {
          rawMaterialCode: rm.code,
          price,
          currency: 'USD',
          uom: 'kg',
          priceBasis: 'PER_KG',
          workflowStatus: 'APPROVED',
          isCurrent: true,
          temporalStatus: 'EFFECTIVE',
          effectiveFrom: new Date('2026-01-01'),
          priceDate: new Date('2026-01-01'),
          approvedBy: 'test',
          approvedAt: new Date(),
          sourceBatch: stamp,
        },
      });
    }
  }
  const cable = (materialNumber: string, approvalStatus: string) => ({
    materialNumber,
    itemCode: materialNumber,
    customerCode: `CC-${materialNumber}`,
    description: `NYY 0.6/1kV 4x70 sqmm Cu/PVC/PVC ${stamp}`,
    family: 'NYY',
    voltage: '0.6/1 kV',
    conductor: 'Copper',
    conductorSize: '70',
    cores: '4',
    insulation: 'PVC',
    sheath: 'PVC',
    diameter: 36,
    weight: 3400,
    approvalStatus,
    status: 'ACTIVE' as const,
    uom: 'M',
    visibilityScope: 'GLOBAL',
    sourceBatch: stamp,
  });
  const material = `CD-${up}`;
  const noBomMaterial = `CD-NOBOM-${up}`;
  const unapprovedMaterial = `CD-DRAFT-${up}`;
  const unpricedMaterial = `CD-NOPRICE-${up}`;
  await prisma.cableMaster.create({ data: cable(material, 'APPROVED') });
  await prisma.cableMaster.create({ data: cable(noBomMaterial, 'APPROVED') });
  // Approved at release; the test turns it back to DRAFT before Costing done.
  await prisma.cableMaster.create({ data: cable(unapprovedMaterial, 'APPROVED') });
  await prisma.cableMaster.create({ data: cable(unpricedMaterial, 'APPROVED') });
  const bom = (materialNumber: string, sheathCode: string) => [
    { rawMaterialCode: `RM-CU-${up}`, consumption: 2.69, processStage: 'CONDUCTOR' },
    { rawMaterialCode: `RM-INS-${up}`, consumption: 0.42, processStage: 'INSULATION' },
    { rawMaterialCode: sheathCode, consumption: 0.55, processStage: 'SHEATH' },
  ].map((b) => ({ cableMaterialNumber: materialNumber, ...b, uom: 'kg', bomVersion: 1, sourceBatch: stamp }));
  await prisma.cableBomLine.createMany({ data: [...bom(material, `RM-SH-${up}`), ...bom(unapprovedMaterial, `RM-SH-${up}`), ...bom(unpricedMaterial, `RM-NOPRICE-${up}`)] });

  const drums = { small: `DR14-${up}`, large: `DR18-${up}` };
  await prisma.drumMaster.create({
    data: { drumCode: drums.small, drumType: 'Wooden', description: 'Wooden 1400', flange: 1400, barrel: 800, innerWidth: 900, outerWidth: 1050, capacity: 2500, maxWeight: 3500, emptyDrumNetWeightKg: 180, clearanceMm: 50, capacityUom: 'M', status: 'ACTIVE', sourceBatch: stamp },
  });
  await prisma.drumMaster.create({
    data: { drumCode: drums.large, drumType: 'Wooden', description: 'Wooden 1800', flange: 1800, barrel: 1000, innerWidth: 1100, outerWidth: 1280, capacity: 4000, maxWeight: 6000, emptyDrumNetWeightKg: 320, clearanceMm: 50, capacityUom: 'M', status: 'ACTIVE', sourceBatch: stamp },
  });
  return { material, noBomMaterial, unapprovedMaterial, unpricedMaterial, drums, rawMaterials: rawMaterials.map((r) => r.code) };
}

export async function cleanupCostableMasters(stamp: string, masters: CostableMasters | null) {
  if (!masters) return;
  const prisma = getPrisma()!;
  const materials = [masters.material, masters.noBomMaterial, masters.unapprovedMaterial, masters.unpricedMaterial];
  const runs = await prisma.costingRun.findMany({ where: { materialNumber: { in: materials } }, select: { id: true } });
  await prisma.costingLine.deleteMany({ where: { costingRunId: { in: runs.map((r) => r.id) } } }).catch(() => undefined);
  await prisma.costingRun.deleteMany({ where: { materialNumber: { in: materials } } });
  await prisma.cableEngineeringMapping.deleteMany({ where: { materialNumber: { in: materials } } });
  await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: { in: materials } } });
  await prisma.cableMaster.deleteMany({ where: { materialNumber: { in: materials } } });
  await prisma.rawMaterialPrice.deleteMany({ where: { rawMaterialCode: { in: masters.rawMaterials } } });
  await prisma.rawMaterial.deleteMany({ where: { code: { in: masters.rawMaterials } } });
  await prisma.drumMaster.deleteMany({ where: { drumCode: { in: [masters.drums.small, masters.drums.large] } } });
}

export async function testPerson(stamp: string, key: string, role: string): Promise<RequestActor> {
  const prisma = getPrisma()!;
  const roleRow = await prisma.role.findUniqueOrThrow({ where: { code: role } });
  const user = await prisma.userAccount.create({
    data: {
      username: `${key}-${stamp}`.toLowerCase(),
      email: `${key}-${stamp}@test.local`.toLowerCase(),
      fullName: `${key} ${stamp}`,
      passwordHash: 'x',
      userType: 'internal',
      roles: { create: { roleId: roleRow.id } },
    },
  });
  return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [role] };
}

export interface DrumRowInput {
  drumCode: string;
  noOfDrums: number;
  cuttingLengthM: number;
}

export function drumSchedule(rows: DrumRowInput[], tolerancePercent = 1) {
  return {
    rows: rows.map((r) => ({
      ...r,
      drumTolerancePercent: tolerancePercent,
      drumTolerancePositivePercent: tolerancePercent,
      drumToleranceNegativePercent: tolerancePercent,
    })),
    source: 'MANUAL',
    lifecycleStatus: 'CONFIRMED',
    cableTolerancePercent: tolerancePercent,
  };
}

/** A Sales quotation with the given cables, walked Sales → Technical Office → release, now with Costing. */
export async function quotationWithCosting(
  stamp: string,
  name: string,
  lines: Array<{ materialNumber: string | null; drums: DrumRowInput[] | null; tolerancePercent?: number }>,
  people: { sales: RequestActor; engineer: RequestActor },
  options: { versionA?: boolean } = {}
): Promise<{ inquiryId: string; lineIds: string[] }> {
  const prisma = getPrisma()!;
  const inquiry = await prisma.commercialInquiry.create({
    data: {
      inquiryNumber: `INQ-${stamp}-${name}`,
      customerId: `C-${stamp}`,
      customerName: `Customer ${stamp}`,
      inquiryGroupKey: `INQ-${stamp}-${name}`,
      currency: 'USD',
      createdBy: people.sales.name,
      commercialMetadata: options.versionA ? {} : { workflowChannel: 'V2_CONFIGURATION' },
      lines: {
        create: lines.map((l, i) => ({
          lineNumber: i + 1,
          materialNumber: l.materialNumber,
          cableDescription: `Cable ${i + 1} ${stamp}`,
          requestedLengthMeters: (l.drums ?? []).reduce((n, r) => n + r.noOfDrums * r.cuttingLengthM, 0) || 1000,
          requestedQuantity: 1,
          cableTolerancePercent: l.tolerancePercent ?? 1,
          drumSchedule: l.drums ? drumSchedule(l.drums, l.tolerancePercent ?? 1) : undefined,
          status: 'CABLE_VALIDATED',
        })),
      },
    },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });
  await runQuotationFlowAction(inquiry.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
  await runQuotationFlowAction(inquiry.id, { action: 'take' }, people.engineer);
  for (const line of inquiry.lines) {
    await uploadTechnicalOffer(inquiry.id, line.id, { fileName: `tds-${line.lineNumber}.pdf`, mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 test').toString('base64') }, people.engineer);
  }
  await runQuotationFlowAction(inquiry.id, { action: 'release' }, people.engineer);
  return { inquiryId: inquiry.id, lineIds: inquiry.lines.map((l) => l.id) };
}
