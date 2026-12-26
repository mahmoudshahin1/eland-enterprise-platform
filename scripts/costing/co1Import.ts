/**
 * CO-1b-e: import FX, Cu/Al, metalType, and non-metal prices for the three demo cables.
 * Writes only through existing repositories. Safe to re-run (idempotent by sourceReference).
 *
 *   npx tsx scripts/costing/co1Import.ts --dry-run
 *   npx tsx scripts/costing/co1Import.ts
 */
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { disconnectPrisma, getPrisma } from '../../src/server/db';
import {
  createCostingExchangeRate,
  submitCostingExchangeRate,
  approveCostingExchangeRate,
} from '../../src/server/costingExchangeRateRepository';
import {
  createMarketMetalImport,
  approveMarketMetalImport,
  publishMarketMetalImport,
  listMarketMetalImports,
} from '../../src/server/marketMetalImportRepository';
import { updateRawMaterial } from '../../src/server/masterDataRepository';
import {
  createRawMaterialPriceDraft,
  processPriceWorkflowAction,
} from '../../src/server/governanceRepository';
import { saveEstimateSetting, getEstimateSetting } from '../../src/server/costing/costSheetParametersRepository';
import { loadCostSheetInput } from '../../src/server/costing/costSheetInputRepository';
import { computeCostSheetEstimate } from '../../src/domain/costing/costSheetEstimate';
import {
  buildFxContextFromCommercialMetadata,
  type GovernedExchangeRateRecord,
} from '../../src/domain/currencyConversion';
import { buildInquiryMetalPricingFromMetadata } from '../../src/domain/inquiryMetalPricing';
import { resolveInquiryMetalPricingForCosting } from '../../src/domain/cableMetalPriceResolution';
import { getPublishedCableMetalQuotes } from '../../src/server/marketMetalPriceDefaultRepository';
import { fetchOneFlowCbeRates, fetchOneFlowWestmetallLme } from './oneflowMarketFetch';

dotenv.config();

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DRY = process.argv.includes('--dry-run');
const DEMO_CABLES = ['10009541', '10010451', '10009526'] as const;
const FX_SOURCE =
  'OneFlow dump energya-quotation-data-2026-11-23, CBE rates fetched 2026-11-23 22:57';
const LME_SOURCE_LIVE =
  'Westmetall (third-party republisher of LME settlement data, not an official LME feed)';
const DUMP_MASTER = 'OneFlow material master (dump 2026-11-23)';
const DUMP_EFFECTIVE_FROM = '2026-11-23';
const DUMP_BLOB = '97ab2e242493304a21d073a2c5cb7b7d1a0bc09c';
/** CO-1e durability: temporary price bump source; must never remain current. */
const POST_CALC_CHANGE_SOURCE = `${DUMP_MASTER} (post-calc change)`;
const DURABILITY_RESTORE_COMMENT = 'CO-1e durability restored';

const ACTOR = {
  id: 'prod-admin-1',
  name: 'Production System Administrator',
  email: 'admin@energya.com',
  username: 'admin',
};

type PriceRow = {
  code: string;
  price: number;
  currency: string;
  uom: 'MT' | 'PCS' | 'KG';
  source: string;
  kind: 'master' | 'fixture' | 'floor' | 'metal-unused' | 'skip';
  skipReason?: string;
  dumpDescription?: string;
  elandDescription?: string;
};

function log(msg: string, extra?: unknown) {
  if (extra !== undefined) console.log(msg, typeof extra === 'string' ? extra : JSON.stringify(extra, null, 2));
  else console.log(msg);
}

function dockerPsql(db: string, sql: string): string {
  const tmp = path.join(process.env.TEMP || '/tmp', `co1-${Date.now()}-${Math.random().toString(36).slice(2)}.sql`);
  fs.writeFileSync(tmp, sql, 'utf8');
  try {
    execFileSync('docker', ['cp', tmp, 'eland-demo-pg18:/tmp/co1-q.sql'], { stdio: 'pipe' });
    return execFileSync(
      'docker',
      ['exec', 'eland-demo-pg18', 'psql', '-U', 'eland', '-d', db, '-t', '-A', '-F', '|', '-f', '/tmp/co1-q.sql'],
      { encoding: 'utf8' }
    ).trim();
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* ignore */
    }
  }
}

