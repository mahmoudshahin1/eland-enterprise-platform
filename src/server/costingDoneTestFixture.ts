/**
 * Test support for Costing done on the Technical Office path: a costable cable (Cable Master, BOM, raw materials
 * with approved prices), drums, people, and a quotation walked from Sales to Costing. Every row carries the
 * stamp so a test cleans up only its own data. Used by DB tests only.
 */
import { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import { buildPricingScopeKey } from '../domain/commercialPricingEngine';
import type { RequestActor } from './auth';
import { runQuotationFlowAction } from './quotationFlowService';
import { REQUEST_FILE } from './requestFileTestFixture';
import { updateTechnicalOfficeLine, uploadTechnicalOffer } from './quotationFlowTechnicalRepository';

export interface CostableMasters {
  material: string;
  /** A second costable cable (same BOM), for a line whose cable the Technical Office changes. */
  altMaterial: string;
  /** Its BOM has a market copper raw material, costed at the header's (or the published) copper rate. */
  copperMaterial: string;
  /** Its BOM lines have no consumption: nothing to cost. */
  zeroMaterial: string;
  noBomMaterial: string;
  unapprovedMaterial: string;
  unpricedMaterial: string;
  /** small and large are priced; unpriced has no price in the Drum Master; free is priced at 0. */
  drums: { small: string; large: string; unpriced: string; free: string };
  rawMaterials: string[];
  /** Id of the costing setting this fixture created, when none was active. */
  settingId: string | null;
  /** Id of the USD to LE rate this fixture created, when none was governed. */
  fxRateId: string | null;
}

export async function seedCostableMasters(stamp: string): Promise<CostableMasters> {
  const prisma = getPrisma()!;
  const up = stamp.toUpperCase();
  const rawMaterials = [
    // Named so its description never matches the copper/aluminium metal-name detection (metalOf): it is deliberately
    // a STANDARD_RAW_MATERIAL priced like any other raw material, not the metal/LME path RM-CUM below exercises.
    { code: `RM-CU-${up}`, description: `Conductor core ${stamp}`, pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: 9.2 },
    { code: `RM-INS-${up}`, description: `PVC insulation ${stamp}`, pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: 1.6 },
    { code: `RM-SH-${up}`, description: `PVC sheath ${stamp}`, pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: 1.4 },
    // No approved price: a cable using it cannot be costed.
    { code: `RM-NOPRICE-${up}`, description: `Unpriced compound ${stamp}`, pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: null },
    // Market copper: priced from the LME rate on the quotation header, never from a raw material price.
    { code: `RM-CUM-${up}`, description: `Copper conductor ${stamp}`, pricingCategory: 'MARKET_METAL_COPPER', metalType: 'COPPER', uom: 'kg', price: null },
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
  const altMaterial = `CD-ALT-${up}`;
  const copperMaterial = `CD-CUM-${up}`;
  const zeroMaterial = `CD-ZERO-${up}`;
  for (const extra of [altMaterial, copperMaterial, zeroMaterial]) await prisma.cableMaster.create({ data: cable(extra, 'APPROVED') });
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
  await prisma.cableBomLine.createMany({ data: [...bom(material, `RM-SH-${up}`), ...bom(unapprovedMaterial, `RM-SH-${up}`), ...bom(unpricedMaterial, `RM-NOPRICE-${up}`), ...bom(altMaterial, `RM-SH-${up}`)] });
  await prisma.cableBomLine.createMany({
    data: [
      { cableMaterialNumber: copperMaterial, rawMaterialCode: `RM-CUM-${up}`, consumption: 2.69, processStage: 'CONDUCTOR' },
      { cableMaterialNumber: copperMaterial, rawMaterialCode: `RM-INS-${up}`, consumption: 0.42, processStage: 'INSULATION' },
      { cableMaterialNumber: zeroMaterial, rawMaterialCode: `RM-INS-${up}`, consumption: 0, processStage: 'INSULATION' },
    ].map((b) => ({ ...b, uom: 'kg', bomVersion: 1, sourceBatch: stamp })),
  });

  const drums = { small: `DR14-${up}`, large: `DR18-${up}`, unpriced: `DR18X-${up}`, free: `DR18F-${up}` };
  await prisma.drumMaster.create({
    data: { drumCode: drums.small, drumType: 'Wooden', description: 'Wooden 1400', flange: 1400, barrel: 800, innerWidth: 900, outerWidth: 1050, capacity: 2500, maxWeight: 3500, emptyDrumNetWeightKg: 180, clearanceMm: 50, capacityUom: 'M', status: 'ACTIVE', unitPrice: 150, priceCurrency: 'USD', sourceBatch: stamp },
  });
  await prisma.drumMaster.create({
    data: { drumCode: drums.large, drumType: 'Wooden', description: 'Wooden 1800', flange: 1800, barrel: 1000, innerWidth: 1100, outerWidth: 1280, capacity: 4000, maxWeight: 6000, emptyDrumNetWeightKg: 320, clearanceMm: 50, capacityUom: 'M', status: 'ACTIVE', unitPrice: 260, priceCurrency: 'USD', sourceBatch: stamp },
  });
  await prisma.drumMaster.create({
    data: { drumCode: drums.unpriced, drumType: 'Wooden', description: 'Wooden 1800 (no price)', flange: 1800, barrel: 1000, innerWidth: 1100, outerWidth: 1280, capacity: 4000, maxWeight: 6000, emptyDrumNetWeightKg: 320, clearanceMm: 50, capacityUom: 'M', status: 'ACTIVE', sourceBatch: stamp },
  });
  await prisma.drumMaster.create({
    data: { drumCode: drums.free, drumType: 'Wooden', description: 'Wooden 1800 (returnable, no charge)', flange: 1800, barrel: 1000, innerWidth: 1100, outerWidth: 1280, capacity: 4000, maxWeight: 6000, emptyDrumNetWeightKg: 320, clearanceMm: 50, capacityUom: 'M', status: 'ACTIVE', unitPrice: 0, priceCurrency: 'USD', sourceBatch: stamp },
  });
  const { settingId, fxRateId } = await ensureCostingReferenceData(stamp);
  // Sales prices the main cable with an approved 20% gross-margin rule for the test customer and that cable only.
  await prisma.commercialPricingRule.create({
    data: {
      ruleCode: `GM20-${up}`, ruleName: `Gross margin 20% ${stamp}`, scope: 'CUSTOMER_CABLE_SPECIFIC', ruleType: 'GROSS_MARGIN',
      customerId: `C-${stamp}`, cableMaterialNumber: material,
      scopeKey: buildPricingScopeKey({ scope: 'CUSTOMER_CABLE_SPECIFIC', currency: 'USD', customerId: `C-${stamp}`, cableMaterialNumber: material }),
      percentageValue: 20, currency: 'USD', priority: 100, workflowStatus: 'APPROVED', status: 'ACTIVE', isCurrent: true,
      effectiveFrom: new Date('2026-01-01'), approvedBy: 'test', approvedAt: new Date(),
    },
  });
  return { material, altMaterial, copperMaterial, zeroMaterial, noBomMaterial, unapprovedMaterial, unpricedMaterial, drums, rawMaterials: rawMaterials.map((r) => r.code), settingId, fxRateId };
}

export async function cleanupCostableMasters(stamp: string, masters: CostableMasters | null) {
  if (!masters) return;
  const prisma = getPrisma()!;
  const materials = [masters.material, masters.altMaterial, masters.copperMaterial, masters.zeroMaterial, masters.noBomMaterial, masters.unapprovedMaterial, masters.unpricedMaterial];
  const runs = await prisma.costingRun.findMany({ where: { materialNumber: { in: materials } }, select: { id: true } });
  await prisma.costingLine.deleteMany({ where: { costingRunId: { in: runs.map((r) => r.id) } } }).catch(() => undefined);
  await prisma.costingRun.deleteMany({ where: { materialNumber: { in: materials } } });
  await prisma.cableEngineeringMapping.deleteMany({ where: { materialNumber: { in: materials } } });
  await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: { in: materials } } });
  await prisma.cableMaster.deleteMany({ where: { materialNumber: { in: materials } } });
  await prisma.rawMaterialPrice.deleteMany({ where: { rawMaterialCode: { in: masters.rawMaterials } } });
  await prisma.rawMaterial.deleteMany({ where: { code: { in: masters.rawMaterials } } });
  await prisma.drumMaster.deleteMany({ where: { drumCode: { in: Object.values(masters.drums) } } });
  await prisma.commercialPricingRule.deleteMany({ where: { cableMaterialNumber: { in: materials } } });
  await removeCostingReferenceData(masters);
}

