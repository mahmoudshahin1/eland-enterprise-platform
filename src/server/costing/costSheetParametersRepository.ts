/**
 * Costing Configuration data of the CostSheet estimate: raw-material cost parameters, scrap rules and parts, volume
 * tiers, estimate settings, drum prices and incoterm insurance flags. Repository layer: Prisma reads and writes only.
 * These tables are edited in place (no versioning); exchange rates keep their own versioned admin.
 */
import { getPrisma } from '../db';

function db() {
  const prisma = getPrisma();
  if (!prisma) throw Object.assign(new Error('PostgreSQL is not configured or not reachable.'), { code: 'DB_UNAVAILABLE' });
  return prisma;
}

const ACTIVE = { status: 'ACTIVE' as const, isCurrent: true };
const toNumber = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));
const stamp = (actor: string) => ({ updatedBy: actor });

/** Input values are validated by the route; these assertions only guard the data types. */
export interface RawMaterialParameterInput {
  rawMaterialCode: string;
  addon: number;
  addonCurrency: string | null;
  clearance: number;
  clearancePct: number;
  factor: number;
}

export async function listRawMaterialParameters() {
  const prisma = db();
  const rows = await prisma.rawMaterialCostParameter.findMany({ where: ACTIVE, orderBy: { rawMaterialCode: 'asc' } });
  const materials = await prisma.rawMaterial.findMany({
    where: { code: { in: rows.map((r) => r.rawMaterialCode) } },
    select: { code: true, description: true },
  });
  const description = new Map(materials.map((m) => [m.code, m.description]));
  return rows.map((r) => ({
    id: r.id,
    rawMaterialCode: r.rawMaterialCode,
    description: description.get(r.rawMaterialCode) ?? '',
    addon: Number(r.addon),
    addonCurrency: r.addonCurrency,
    clearance: Number(r.clearance),
    clearancePct: Number(r.clearancePct),
    factor: Number(r.factor),
  }));
}

export async function saveRawMaterialParameter(input: RawMaterialParameterInput, actor: string) {
  const prisma = db();
  const material = await prisma.rawMaterial.findUnique({ where: { code: input.rawMaterialCode }, select: { code: true } });
  if (!material) throw Object.assign(new Error(`Raw material ${input.rawMaterialCode} does not exist.`), { code: 'NOT_FOUND' });
  const data = {
    addon: input.addon,
    addonCurrency: input.addonCurrency,
    clearance: input.clearance,
    clearancePct: input.clearancePct,
    factor: input.factor,
  };
  const current = await prisma.rawMaterialCostParameter.findFirst({ where: { rawMaterialCode: input.rawMaterialCode, ...ACTIVE } });
  if (current) {
    await prisma.rawMaterialCostParameter.update({ where: { id: current.id }, data: { ...data, ...stamp(actor) } });
  } else {
    await prisma.rawMaterialCostParameter.create({
      data: { rawMaterialCode: input.rawMaterialCode, ...data, workflowStatus: 'ACTIVE', activatedAt: new Date(), createdBy: actor, updatedBy: actor },
    });
  }
}

export interface ScrapPartInput {
  kind: 'PERCENT' | 'FIXED_LENGTH_M' | 'PER_CUT_M' | 'FIXED_MASS_KG';
  value: number;
  materialGroup: string[];
}

export async function listScrapRules() {
  const rows = await db().costingScrapRule.findMany({
    where: { ruleName: { not: null }, isCurrent: true },
    include: { parts: { orderBy: { sortOrder: 'asc' } } },
    orderBy: { ruleName: 'asc' },
  });
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    ruleName: r.ruleName as string,
    name: r.name,
    active: r.status === 'ACTIVE',
    parts: r.parts.map((p) => ({ kind: p.kind, value: Number(p.value), materialGroup: p.materialGroup })),
  }));
}

export async function saveScrapRule(input: { id?: string; ruleName: string; name: string; active: boolean; parts: ScrapPartInput[] }, actor: string) {
  const prisma = db();
  return prisma.$transaction(async (tx) => {
    let id = input.id;
    if (id) {
      await tx.costingScrapRule.update({
        where: { id },
        data: { name: input.name, status: input.active ? 'ACTIVE' : 'INACTIVE', ...stamp(actor) },
      });
      await tx.costingScrapRulePart.deleteMany({ where: { scrapRuleId: id } });
    } else {
      const created = await tx.costingScrapRule.create({
        data: {
          code: `CS-${input.ruleName}`,
          name: input.name,
          ruleName: input.ruleName,
          workflowStatus: 'ACTIVE',
          status: input.active ? 'ACTIVE' : 'INACTIVE',
          activatedAt: new Date(),
          createdBy: actor,
          updatedBy: actor,
        },
      });
      id = created.id;
    }
    await tx.costingScrapRulePart.createMany({
      data: input.parts.map((p, index) => ({ scrapRuleId: id as string, kind: p.kind, value: p.value, materialGroup: p.materialGroup, sortOrder: index })),
    });
    return id;
  });
}