function restoreDumpThrowaway(): { fx: { date: string; USD: { buy: number; sell: number }; EUR: { buy: number; sell: number }; GBP: { buy: number; sell: number }; fetched: string }; metal: { CU: number; AL: number; date: string }; materials: Array<{ code: string; description: string; price: number; currency: string; metal: string; addon: number }> } {
  const dumpPath = path.join(process.env.TEMP || '/tmp', 'co1a.dump');
  const dumpBuf = execFileSync('git', ['cat-file', '-p', DUMP_BLOB], { cwd: ROOT });
  fs.writeFileSync(dumpPath, dumpBuf);
  dockerPsql('postgres', 'DROP DATABASE IF EXISTS co1a_throwaway;');
  dockerPsql('postgres', 'CREATE DATABASE co1a_throwaway;');
  execFileSync('docker', ['cp', dumpPath, 'eland-demo-pg18:/tmp/co1a.dump'], { stdio: 'pipe' });
  execFileSync(
    'docker',
    ['exec', 'eland-demo-pg18', 'pg_restore', '-U', 'eland', '-d', 'co1a_throwaway', '--no-owner', '--no-acl', '/tmp/co1a.dump'],
    { stdio: 'pipe' }
  );

  const ratesRaw = dockerPsql('co1a_throwaway', `SELECT data::text FROM app_doc WHERE name='rates';`);
  const rates = JSON.parse(ratesRaw) as { fetched: string; fx: { date: string; USD: { buy: number; sell: number }; EUR: { buy: number; sell: number }; GBP: { buy: number; sell: number } } };

  const metalLines = dockerPsql(
    'co1a_throwaway',
    `SELECT metal || '|' || cash_offer || '|' || price_date FROM sql_metal ORDER BY metal;`
  )
    .split(/\r?\n/)
    .filter(Boolean);
  const metal: { CU: number; AL: number; date: string } = { CU: 0, AL: 0, date: '' };
  for (const line of metalLines) {
    const [m, offer, d] = line.split('|');
    if (m === 'CU') metal.CU = Number(offer);
    if (m === 'AL') metal.AL = Number(offer);
    metal.date = d;
  }

  const matLines = dockerPsql(
    'co1a_throwaway',
    `SELECT code || '|' || replace(description, '|', '/') || '|' || coalesce(price::text,'') || '|' || coalesce(currency,'') || '|' || coalesce(metal,'') || '|' || coalesce(addon::text,'0') FROM sql_materials ORDER BY code;`
  )
    .split(/\r?\n/)
    .filter(Boolean);
  const materials = matLines.map((line) => {
    const [code, description, price, currency, metalCode, addon] = line.split('|');
    return {
      code,
      description,
      price: Number(price),
      currency,
      metal: metalCode || '',
      addon: Number(addon) || 0,
    };
  });

  dockerPsql('postgres', 'DROP DATABASE IF EXISTS co1a_throwaway;');
  try {
    execFileSync('docker', ['exec', 'eland-demo-pg18', 'rm', '-f', '/tmp/co1a.dump', '/tmp/co1-q.sql'], { stdio: 'pipe' });
  } catch {
    /* ignore */
  }
  try {
    fs.unlinkSync(dumpPath);
  } catch {
    /* ignore */
  }

  return {
    fx: { ...rates.fx, fetched: rates.fetched },
    metal,
    materials,
  };
}

function normalizeDesc(s: string) {
  return s
    .toLowerCase()
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/[^\w\s./()-]/g, '')
    .trim();
}

function descriptionsMatch(a: string, b: string) {
  return normalizeDesc(a) === normalizeDesc(b);
}

async function loadBomUoms(prisma: NonNullable<ReturnType<typeof getPrisma>>) {
  const rows = await prisma.governedBomLine.findMany({
    where: { cableMaterialNumber: { in: [...DEMO_CABLES] }, status: 'APPROVED' },
    select: { cableMaterialNumber: true, rawMaterialCode: true, uom: true },
  });
  const byCode = new Map<string, Set<string>>();
  for (const r of rows) {
    const set = byCode.get(r.rawMaterialCode) || new Set<string>();
    set.add(r.uom);
    byCode.set(r.rawMaterialCode, set);
  }
  return { rows, byCode };
}

function resolvePriceUnit(bomUoms: Set<string> | undefined): { uom: 'MT' | 'PCS' | 'KG'; ok: boolean; reason?: string } {
  if (!bomUoms || bomUoms.size === 0) return { uom: 'MT', ok: false, reason: 'no BOM UOM on demo cables' };
  const units = [...bomUoms];
  if (units.every((u) => u.toLowerCase() === 'kg')) return { uom: 'MT', ok: true };
  if (units.every((u) => u.toUpperCase() === 'PCS')) {
    return { uom: 'PCS', ok: false, reason: 'BOM UOM is PCS; CostSheet engine skips non-kg BOM lines (costSheetInputRepository.ts:151-153)' };
  }
  if (units.every((u) => u.toLowerCase() === 'm2')) {
    return { uom: 'MT', ok: false, reason: 'BOM UOM is m2; CostSheet engine skips non-kg BOM lines' };
  }
  return { uom: 'MT', ok: false, reason: `mixed/unknown BOM UOM: ${units.join(',')}` };
}