/** The costing setting and USD to LE rate the costing engine needs; added only when the database has none. */
export async function ensureCostingReferenceData(stamp: string): Promise<{ settingId: string | null; fxRateId: string | null }> {
  const prisma = getPrisma()!;
  const up = stamp.toUpperCase();
  // The costing engine needs one ACTIVE costing setting; add one only when the database has none.
  const activeSetting = await prisma.costingEstimateSetting.findFirst({ where: { status: 'ACTIVE', isCurrent: true, workflowStatus: { in: ['APPROVED', 'ACTIVE'] } } });
  const settingId = activeSetting
    ? null
    : (
        await prisma.costingEstimateSetting.create({
          data: { mohPct: 0.05, finPct: 0.02, gaPct: 0.03, insuranceRate: 0.003, fxBasis: 'SELL', marginMode: 'MARGIN_ON_PRICE', status: 'ACTIVE', workflowStatus: 'ACTIVE', isCurrent: true, activatedAt: new Date(), sourceReference: `costing-done-test-${stamp}`, createdBy: 'test' },
        })
      ).id;
  // Costing works in LE: USD prices need one governed USD to LE rate; add one only when none is governed.
  const governedUsd = await prisma.costingExchangeRate.findFirst({
    where: { fromCurrency: 'USD', toCurrency: { in: ['LE', 'EGP'] }, isCurrent: true, status: 'ACTIVE', workflowStatus: { in: ['APPROVED', 'ACTIVE'] } },
  });
  const fxRateId = governedUsd
    ? null
    : (
        await prisma.costingExchangeRate.create({
          data: { code: `USD-LE-${up}`, name: `USD to LE ${stamp}`, fromCurrency: 'USD', toCurrency: 'LE', rate: 50, status: 'ACTIVE', workflowStatus: 'ACTIVE', isCurrent: true, effectiveFrom: new Date('2026-01-01'), sourceReference: `costing-done-test-${stamp}`, createdBy: 'test' },
        })
      ).id;
  return { settingId, fxRateId };
}

