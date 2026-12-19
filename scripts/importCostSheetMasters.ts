/**
 * Import OneFlow CostSheet master data into the Eland CostSheet master tables.
 *
 *   npx tsx scripts/importCostSheetMasters.ts              # dry-run (default): reads only, prints the mapping
 *   npx tsx scripts/importCostSheetMasters.ts --apply      # writes (idempotent, never deletes rows)
 *   --dump <file> / --seed <file>                          # override the OneFlow sources
 *
 * Source (read-only): OneFlow CostSheet_Docker pg_dump snapshot, falling back to seed_master.json per section.
 * Never creates RawMaterial rows and never touches RawMaterialPrice. Rows it created are refreshed on re-run only while
 * they are still untouched by a person (updatedBy unchanged); anything else is reported and left alone.
 */
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import type { Prisma, PrismaClient } from '@prisma/client';
import {
  mapEstimateSetting,
  mapFxRates,
  fxEffectiveFrom,
  mapIncotermInsurance,
  mapMaterialCostParameter,
  mapScrapRules,
  mapVolumeTiers,
  matchDrumPrices,
  matchMaterialCodes,
} from '../src/domain/costing/costSheetImportMapping';
import { disconnectPrisma, getPrisma } from '../src/server/db';
import { storedBuyRate } from '../src/domain/currencyConversion';
import { renderImportReport, type ActionRow, type ImportSummary, type RowAction } from './lib/costSheetImportReport';
import { DEFAULT_ONEFLOW_DUMP, DEFAULT_ONEFLOW_SEED, loadOneflowCostSheetData } from './lib/oneflowCostSheetSource';

dotenv.config();

const ACTOR = 'system:oneflow-import';
const SOURCE_REF = 'OneFlow CostSheet import';
const REPORT_PATH = path.join(process.cwd(), 'docs', 'MIGRATION', 'costsheet-import-report.md');

const num = (v: unknown): number => Number(v);
const same = (a: unknown, b: number): boolean => Math.abs(num(a) - b) < 1e-9;

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** A row this import created and nobody has edited since. */
function isImportOwned(row: { sourceReference: string | null; updatedBy: string | null }): boolean {
  return row.sourceReference === SOURCE_REF && (row.updatedBy === null || row.updatedBy === ACTOR);
}

function auditActive(now: Date) {
  return {
    status: 'ACTIVE' as const,
    workflowStatus: 'ACTIVE' as const,
    isCurrent: true,
    sourceReference: SOURCE_REF,
    createdBy: ACTOR,
    updatedBy: ACTOR,
    approvedBy: ACTOR,
    approvedAt: now,
    activatedAt: now,
  };
}

async function importMaterials(
  prisma: PrismaClient,
  data: ReturnType<typeof loadOneflowCostSheetData>,
  apply: boolean,
  now: Date
): Promise<ImportSummary['materials']> {
  const eland = await prisma.rawMaterial.findMany({ select: { code: true } });
  const match = matchMaterialCodes(
    data.materials.map((m) => m.code),
    eland.map((r) => r.code)
  );
  const byCode = new Map(data.materials.map((m) => [m.code, m]));
  const rows: ImportSummary['materials']['rows'] = [];
  for (const mt of match.matched) {
    const next = mapMaterialCostParameter(byCode.get(mt.oneflowCode)!, mt.elandCode);
    const existing = await prisma.rawMaterialCostParameter.findFirst({
      where: { rawMaterialCode: mt.elandCode, isCurrent: true },
    });
    let action: RowAction = 'create';
    let note: string | undefined;
    if (existing) {
      if (!isImportOwned(existing)) {
        action = 'skipped';
        note = 'current row was created or edited outside this import';
      } else if (
        same(existing.addon, next.addon) &&
        existing.addonCurrency === next.addonCurrency &&
        same(existing.clearance, next.clearance) &&
        same(existing.clearancePct, next.clearancePct) &&
        same(existing.factor, next.factor)
      ) {
        action = 'unchanged';
      } else {
        action = 'update';
      }
    }
    if (apply && action === 'create') {
      await prisma.rawMaterialCostParameter.create({
        data: { ...next, ...auditActive(now), changeNotes: `OneFlow code ${mt.oneflowCode}` },
      });
    } else if (apply && action === 'update' && existing) {
      await prisma.rawMaterialCostParameter.update({
        where: { id: existing.id },
        data: {
          addon: next.addon,
          addonCurrency: next.addonCurrency,
          clearance: next.clearance,
          clearancePct: next.clearancePct,
          factor: next.factor,
          updatedBy: ACTOR,
        },
      });
    }
    rows.push({ item: { oneflowCode: mt.oneflowCode, elandCode: mt.elandCode }, action, note });
  }
  return { oneflowTotal: data.materials.length, match, elandTotal: eland.length, rows };
}