function buildPricePlan(
  elandMaterials: Array<{ code: string; description: string }>,
  dumpMaterials: Array<{ code: string; description: string; price: number; currency: string; metal: string; addon: number }>,
  bomUoms: Map<string, Set<string>>
): { prices: PriceRow[]; floor: { code: string; price: number; currency: string }; cr01Addon: number } {
  const dumpByCode = new Map(dumpMaterials.map((m) => [m.code, m]));
  const elandByCode = new Map(elandMaterials.map((m) => [m.code, m]));
  const floorRow = dumpMaterials
    .filter((m) => !m.metal && m.price > 0)
    .sort((a, b) => a.price - b.price || a.code.localeCompare(b.code))[0];
  const floor = { code: floorRow.code, price: floorRow.price, currency: floorRow.currency === 'EGP' ? 'LE' : floorRow.currency };

  const needed = new Set<string>();
  for (const [, set] of bomUoms) {
    /* collect from rows separately */
  }
  for (const code of [
    'A-EC02', 'A-EC03', 'A-EC04', 'AFD175', 'CR01', 'CuT02', 'CX05', 'HB02', 'HF27', 'HF30', 'ML04',
    'MP02', 'MP03', 'MP04', 'MP05', 'MP06', 'MP07', 'PS03', 'PT06', 'RC03', 'SC01', 'SC02',
    'TP01', 'WN50', 'WN70', 'WN81', 'WN90', 'WS08', 'WS21', 'XL02', 'XL08', 'YN01',
  ]) {
    needed.add(code);
  }

  const proxies: Record<string, { proxyCode: string; note: string }> = {
    'A-EC04': { proxyCode: 'A-EC05', note: 'End Cap 055 mm' },
    AFD175: { proxyCode: 'AFS120', note: 'AL Double Side Copolymer Coated Tape' },
    CX05: { proxyCode: 'MP08', note: 'XLPE Catalyst Masterbatch' },
    HB02: { proxyCode: 'HF02', note: 'Thermosetting compound Low smoke halogen free' },
    HF27: { proxyCode: 'HF02', note: 'Thermosetting compound Low smoke halogen free' },
    HF30: { proxyCode: 'HF06', note: 'Thermosetting compound Low smoke halogen BLACK' },
    ML04: { proxyCode: 'MP04', note: 'XLPE MASTER BATCH Black (not LSHF)' },
    PS03: { proxyCode: 'PE02', note: 'MDPE Sheathing Compound' },
    PT06: { proxyCode: 'BT01', note: 'Polyester Binder Tape 0.025mm' },
    RC03: { proxyCode: 'YF01', note: 'Ripcord Nylon Yarn 1000 Denier' },
    WN50: { proxyCode: 'WS02', note: 'Non-Conductive Water Blocking Tape 0.2mm' },
    WN70: { proxyCode: 'WS02', note: 'Non-Conductive Water Blocking Tape 0.2mm' },
    WN81: { proxyCode: 'WS02', note: 'Non-Conductive Water Blocking Tape 0.2mm' },
    WN90: { proxyCode: 'WS02', note: 'Non-Conductive Water Blocking Tape 0.2mm' },
    WS08: { proxyCode: 'WS01', note: 'S.C.T Longitudnal Water Penetration Over Conductor' },
    WS21: { proxyCode: 'WS03', note: 'Semi-conductive Water Blocking' },
    XL08: { proxyCode: 'XL01', note: 'Cross linked Polyethylene (XLPE) insulation for L.V cables' },
    YN01: { proxyCode: 'YF03', note: 'Water Blocking Yarn 3000 Denier' },
  };

  const prices: PriceRow[] = [];
  const cr01 = dumpByCode.get('CR01');
  const cr01Addon = cr01?.addon ?? 0;

  for (const code of [...needed].sort()) {
    const eland = elandByCode.get(code);
    const unit = resolvePriceUnit(bomUoms.get(code));
    if (code === 'CR01' || code === 'CuT02') {
      if (code === 'CR01' && cr01 && cr01.price > 0) {
        prices.push({
          code,
          price: cr01.price,
          currency: 'USD',
          uom: 'MT',
          source: `${DUMP_MASTER} (stored unused: OneFlow metal rows use LME + addon, not sql_materials.price; CR01 addon=${cr01Addon})`,
          kind: 'metal-unused',
          dumpDescription: cr01.description,
          elandDescription: eland?.description,
        });
      } else {
        prices.push({
          code,
          price: 0,
          currency: 'USD',
          uom: 'MT',
          source: 'LME copper cash',
          kind: 'skip',
          skipReason: 'metal — priced from published LME, no RawMaterialPrice write',
          elandDescription: eland?.description,
        });
      }
      continue;
    }

    if (!unit.ok) {
      prices.push({
        code,
        price: 0,
        currency: 'USD',
        uom: unit.uom,
        source: '',
        kind: 'skip',
        skipReason: unit.reason,
        elandDescription: eland?.description,
      });
      continue;
    }

    const dump = dumpByCode.get(code);
    if (dump && dump.price > 0 && eland && descriptionsMatch(eland.description, dump.description)) {
      const ccy = dump.currency === 'EGP' ? 'LE' : dump.currency;
      prices.push({
        code,
        price: dump.price,
        currency: ccy,
        uom: 'MT',
        source: DUMP_MASTER,
        kind: 'master',
        dumpDescription: dump.description,
        elandDescription: eland.description,
      });
      continue;
    }

    if (dump && dump.price > 0 && eland && !descriptionsMatch(eland.description, dump.description)) {
      const ccy = dump.currency === 'EGP' ? 'LE' : dump.currency;
      prices.push({
        code,
        price: dump.price,
        currency: ccy,
        uom: 'MT',
        source: `DEMO-FIXTURE: proxy of ${code} (OneFlow ${dump.description})`,
        kind: 'fixture',
        dumpDescription: dump.description,
        elandDescription: eland.description,
      });
      continue;
    }

    const proxy = proxies[code];
    if (proxy) {
      const p = dumpByCode.get(proxy.proxyCode);
      if (p && p.price > 0) {
        const ccy = p.currency === 'EGP' ? 'LE' : p.currency;
        prices.push({
          code,
          price: p.price,
          currency: ccy,
          uom: 'MT',
          source: `DEMO-FIXTURE: proxy of ${proxy.proxyCode}`,
          kind: 'fixture',
          dumpDescription: p.description,
          elandDescription: eland?.description,
        });
        continue;
      }
    }

    // Floor for any remaining (TP01 and others)
    prices.push({
      code,
      price: floor.price,
      currency: floor.currency,
      uom: 'MT',
      source: 'DEMO-FIXTURE: floor value, no proxy (lowest non-metal price in OneFlow dump)',
      kind: 'floor',
      dumpDescription: `${floor.code} @ ${floor.price}`,
      elandDescription: eland?.description,
    });
  }

  return { prices, floor, cr01Addon };
}