export async function removeCostingReferenceData(ref: { settingId: string | null; fxRateId: string | null } | null) {
  if (!ref) return;
  const prisma = getPrisma()!;
  if (ref.fxRateId) await prisma.costingExchangeRate.deleteMany({ where: { id: ref.fxRateId } });
  if (ref.settingId) await prisma.costingEstimateSetting.deleteMany({ where: { id: ref.settingId } });
}


/** Deletes test quotations; their locked costing calculations pin V2 plans, so those go first. */
export async function deleteTestInquiries(inquiryNumberPrefix: string) {
  const prisma = getPrisma()!;
  const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: inquiryNumberPrefix } }, select: { id: true } });
  const ids = inquiries.map((i) => i.id);
  if (ids.length === 0) return;
  await prisma.commercialInquiryLine.updateMany({ where: { inquiryId: { in: ids } }, data: { costingCalculationId: null } });
  await prisma.commercialQuotation.deleteMany({ where: { inquiryId: { in: ids } } });
  await prisma.costingCalculation.deleteMany({ where: { inquiryId: { in: ids } } });
  await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
}

/**
 * B4: Approve pricing is limited to the Sales managers of the quotation's region (salesManagersInRegion, no fallback), so a test
 * whose Sales manager approves puts them in a Sales team of that region (quotationWithCosting sends LOCAL). The team's
 * code ends with the stamp: deleteSalesTeams(stamp) removes it.
 */
export async function joinSalesTeam(stamp: string, user: RequestActor, region: 'LOCAL' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA'): Promise<string> {
  const prisma = getPrisma()!;
  const department = await prisma.orgDepartment.upsert({ where: { code: 'SALES' }, update: {}, create: { code: 'SALES', name: 'Sales' } });
  const team = await prisma.orgTeam.create({
    data: { departmentId: department.id, code: `S-${region}-${user.id}-${stamp}`, name: `Sales ${region} ${stamp}`, marketRegion: region },
  });
  await prisma.orgTeamMember.create({ data: { teamId: team.id, userId: user.id!, position: 'MANAGER' } });
  return team.id;
}

/** One Technical Office team of these people (a Section Head acts for the own team). `deleteTechnicalOfficeTeam(stamp)` removes it. */
export async function technicalOfficeTeam(stamp: string, region: 'LOCAL' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA', ...users: RequestActor[]): Promise<string> {
  const prisma = getPrisma()!;
  const department = await prisma.orgDepartment.upsert({ where: { code: 'TECHNICAL_OFFICE' }, update: {}, create: { code: 'TECHNICAL_OFFICE', name: 'Technical Office' } });
  const team = await prisma.orgTeam.create({
    data: { departmentId: department.id, code: `TO-${region}-${stamp}`, name: `Technical Office ${region} ${stamp}`, marketRegion: region, members: { create: users.map((u) => ({ userId: u.id!, position: 'ENGINEER' })) } },
  });
  return team.id;
}
export const deleteTechnicalOfficeTeams = (stamp: string) => getPrisma()!.orgTeam.deleteMany({ where: { code: { startsWith: 'TO-', endsWith: `-${stamp}` } } });