async function importScrapRules(
  prisma: PrismaClient,
  data: ReturnType<typeof loadOneflowCostSheetData>,
  apply: boolean,
  now: Date
): Promise<ImportSummary['scrapRules']> {
  const out: ImportSummary['scrapRules'] = [];
  for (const rule of mapScrapRules(data.scrapRules)) {
    const existing = await prisma.costingScrapRule.findUnique({ where: { code: rule.code }, include: { parts: { orderBy: { sortOrder: 'asc' } } } });
    let action: RowAction = 'create';
    let note: string | undefined;
    if (existing) {
      if (!isImportOwned(existing)) {
        action = 'skipped';
        note = 'rule exists and was edited outside this import';
      } else {
        const partsSame =
          existing.parts.length === rule.parts.length &&
          existing.parts.every((p, i) => {
            const n = rule.parts[i];
            return p.kind === n.kind && same(p.value, n.value) && p.sortOrder === n.sortOrder && p.materialGroup.join('|') === n.materialGroup.join('|');
          });
        action = partsSame && existing.ruleName === rule.ruleName ? 'unchanged' : 'update';
        if (existing.parts.length > rule.parts.length) note = `${existing.parts.length - rule.parts.length} stale part(s) are left in place (rows are never deleted)`;
      }
    }
    if (apply && (action === 'create' || action === 'update')) {
      // MATERIAL_CLASS with an OF- scope value never matches a BOM line of the legacy engine, so this import changes no existing costing result.
      const ruleId =
        existing?.id ??
        (
          await prisma.costingScrapRule.create({
            data: {
              code: rule.code,
              name: `CostSheet scrap rule ${rule.ruleName}`,
              description: 'Imported from OneFlow CostSheet. Rule scrap = sum of its parts (see CostingScrapRulePart).',
              scopeType: 'MATERIAL_CLASS',
              scopeValue: rule.code,
              ruleName: rule.ruleName,
              ...auditActive(now),
            },
          })
        ).id;
      if (existing) await prisma.costingScrapRule.update({ where: { id: ruleId }, data: { ruleName: rule.ruleName, updatedBy: ACTOR } });
      const current = existing?.parts ?? [];
      for (const [i, part] of rule.parts.entries()) {
        const data2 = { kind: part.kind, value: part.value, materialGroup: part.materialGroup, sortOrder: part.sortOrder };
        if (current[i]) await prisma.costingScrapRulePart.update({ where: { id: current[i].id }, data: data2 });
        else await prisma.costingScrapRulePart.create({ data: { scrapRuleId: ruleId, ...data2 } });
      }
    }
    out.push({ item: rule, action, note });
  }
  return out;
}

async function importTiers(
  prisma: PrismaClient,
  data: ReturnType<typeof loadOneflowCostSheetData>,
  apply: boolean,
  now: Date
): Promise<ImportSummary['tiers']> {
  const out: ImportSummary['tiers'] = [];
  for (const tier of mapVolumeTiers(data.volumeTiers)) {
    const existing = (await prisma.costingVolumeTier.findMany({ where: { isCurrent: true } })).find((t) => same(t.minMeters, tier.minMeters));
    let action: RowAction = 'create';
    let note: string | undefined;
    if (existing) {
      if (!isImportOwned(existing)) {
        action = 'skipped';
        note = 'tier exists and was edited outside this import';
      } else action = same(existing.adjFraction, tier.adjFraction) ? 'unchanged' : 'update';
    }
    if (apply && action === 'create') await prisma.costingVolumeTier.create({ data: { ...tier, ...auditActive(now) } });
    if (apply && action === 'update' && existing) {
      await prisma.costingVolumeTier.update({ where: { id: existing.id }, data: { adjFraction: tier.adjFraction, updatedBy: ACTOR } });
    }
    out.push({ item: tier, action, note });
  }
  return out;
}