async function ensureFx(
  prisma: NonNullable<ReturnType<typeof getPrisma>>,
  rates: { date: string; USD: { sell: number; buy?: number }; EUR: { sell: number; buy?: number }; GBP: { sell: number; buy?: number } },
  sourceReference: string
) {
  // CBE gives both sides: the sell side is the rate, the buy side is stored next to it (CostSheet BUY basis).
  const pairs: Array<{ from: string; to: string; rate: number; buyRate: number | null }> = [
    { from: 'USD', to: 'LE', rate: rates.USD.sell, buyRate: rates.USD.buy ?? null },
    { from: 'EUR', to: 'LE', rate: rates.EUR.sell, buyRate: rates.EUR.buy ?? null },
    { from: 'GBP', to: 'LE', rate: rates.GBP.sell, buyRate: rates.GBP.buy ?? null },
  ];
  for (const p of pairs) {
    if (!(p.rate >= 30 && p.rate <= 100)) throw new Error(`FX ${p.from}->${p.to} ${p.rate} outside 30-100`);
    const existing = await prisma.costingExchangeRate.findFirst({
      where: {
        fromCurrency: p.from,
        toCurrency: p.to,
        isCurrent: true,
        sourceReference,
      },
    });
    if (existing) {
      const rate = Number(existing.rate);
      if (Math.abs(rate - p.rate) > 1e-6) {
        throw new Error(`FX ${p.from}->${p.to} exists with different rate ${rate} vs ${p.rate}`);
      }
      log(`FX skip (idempotent)`, { pair: `${p.from}->${p.to}`, id: existing.id, workflowStatus: existing.workflowStatus });
      if (existing.workflowStatus === 'DRAFT') {
        if (!DRY) {
          await submitCostingExchangeRate(existing.id, ACTOR);
          await approveCostingExchangeRate(existing.id, ACTOR);
        }
      } else if (existing.workflowStatus === 'SUBMITTED') {
        if (!DRY) await approveCostingExchangeRate(existing.id, ACTOR);
      }
      continue;
    }
    log(`FX write`, { pair: `${p.from}->${p.to}`, rate: p.rate, sourceReference, side: 'SELL' });
    if (DRY) continue;
    const created = await createCostingExchangeRate(
      {
        fromCurrency: p.from,
        toCurrency: p.to,
        rate: p.rate,
        buyRate: p.buyRate,
        effectiveFrom: rates.date,
        sourceReference,
        changeNotes: 'CO-1b demo FX (CBE sell side as the rate, buy side stored too)',
      },
      ACTOR
    );
    await submitCostingExchangeRate(created.id, ACTOR);
    await approveCostingExchangeRate(created.id, ACTOR);
  }
}

function lmeTableText(dateIso: string, cu: number, al: number) {
  // OneFlow Westmetall date is YYYY-MM-DD; Eland parser wants "26 Nov 26"
  const [y, m, d] = dateIso.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const label = `${d} ${months[m - 1]} ${String(y).slice(2)}`;
  return [
    'LME Official Prices',
    `${label} | Cash Ask | 3M Ask`,
    `Copper (${label}) | ${cu.toFixed(2)} | ${cu.toFixed(2)}`,
    `Aluminium (${label}) | ${al.toFixed(2)} | ${al.toFixed(2)}`,
  ].join('\n');
}

async function ensureLme(cu: number, al: number, dateIso: string, sourceName: string) {
  if (!(cu >= 5000 && cu <= 20000)) throw new Error(`Cu ${cu} outside 5000-20000`);
  if (!(al >= 1500 && al <= 6000)) throw new Error(`Al ${al} outside 1500-6000`);
  const existing = await listMarketMetalImports();
  const hit = existing.find(
    (b) =>
      b.sourceFileName === sourceName &&
      b.quoteDate &&
      b.quoteDate.toISOString().slice(0, 10) === dateIso &&
      (b.status === 'PUBLISHED' || b.status === 'APPROVED')
  );
  if (hit) {
    log('LME skip (idempotent)', { id: hit.id, status: hit.status, date: dateIso, CU: cu, AL: al });
    if (hit.status === 'APPROVED' && !DRY) {
      await publishMarketMetalImport(hit.id, ACTOR);
    }
    return hit.id;
  }
  log('LME write', { date: dateIso, CU: cu, AL: al, sourceName });
  if (DRY) return 'dry-run';
  const batch = await createMarketMetalImport(
    {
      sourceFileName: sourceName,
      mimeType: 'text/plain',
      tableText: lmeTableText(dateIso, cu, al),
    },
    ACTOR
  );
  await approveMarketMetalImport(batch.id, ACTOR);
  await publishMarketMetalImport(batch.id, ACTOR);
  return batch.id;
}

async function ensureMetals(prisma: NonNullable<ReturnType<typeof getPrisma>>) {
  const targets = [
    { code: 'CR01', metalType: 'COPPER', pricingCategory: 'MARKET_METAL_COPPER' },
    { code: 'CuT02', metalType: 'COPPER', pricingCategory: 'MARKET_METAL_COPPER' },
  ] as const;
  const before: unknown[] = [];
  for (const t of targets) {
    const row = await prisma.rawMaterial.findUnique({ where: { code: t.code } });
    if (!row) throw new Error(`RawMaterial ${t.code} missing`);
    before.push({
      code: t.code,
      metalType: row.metalType,
      pricingCategory: row.pricingCategory,
      description: row.description,
    });
    const bomLines = await prisma.governedBomLine.count({
      where: { rawMaterialCode: t.code, status: 'APPROVED' },
    });
    log('D1 metal', {
      code: t.code,
      field: 'metalType+pricingCategory',
      before: { metalType: row.metalType, pricingCategory: row.pricingCategory },
      after: { metalType: t.metalType, pricingCategory: t.pricingCategory },
      approvedBomLines: bomLines,
      note: 'fields live on RawMaterial master',
    });
    if (row.metalType === t.metalType && row.pricingCategory === t.pricingCategory) {
      log('D1 skip (idempotent)', t.code);
      continue;
    }
    if (DRY) continue;
    await updateRawMaterial(
      t.code,
      { metalType: t.metalType, pricingCategory: t.pricingCategory },
      { id: ACTOR.id, name: ACTOR.name }
    );
  }
  const backup = path.join(process.env.TEMP || '/tmp', 'co1-metal-before.json');
  fs.writeFileSync(backup, JSON.stringify({ at: new Date().toISOString(), actor: ACTOR.username, before }, null, 2));
  log('D1 backup written outside repo', backup);
}