/** Removes the Sales teams joinSalesTeam made for this stamp (their members first). */
export async function deleteSalesTeams(stamp: string): Promise<void> {
  const prisma = getPrisma()!;
  const teams = await prisma.orgTeam.findMany({ where: { code: { startsWith: 'S-', endsWith: `-${stamp}` } }, select: { id: true } });
  const ids = teams.map((t) => t.id);
  await prisma.orgTeamMember.deleteMany({ where: { teamId: { in: ids } } });
  await prisma.orgTeam.deleteMany({ where: { id: { in: ids } } });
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

export function drumSchedule(rows: DrumRowInput[], tolerancePercent = 1, negativeTolerancePercent = tolerancePercent) {
  return {
    rows: rows.map((r) => ({
      ...r,
      drumTolerancePercent: tolerancePercent,
      drumTolerancePositivePercent: tolerancePercent,
      drumToleranceNegativePercent: negativeTolerancePercent,
    })),
    source: 'MANUAL',
    lifecycleStatus: 'CONFIRMED',
    cableTolerancePercent: tolerancePercent,
  };
}

/**
 * A Sales quotation with the given cables, walked Sales → Technical Office → release, now with Costing.
 * With engineerSavesDrums the drums (and the − tolerance) are saved by the engineer through the Technical Office
 * page's line save, as Cutting & Drums does (the line's requestedQuantity then becomes the drum count); otherwise
 * they are written on the line when it is created.
 */
export async function quotationWithCosting(
  stamp: string,
  name: string,
  lines: Array<{ materialNumber: string | null; drums: DrumRowInput[] | null; tolerancePercent?: number; negativeTolerancePercent?: number }>,
  people: { sales: RequestActor; engineer: RequestActor },
  options: { versionA?: boolean; engineerSavesDrums?: boolean; /** R13-5: stop with the engineer holding the quotation, before any technical offer and before release. */ stopBeforeRelease?: boolean } = {}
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
      attachments: { create: [REQUEST_FILE] },
      lines: {
        create: lines.map((l, i) => ({
          lineNumber: i + 1,
          materialNumber: l.materialNumber,
          cableDescription: `Cable ${i + 1} ${stamp}`,
          requestedLengthMeters: (l.drums ?? []).reduce((n, r) => n + r.noOfDrums * r.cuttingLengthM, 0) || 1000,
          requestedQuantity: 1,
          cableTolerancePercent: l.tolerancePercent ?? 1,
          drumSchedule: l.drums && !options.engineerSavesDrums ? drumSchedule(l.drums, l.tolerancePercent ?? 1, l.negativeTolerancePercent) : undefined,
          status: 'CABLE_VALIDATED',
        })),
      },
    },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });
  await runQuotationFlowAction(inquiry.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
  await runQuotationFlowAction(inquiry.id, { action: 'take' }, people.engineer);
  if (options.engineerSavesDrums) {
    for (const [i, line] of inquiry.lines.entries()) {
      const l = lines[i];
      if (!l.drums) continue;
      await updateTechnicalOfficeLine(
        inquiry.id,
        line.id,
        {
          cableTolerancePercent: l.tolerancePercent ?? 1,
          ...(l.negativeTolerancePercent !== undefined ? { cableToleranceNegativePercent: l.negativeTolerancePercent } : {}),
          drumSchedule: { rows: l.drums, source: 'MANUAL' },
        },
        people.engineer
      );
    }
  }
  if (options.stopBeforeRelease) return { inquiryId: inquiry.id, lineIds: inquiry.lines.map((l) => l.id) };
  for (const line of inquiry.lines) {
    await uploadTechnicalOffer(inquiry.id, line.id, { fileName: `tds-${line.lineNumber}.pdf`, mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 test').toString('base64') }, people.engineer);
  }
  // A line given with no cable or no drums stands for a quotation released before Release asked for them (24 December).
  const before = inquiry.lines.filter((line, i) => !options.versionA && (!lines[i].materialNumber || !lines[i].drums?.length));
  if (before.length) {
    const anyCable = lines.find((l) => l.materialNumber)?.materialNumber ?? 'ANY';
    for (const line of before) {
      await prisma.commercialInquiryLine.update({ where: { id: line.id }, data: { materialNumber: line.materialNumber ?? anyCable, drumSchedule: drumSchedule([{ drumCode: 'ANY', noOfDrums: 1, cuttingLengthM: 1 }]) } });
    }
  }
  await runQuotationFlowAction(inquiry.id, { action: 'release' }, people.engineer);
  for (const line of before) {
    await prisma.commercialInquiryLine.update({ where: { id: line.id }, data: { materialNumber: line.materialNumber, drumSchedule: (line.drumSchedule as object | null) ?? Prisma.DbNull } });
  }
  return { inquiryId: inquiry.id, lineIds: inquiry.lines.map((l) => l.id) };
}