async function importSettings(
  prisma: PrismaClient,
  data: ReturnType<typeof loadOneflowCostSheetData>,
  apply: boolean,
  now: Date
): Promise<ImportSummary['settings']> {
  const next = mapEstimateSetting(data.engineDefaults);
  const existing = await prisma.costingEstimateSetting.findFirst({ where: { isCurrent: true }, orderBy: { createdAt: 'desc' } });
  let action: RowAction = 'create';
  let note: string | undefined;
  if (existing) {
    if (!isImportOwned(existing)) {
      action = 'skipped';
      note = 'a current setting row exists that was not created by this import';
    } else {
      const unchanged =
        same(existing.mohPct, next.mohPct) &&
        same(existing.finPct, next.finPct) &&
        same(existing.gaPct, next.gaPct) &&
        same(existing.insuranceRate, next.insuranceRate) &&
        existing.fxBasis === next.fxBasis &&
        existing.marginMode === next.marginMode &&
        (existing.defaultMarginPct === null ? next.defaultMarginPct === null : next.defaultMarginPct !== null && same(existing.defaultMarginPct, next.defaultMarginPct));
      action = unchanged ? 'unchanged' : 'update';
    }
  }
  if (apply && action === 'create') await prisma.costingEstimateSetting.create({ data: { ...next, ...auditActive(now) } });
  if (apply && action === 'update' && existing) await prisma.costingEstimateSetting.update({ where: { id: existing.id }, data: { ...next, updatedBy: ACTOR } });
  return { item: next, action, note };
}

async function importIncoterms(prisma: PrismaClient, data: ReturnType<typeof loadOneflowCostSheetData>, apply: boolean): Promise<ImportSummary['incoterms']> {
  const eland = await prisma.incoterm.findMany({ select: { id: true, code: true, insuranceCharged: true } });
  const result = mapIncotermInsurance(data.incotermInsurance, eland.map((i) => i.code));
  const rows: ImportSummary['incoterms']['rows'] = [];
  for (const u of result.updates) {
    const row = eland.find((i) => i.code === u.elandCode)!;
    let action: RowAction = 'update';
    let note: string | undefined;
    if (row.insuranceCharged === u.insuranceCharged) action = 'unchanged';
    else if (row.insuranceCharged !== null) {
      action = 'skipped';
      note = `existing value ${row.insuranceCharged} kept`;
    }
    if (apply && action === 'update') await prisma.incoterm.update({ where: { id: row.id }, data: { insuranceCharged: u.insuranceCharged } });
    rows.push({ item: { elandCode: u.elandCode, insuranceCharged: u.insuranceCharged }, action, note });
  }
  return { result, rows };
}