async function ensureEstimateSetting() {
  const existing = await getEstimateSetting();
  if (existing) {
    log('EstimateSetting existing', existing);
    return { ...existing, source: 'existing' as const };
  }
  const defaults = {
    mohPct: 0,
    finPct: 0,
    gaPct: 0,
    insuranceRate: 0.003,
    fxBasis: 'SELL' as const,
    marginMode: 'MARGIN_ON_PRICE' as const,
    defaultMarginPct: null as number | null,
  };
  log('EstimateSetting write (OneFlow mapEstimateSetting defaults)', defaults);
  if (!DRY) await saveEstimateSetting(defaults, ACTOR.name);
  return { ...defaults, id: null, source: 'defaults' as const };
}

async function ensurePrices(prisma: NonNullable<ReturnType<typeof getPrisma>>, prices: PriceRow[]) {
  for (const p of prices) {
    if (p.kind === 'skip') {
      log('price skip', { code: p.code, reason: p.skipReason });
      continue;
    }
    if (p.kind === 'metal-unused') {
      log('price metal-unused (will store APPROVED but costing uses LME)', {
        code: p.code,
        price: p.price,
        currency: p.currency,
        source: p.source,
      });
    }
    const existingBySource = await prisma.rawMaterialPrice.findFirst({
      where: {
        rawMaterialCode: p.code,
        source: p.source,
        workflowStatus: 'APPROVED',
      },
      orderBy: { revision: 'desc' },
    });
    if (existingBySource) {
      const rate = existingBySource.price != null ? Number(existingBySource.price) : null;
      if (rate != null && Math.abs(rate - p.price) > 1e-6) {
        throw new Error(`${p.code}: existing source price ${rate} differs from planned ${p.price}`);
      }
      log('price skip (idempotent)', { code: p.code, id: existingBySource.id });
      continue;
    }
    const existingAny = await prisma.rawMaterialPrice.findFirst({
      where: {
        rawMaterialCode: p.code,
        workflowStatus: 'APPROVED',
        isCurrent: true,
        currency: p.currency,
        uom: p.uom,
      },
      orderBy: { revision: 'desc' },
    });
    if (existingAny && existingAny.price != null && Math.abs(Number(existingAny.price) - p.price) <= 1e-6) {
      log('price skip (same approved value)', { code: p.code, id: existingAny.id, source: existingAny.source });
      continue;
    }
    if (existingAny) {
      log('price note: different approved current exists; expiring before write', {
        code: p.code,
        id: existingAny.id,
        price: Number(existingAny.price),
      });
      await processPriceWorkflowAction(existingAny.id, 'EXPIRE', { comment: 'CO-1d replace before re-import' }, ACTOR);
    }
    log('price write', {
      code: p.code,
      price: p.price,
      currency: p.currency,
      uom: p.uom,
      source: p.source,
      kind: p.kind,
    });
    if (DRY) continue;
    const draft = await createRawMaterialPriceDraft(
      {
        rawMaterialCode: p.code,
        price: p.price,
        currency: p.currency,
        uom: p.uom,
        priceBasis: p.uom === 'MT' ? 'PER_TON' : p.uom === 'PCS' ? 'PER_PCS' : 'PER_KG',
        effectiveFrom: DUMP_EFFECTIVE_FROM,
        source: p.source,
        comment: 'CO-1d demo price',
      },
      ACTOR
    );
    await processPriceWorkflowAction(draft.id, 'SUBMIT', {}, ACTOR);
    await processPriceWorkflowAction(draft.id, 'APPROVE', {}, ACTOR);
  }
}

async function costSheetPreview(prisma: NonNullable<ReturnType<typeof getPrisma>>, materialNumber: string) {
  const costingDate = new Date('2026-11-28T00:00:00.000Z');
  const request = {
    materialNumber,
    costingDate: '2026-11-28',
    quantity: 1,
    lengthMeters: 1000,
    currency: 'USD',
    previewOnly: true,
  };
  const fxRows = await prisma.costingExchangeRate.findMany({
    where: { isCurrent: true, status: 'ACTIVE', workflowStatus: { in: ['ACTIVE', 'APPROVED'] } },
  });
  const governedRates: GovernedExchangeRateRecord[] = fxRows.map((r) => ({
    fromCurrency: r.fromCurrency,
    toCurrency: r.toCurrency,
    rate: Number(r.rate),
    effectiveFrom: r.effectiveFrom,
    effectiveTo: r.effectiveTo,
    workflowStatus: r.workflowStatus,
    code: r.code,
  }));
  const fxContext = buildFxContextFromCommercialMetadata('USD', costingDate, undefined, governedRates);
  const published = await getPublishedCableMetalQuotes();
  const inquiryMetalPricing = resolveInquiryMetalPricingForCosting(
    buildInquiryMetalPricingFromMetadata(undefined, 'USD'),
    published
  ).pricing;
  const loaded = await loadCostSheetInput({
    request,
    costingDate,
    inquiryMetalPricing,
    fxContext,
    csPin: null,
  });
  const outcome = loaded.input ? computeCostSheetEstimate(loaded.input) : null;
  const bomCodes = (
    await prisma.governedBomLine.findMany({
      where: { cableMaterialNumber: materialNumber, status: 'APPROVED' },
      select: { rawMaterialCode: true, uom: true },
    })
  )
    .filter((b) => b.uom.toLowerCase() === 'kg')
    .map((b) => b.rawMaterialCode);
  const fixtureCount = await prisma.rawMaterialPrice.count({
    where: {
      rawMaterialCode: { in: bomCodes },
      workflowStatus: 'APPROVED',
      isCurrent: true,
      source: { startsWith: 'DEMO-FIXTURE:' },
    },
  });
  const cr01 = loaded.input?.materials.find((m) => m.code === 'CR01');
  const lmeCu = loaded.input?.lme?.CU ?? null;
  const result = outcome && outcome.ok ? outcome.result : null;
  const cr01Line = result?.lines.find((l) => l.materialCode === 'CR01');
  return {
    materialNumber,
    ok: outcome?.ok === true,
    totals: result
      ? {
          materialPerKmQuote: result.materialPerKmQuote,
          costPerKm: result.costPerKm,
          totalCost: result.totalCost,
          grandCost: result.grandCost,
          km: result.km,
        }
      : null,
    loadErrors: loaded.loadErrors,
    engineErrors: outcome && outcome.ok === false ? outcome.errors : [],
    warnings: loaded.warnings.slice(0, 12),
    cr01Metal: cr01?.metal || null,
    cr01UsesLme: cr01?.metal === 'CU' && Number(lmeCu) > 0,
    cr01LineValue: cr01Line?.lineValue ?? null,
    cr01CostPerKg: cr01Line?.costPerKg ?? null,
    lme: loaded.input?.lme ?? null,
    fxKeys: loaded.input ? Object.keys(loaded.input.fx || {}) : [],
    demoFixtureLineCount: fixtureCount,
    skippedNonKgWarnings: loaded.warnings.filter((w) => /skipped: unit is/i.test(w)),
  };
}