export async function listVolumeTiers() {
  const rows = await db().costingVolumeTier.findMany({ where: { isCurrent: true }, orderBy: { minMeters: 'asc' } });
  return rows.map((r) => ({ id: r.id, minMeters: Number(r.minMeters), adjFraction: Number(r.adjFraction), active: r.status === 'ACTIVE' }));
}

export async function saveVolumeTier(input: { id?: string; minMeters: number; adjFraction: number; active: boolean }, actor: string) {
  const prisma = db();
  const data = { minMeters: input.minMeters, adjFraction: input.adjFraction, status: input.active ? ('ACTIVE' as const) : ('INACTIVE' as const) };
  if (input.id) {
    await prisma.costingVolumeTier.update({ where: { id: input.id }, data: { ...data, ...stamp(actor) } });
    return;
  }
  await prisma.costingVolumeTier.create({ data: { ...data, workflowStatus: 'ACTIVE', activatedAt: new Date(), createdBy: actor, updatedBy: actor } });
}

export interface EstimateSettingInput {
  mohPct: number;
  finPct: number;
  gaPct: number;
  insuranceRate: number;
  fxBasis: 'SELL' | 'BUY';
  marginMode: 'MARGIN_ON_PRICE' | 'MARKUP_ON_COST';
  defaultMarginPct: number | null;
}

export async function getEstimateSetting() {
  const row = await db().costingEstimateSetting.findFirst({ where: ACTIVE, orderBy: { versionNo: 'desc' } });
  if (!row) return null;
  return {
    id: row.id,
    mohPct: Number(row.mohPct),
    finPct: Number(row.finPct),
    gaPct: Number(row.gaPct),
    insuranceRate: Number(row.insuranceRate),
    fxBasis: row.fxBasis,
    marginMode: row.marginMode,
    defaultMarginPct: toNumber(row.defaultMarginPct),
  };
}

export async function saveEstimateSetting(input: EstimateSettingInput, actor: string) {
  const prisma = db();
  const current = await prisma.costingEstimateSetting.findFirst({ where: ACTIVE, orderBy: { versionNo: 'desc' } });
  if (current) {
    await prisma.costingEstimateSetting.update({ where: { id: current.id }, data: { ...input, ...stamp(actor) } });
    return;
  }
  await prisma.costingEstimateSetting.create({ data: { ...input, workflowStatus: 'ACTIVE', activatedAt: new Date(), createdBy: actor, updatedBy: actor } });
}

export async function listDrumPrices() {
  const rows = await db().drumMaster.findMany({ where: { status: 'ACTIVE' }, orderBy: { drumCode: 'asc' } });
  return rows.map((r) => ({
    drumCode: r.drumCode,
    description: r.description ?? r.drumType ?? '',
    unitPrice: toNumber(r.unitPrice),
    priceCurrency: r.priceCurrency,
  }));
}

export async function saveDrumPrice(input: { drumCode: string; unitPrice: number | null; priceCurrency: string | null }) {
  const prisma = db();
  const drum = await prisma.drumMaster.findUnique({ where: { drumCode: input.drumCode }, select: { id: true } });
  if (!drum) throw Object.assign(new Error(`Drum ${input.drumCode} does not exist.`), { code: 'NOT_FOUND' });
  await prisma.drumMaster.update({ where: { id: drum.id }, data: { unitPrice: input.unitPrice, priceCurrency: input.priceCurrency } });
}

export async function listIncotermInsurance() {
  const rows = await db().incoterm.findMany({ where: { active: true }, orderBy: { code: 'asc' } });
  return rows.map((r) => ({ code: r.code, name: r.name, insuranceCharged: r.insuranceCharged }));
}

export async function saveIncotermInsurance(input: { code: string; insuranceCharged: boolean | null }, actor: string) {
  const prisma = db();
  const row = await prisma.incoterm.findUnique({ where: { code: input.code }, select: { id: true } });
  if (!row) throw Object.assign(new Error(`Incoterm ${input.code} does not exist.`), { code: 'NOT_FOUND' });
  await prisma.incoterm.update({ where: { id: row.id }, data: { insuranceCharged: input.insuranceCharged, ...stamp(actor) } });
}

export async function listActiveCurrencyCodes(): Promise<string[]> {
  const rows = await db().costingCurrency.findMany({ where: { status: 'ACTIVE' }, orderBy: { code: 'asc' }, select: { code: true } });
  return rows.map((r) => r.code);
}