async function importFx(prisma: PrismaClient, data: ReturnType<typeof loadOneflowCostSheetData>, apply: boolean, now: Date): Promise<ImportSummary['fx']> {
  const out: ImportSummary['fx'] = [];
  const today = new Date(now.toISOString().slice(0, 10));
  for (const fx of mapFxRates(data.fx, 'SELL')) {
    // The rate applies from the CBE date it was published for, not the day of the import.
    const effectiveFrom = fxEffectiveFrom(fx.rateDate, today);
    const pair = `${fx.fromCurrency}->${fx.toCurrency}`;
    const item = { code: fx.code, pair, rate: fx.rate, basis: fx.basis, rateDate: fx.rateDate };
    const governed = await prisma.costingExchangeRate.findFirst({
      where: {
        fromCurrency: fx.fromCurrency,
        toCurrency: { in: [fx.toCurrency, 'EGP'] },
        isCurrent: true,
        status: 'ACTIVE',
        workflowStatus: { in: ['ACTIVE', 'APPROVED'] },
      },
    });
    if (governed && governed.code !== fx.code) {
      out.push({ item, action: 'skipped', note: `governed rate ${governed.code} (${num(governed.rate)}) already active; not overwritten` });
      continue;
    }
    const byCode = governed ?? (await prisma.costingExchangeRate.findUnique({ where: { code: fx.code } }));
    if (byCode && !isImportOwned(byCode)) {
      out.push({ item, action: 'skipped', note: `${byCode.code} was edited outside this import` });
      continue;
    }
    const storedBuy = byCode ? storedBuyRate(byCode) : null;
    const buySame = fx.buyRate === null ? storedBuy === null : storedBuy !== null && same(storedBuy, fx.buyRate);
    const dateSame = byCode?.effectiveFrom?.getTime() === effectiveFrom.getTime();
    const action: RowAction = !byCode ? 'create' : same(byCode.rate, fx.rate) && buySame && dateSame ? 'unchanged' : 'update';
    if (apply && action === 'create') {
      await prisma.costingExchangeRate.create({
        data: {
          code: fx.code,
          name: `${fx.fromCurrency} to ${fx.toCurrency} (OneFlow ${fx.basis.toLowerCase()})`,
          description: `CBE ${fx.basis} rate carried over from OneFlow CostSheet (${fx.rateDate ?? 'undated'}).`,
          fromCurrency: fx.fromCurrency,
          toCurrency: fx.toCurrency,
          rate: fx.rate,
          // buyRate: column of migration 20261219120000 (cast until the Prisma client is generated again).
          buyRate: fx.buyRate,
          effectiveFrom,
          ...auditActive(now),
        } as Prisma.CostingExchangeRateUncheckedCreateInput,
      });
    }
    if (apply && action === 'update' && byCode) {
      await prisma.costingExchangeRate.update({
        where: { id: byCode.id },
        data: { rate: fx.rate, buyRate: fx.buyRate, effectiveFrom, updatedBy: ACTOR } as Prisma.CostingExchangeRateUpdateInput,
      });
    }
    out.push({ item, action });
  }
  return out;
}

async function importDrumPrices(prisma: PrismaClient, data: ReturnType<typeof loadOneflowCostSheetData>, apply: boolean): Promise<ImportSummary['drums']> {
  const drums = await prisma.drumMaster.findMany({ select: { id: true, drumCode: true, unitPrice: true, priceCurrency: true } });
  const matches = matchDrumPrices(data.drumPlanPrices, data.drumCatalog, drums.map((d) => d.drumCode));
  const rows: ImportSummary['drums']['rows'] = [];
  for (const m of matches) {
    if (m.status !== 'MATCHED') {
      rows.push({ item: m, action: 'skipped', note: m.status.toLowerCase().replace(/_/g, ' ') });
      continue;
    }
    const drum = drums.find((d) => d.drumCode === m.elandCode)!;
    if (drum.unitPrice !== null && !same(drum.unitPrice, m.price)) {
      rows.push({ item: m, action: 'skipped', note: `existing price ${num(drum.unitPrice)} kept` });
      continue;
    }
    const action: RowAction = drum.unitPrice !== null ? 'unchanged' : 'update';
    if (apply && action === 'update') await prisma.drumMaster.update({ where: { id: drum.id }, data: { unitPrice: m.price, priceCurrency: 'EGP' } });
    rows.push({ item: m, action });
  }
  return { plansFound: data.drumPlanPrices.length, rows };
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL is not configured');
  const now = new Date();
  const data = loadOneflowCostSheetData({ dumpPath: argValue('--dump') ?? DEFAULT_ONEFLOW_DUMP, seedPath: argValue('--seed') ?? DEFAULT_ONEFLOW_SEED });

  const summary: ImportSummary = {
    mode: apply ? 'APPLY' : 'DRY-RUN',
    generatedAt: now.toISOString(),
    sources: data.sources,
    warnings: data.warnings,
    materials: await importMaterials(prisma, data, apply, now),
    scrapRules: await importScrapRules(prisma, data, apply, now),
    tiers: await importTiers(prisma, data, apply, now),
    settings: await importSettings(prisma, data, apply, now),
    incoterms: await importIncoterms(prisma, data, apply),
    fx: await importFx(prisma, data, apply, now),
    drums: await importDrumPrices(prisma, data, apply),
  };

  const report = renderImportReport(summary);
  console.log(report);
  if (fs.existsSync(path.dirname(REPORT_PATH))) {
    fs.writeFileSync(REPORT_PATH, report, 'utf8');
    console.log(`Report written to ${path.relative(process.cwd(), REPORT_PATH)}`);
  }
  if (!apply) console.log('Dry-run only: nothing was written. Re-run with --apply to write.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => disconnectPrisma());