async function findCurrentApprovedMp02(prisma: NonNullable<ReturnType<typeof getPrisma>>) {
  return prisma.rawMaterialPrice.findFirst({
    where: { rawMaterialCode: 'MP02', workflowStatus: 'APPROVED', isCurrent: true },
    orderBy: { revision: 'desc' },
  });
}

async function writeApprovedMp02Dump(
  prisma: NonNullable<ReturnType<typeof getPrisma>>,
  dump: { price: number; currency: string; uom: string },
  comment: string
) {
  const current = await findCurrentApprovedMp02(prisma);
  if (
    current &&
    current.source === DUMP_MASTER &&
    Math.abs(Number(current.price) - dump.price) <= 1e-6 &&
    (current.currency || 'USD') === dump.currency &&
    (current.uom || 'MT') === dump.uom
  ) {
    const from = current.effectiveFrom ? new Date(current.effectiveFrom).toISOString().slice(0, 10) : null;
    if (from === DUMP_EFFECTIVE_FROM) {
      log('MP02 dump current already correct', {
        id: current.id,
        price: Number(current.price),
        source: current.source,
        effectiveFrom: from,
      });
      return current;
    }
  }
  if (current) {
    log('MP02 expire before dump restore', {
      id: current.id,
      price: Number(current.price),
      source: current.source,
    });
    await processPriceWorkflowAction(current.id, 'EXPIRE', { comment: 'CO-1e restore dump current' }, ACTOR);
  }
  const draft = await createRawMaterialPriceDraft(
    {
      rawMaterialCode: 'MP02',
      price: dump.price,
      currency: dump.currency,
      uom: dump.uom as 'MT' | 'PCS' | 'KG',
      priceBasis: 'PER_TON',
      effectiveFrom: DUMP_EFFECTIVE_FROM,
      source: DUMP_MASTER,
      comment,
    },
    ACTOR
  );
  await processPriceWorkflowAction(draft.id, 'SUBMIT', {}, ACTOR);
  await processPriceWorkflowAction(draft.id, 'APPROVE', {}, ACTOR);
  return findCurrentApprovedMp02(prisma);
}

async function acceptance(
  prisma: NonNullable<ReturnType<typeof getPrisma>>,
  dumpMp02: { price: number; currency: string; uom: string }
) {
  const results = [];
  for (const materialNumber of DEMO_CABLES) {
    results.push(await costSheetPreview(prisma, materialNumber));
  }

  // Persist one CostSheet calculation snapshot for durability (10009541 has no m2 lines).
  const preview = await costSheetPreview(prisma, '10009541');
  const fxRows = await prisma.costingExchangeRate.findMany({
    where: {
      fromCurrency: { in: ['USD', 'EUR', 'GBP'] },
      toCurrency: 'LE',
      isCurrent: true,
      workflowStatus: { in: ['APPROVED', 'ACTIVE'] },
    },
  });
  const published = await getPublishedCableMetalQuotes();
  const metalPricingSnapshot = {
    inquiryCurrency: 'USD',
    copperPrice: published.copper?.cashAsk ?? null,
    copperPriceUom: 'USD/MT',
    copperPriceCurrency: 'USD',
    copperPriceSource: null,
    aluminiumPrice: published.aluminium?.cashAsk ?? null,
    aluminiumPriceUom: 'USD/MT',
    aluminiumPriceCurrency: 'USD',
    aluminiumPriceSource: null,
    copperMarketPriceId: published.copper?.id ?? null,
    copperMarketQuoteDate: published.copper?.quoteDate ?? null,
    aluminiumMarketPriceId: published.aluminium?.id ?? null,
    aluminiumMarketQuoteDate: published.aluminium?.quoteDate ?? null,
  };
  const fxSnapshot = fxRows.map((r) => ({
    fromCurrency: r.fromCurrency,
    toCurrency: r.toCurrency,
    rate: Number(r.rate),
    source: 'GOVERNED_TABLE',
    sourceReference: r.sourceReference,
    effectiveFrom: r.effectiveFrom,
  }));
  const inputSnapshot = {
    materialNumber: '10009541',
    costingDate: '2026-11-28',
    quantity: 1,
    lengthMeters: 1000,
    currency: 'USD',
    metalPricingSnapshot,
    fxSnapshot,
    co1Note: 'CO-1e acceptance snapshot',
    previewTotals: preview.totals,
  };

  const existingCalc = await prisma.costingCalculation.findFirst({
    where: {
      materialNumber: '10009541',
      createdBy: ACTOR.name,
      inputSnapshot: { path: ['co1Note'], equals: 'CO-1e acceptance snapshot' },
    },
    orderBy: { createdAt: 'desc' },
  });

  let calculationId = existingCalc?.id;
  let snapBefore = existingCalc?.inputSnapshot;
  if (!calculationId) {
    const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 8);
    const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
    const calculation = await prisma.costingCalculation.create({
      data: {
        calculationNumber: `CC-CO1E-${stamp}-${rand}`,
        materialNumber: '10009541',
        costingDate: new Date('2026-11-28T00:00:00.000Z'),
        status: 'LOCKED',
        inputSnapshot,
        referenceSnapshot: { marketMetalSnapshot: metalPricingSnapshot, costingEngine: 'COSTSHEET' },
        outputSnapshot: { totals: preview.totals, ok: preview.ok },
        createdBy: ACTOR.name,
      },
    });
    calculationId = calculation.id;
    snapBefore = (await prisma.costingCalculation.findUnique({ where: { id: calculationId } }))?.inputSnapshot;
  }

  // Ensure dump is current before durability (repairs prior runs that left post-calc change current).
  await writeApprovedMp02Dump(prisma, dumpMp02, 'CO-1e dump current before durability');

  const priorTemp = await prisma.rawMaterialPrice.findFirst({
    where: { rawMaterialCode: 'MP02', source: POST_CALC_CHANGE_SOURCE },
    orderBy: { revision: 'desc' },
  });
  const priorRestore = await prisma.rawMaterialPrice.findFirst({
    where: { rawMaterialCode: 'MP02', comment: DURABILITY_RESTORE_COMMENT },
  });
  const currentBefore = await findCurrentApprovedMp02(prisma);
  const dumpAlreadyCurrent =
    currentBefore &&
    currentBefore.source === DUMP_MASTER &&
    Math.abs(Number(currentBefore.price) - dumpMp02.price) <= 1e-6;

  let durabilityRan = false;
  if (priorTemp && priorRestore && dumpAlreadyCurrent) {
    log('CO-1e durability skip (already proven; dump current)', {
      tempId: priorTemp.id,
      currentId: currentBefore?.id,
      price: Number(currentBefore?.price),
    });
  } else {
    durabilityRan = true;
    const mp02 = await findCurrentApprovedMp02(prisma);
    if (!mp02) throw new Error('MP02 approved price missing for durability check');
    const oldPrice = Number(mp02.price);
    await processPriceWorkflowAction(mp02.id, 'EXPIRE', { comment: 'CO-1e durability check' }, ACTOR);
    const tempDraft = await createRawMaterialPriceDraft(
      {
        rawMaterialCode: 'MP02',
        price: oldPrice + 1,
        currency: mp02.currency || dumpMp02.currency,
        uom: (mp02.uom || dumpMp02.uom) as 'MT' | 'PCS' | 'KG',
        priceBasis: 'PER_TON',
        effectiveFrom: DUMP_EFFECTIVE_FROM,
        source: POST_CALC_CHANGE_SOURCE,
        comment: 'CO-1e change-after-save (temporary)',
      },
      ACTOR
    );
    await processPriceWorkflowAction(tempDraft.id, 'SUBMIT', {}, ACTOR);
    await processPriceWorkflowAction(tempDraft.id, 'APPROVE', {}, ACTOR);

    const mid = await prisma.costingCalculation.findUnique({ where: { id: calculationId } });
    const midUnchanged = JSON.stringify(mid?.inputSnapshot) === JSON.stringify(snapBefore);
    if (!midUnchanged) throw new Error('CO-1e durability: snapshot changed while temp price was current');
    log('CO-1e durability mid-check snapshot unchanged', { calculationId, tempPrice: oldPrice + 1 });

    // Expire temp; restore dump as the only current APPROVED price.
    await processPriceWorkflowAction(tempDraft.id, 'EXPIRE', { comment: 'CO-1e durability revert' }, ACTOR);
    await writeApprovedMp02Dump(prisma, dumpMp02, DURABILITY_RESTORE_COMMENT);
  }

  const after = await prisma.costingCalculation.findUnique({ where: { id: calculationId } });
  const unchanged = JSON.stringify(after?.inputSnapshot) === JSON.stringify(snapBefore);
  const finalMp02 = await findCurrentApprovedMp02(prisma);
  const finalMp02Row = finalMp02
    ? {
        id: finalMp02.id,
        price: Number(finalMp02.price),
        currency: finalMp02.currency,
        uom: finalMp02.uom,
        source: finalMp02.source,
        effectiveFrom: finalMp02.effectiveFrom
          ? new Date(finalMp02.effectiveFrom).toISOString().slice(0, 10)
          : null,
        workflowStatus: finalMp02.workflowStatus,
        isCurrent: finalMp02.isCurrent,
      }
    : null;

  if (
    !finalMp02Row ||
    finalMp02Row.source !== DUMP_MASTER ||
    Math.abs(finalMp02Row.price - dumpMp02.price) > 1e-6 ||
    finalMp02Row.effectiveFrom !== DUMP_EFFECTIVE_FROM
  ) {
    throw new Error(
      `CO-1e: final MP02 current must be dump ${dumpMp02.price} ${dumpMp02.currency}/${dumpMp02.uom} from ${DUMP_EFFECTIVE_FROM}; got ${JSON.stringify(finalMp02Row)}`
    );
  }

  const postChangeStillCurrent = await prisma.rawMaterialPrice.findFirst({
    where: {
      rawMaterialCode: 'MP02',
      source: POST_CALC_CHANGE_SOURCE,
      workflowStatus: 'APPROVED',
      isCurrent: true,
    },
  });
  if (postChangeStillCurrent) {
    throw new Error(`CO-1e: post-calc change row must not be current (${postChangeStillCurrent.id})`);
  }

  return {
    previews: results,
    savedCalculationId: calculationId,
    fxSnapshot,
    metalPricingSnapshot,
    snapshotUnchangedAfterPriceEdit: unchanged,
    durabilityRan,
    finalMp02: finalMp02Row,
  };
}

async function main() {
  log('CO-1b-e start', { dryRun: DRY, actor: ACTOR });
  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL not configured');

  const dump = restoreDumpThrowaway();
  log('Dump FX SELL', {
    date: dump.fx.date,
    USD: dump.fx.USD.sell,
    EUR: dump.fx.EUR.sell,
    GBP: dump.fx.GBP.sell,
    fetched: dump.fx.fetched,
  });
  log('Dump metal', dump.metal);
  log('OneFlow metal price semantics', {
    file: 'origin/reference/oneflow-4.8 public/CostSheet.html:907',
    rule: 'matKg: if m.metal then p = LME (or fixed base), then b = p + m.addon; sql_materials.price is unused for metal rows',
    cr01: dump.materials.find((m) => m.code === 'CR01'),
  });

  // Live fetch via OneFlow parsers
  const liveFx = await fetchOneFlowCbeRates();
  log('Live CBE (OneFlow parseCbe)', liveFx.ok ? { date: liveFx.data.fx.date, USD: liveFx.data.fx.USD } : liveFx);
  const liveLme = await fetchOneFlowWestmetallLme();
  log('Live Westmetall (OneFlow parseLme)', liveLme.ok ? liveLme.data : liveLme);

  // Approved plan: FX from dump (CBE often WAF-blocked). Prefer dump even if live works, unless live succeeds AND we want it —
  // owner decision was dump fallback for FX because live failed. Use dump as primary for FX.
  const fxRates = dump.fx;
  const fxSource = FX_SOURCE;
  if (liveFx.ok) log('Note: live CBE parsed but CO-1b uses dump FX per approved plan', liveFx.data.fx.date);

  let lmeCu = dump.metal.CU;
  let lmeAl = dump.metal.AL;
  let lmeDate = dump.metal.date;
  let lmeSource = `OneFlow dump sql_metal ${dump.metal.date}`;
  if (liveLme.ok) {
    lmeCu = liveLme.data.CU;
    lmeAl = liveLme.data.AL;
    lmeDate = liveLme.data.date;
    lmeSource = LME_SOURCE_LIVE;
  }

  const { rows: bomRows, byCode: bomUoms } = await loadBomUoms(prisma);
  log(
    'BOM UOMs',
    bomRows.map((r) => `${r.cableMaterialNumber}|${r.rawMaterialCode}|${r.uom}`)
  );

  const elandMaterials = await prisma.rawMaterial.findMany({
    where: { code: { in: [...bomUoms.keys()] } },
    select: { code: true, description: true },
  });
  const { prices, floor, cr01Addon } = buildPricePlan(elandMaterials, dump.materials, bomUoms);
  log('Floor value', floor);
  log('CR01 dump addon (OneFlow premium field)', cr01Addon);
  log(
    'Price plan',
    prices.map((p) => ({
      code: p.code,
      kind: p.kind,
      price: p.price,
      currency: p.currency,
      uom: p.uom,
      source: p.source,
      skipReason: p.skipReason,
      elandDescription: p.elandDescription,
      dumpDescription: p.dumpDescription,
    }))
  );

  // A-EC* left as NONE (end caps, not aluminium conductors)
  log('D1 A-EC left unchanged (descriptions are End Cap, not aluminium conductor)');

  await ensureMetals(prisma);
  const estimate = await ensureEstimateSetting();
  await ensureFx(prisma, fxRates, fxSource);
  await ensureLme(lmeCu, lmeAl, lmeDate, lmeSource);
  await ensurePrices(
    prisma,
    prices.filter((p) => p.kind !== 'skip')
  );

  const mp02Plan = prices.find((p) => p.code === 'MP02' && p.kind !== 'skip');
  if (!mp02Plan || !(mp02Plan.price > 0)) {
    throw new Error('CO-1: MP02 dump price missing from price plan');
  }
  const dumpMp02 = {
    price: mp02Plan.price,
    currency: mp02Plan.currency,
    uom: mp02Plan.uom,
  };
  log('MP02 dump target', { ...dumpMp02, source: DUMP_MASTER, effectiveFrom: DUMP_EFFECTIVE_FROM });

  let accept: unknown = null;
  if (!DRY) {
    accept = await acceptance(prisma, dumpMp02);
  } else {
    log('Acceptance skipped in --dry-run');
  }

  log('REPORT', {
    actor: ACTOR,
    dryRun: DRY,
    estimateSetting: estimate,
    fx: { source: fxSource, side: 'SELL', rates: { USD: fxRates.USD.sell, EUR: fxRates.EUR.sell, GBP: fxRates.GBP.sell }, date: fxRates.date },
    lme: { source: lmeSource, date: lmeDate, CU: lmeCu, AL: lmeAl, liveOk: liveLme.ok, liveCbeOk: liveFx.ok },
    cr01: {
      oneFlow: 'LME + addon; price unused when metal set (CostSheet.html:907)',
      dumpAddon: cr01Addon,
      elandAddonField: 'RawMaterialCostParameter.addon',
      mappedAddon: false,
      reason: 'dump addon is 0; Decision 5 / CostSheet uses addon only when configured; price 4850 stored unused',
    },
    cut02Limitation: 'CuT02 priced at LME copper cash with no fabrication premium',
    acceptance: accept,
  });
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectPrisma();
  });
