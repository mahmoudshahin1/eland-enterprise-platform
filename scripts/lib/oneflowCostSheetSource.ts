/**
 * Loads OneFlow CostSheet master data (READ-ONLY) from the pg_dump snapshot, falling back to seed_master.json
 * section by section. Records which source each section came from.
 */
import fs from 'node:fs';
import type {
  OneflowDrumCatalogEntry,
  OneflowDrumPlanPrice,
  OneflowEngineDefaults,
  OneflowFx,
  OneflowMaterial,
  OneflowScrapPart,
  OneflowTier,
} from '../../src/domain/costing/costSheetImportMapping';
import { parseCustomDump, readTableRows } from './oneflowDumpReader';

export const DEFAULT_ONEFLOW_DUMP =
  'D:\\New folder (3)\\OneFlow_Server_4.8\\CostSheet_Docker\\data\\energya-quotation-data-2026-11-23.dump';
export const DEFAULT_ONEFLOW_SEED = 'D:\\New folder (3)\\OneFlow_Server_4.8\\CostSheet_Docker\\seed_master.json';

export type SourceSection =
  | 'materials'
  | 'scrapRules'
  | 'volumeTiers'
  | 'incotermInsurance'
  | 'fxRates'
  | 'engineDefaults'
  | 'drumCatalog'
  | 'drumPlanPrices';

export interface OneflowCostSheetData {
  materials: OneflowMaterial[];
  scrapRules: Record<string, OneflowScrapPart[]>;
  volumeTiers: OneflowTier[];
  incotermInsurance: Record<string, unknown>;
  fx: OneflowFx | null;
  engineDefaults: OneflowEngineDefaults | null;
  drumCatalog: OneflowDrumCatalogEntry[];
  drumPlanPrices: OneflowDrumPlanPrice[];
  /** Human readable source per section (file name + detail). */
  sources: Record<SourceSection, string>;
  warnings: string[];
}

interface MasterDoc {
  mats?: OneflowMaterial[];
  rules?: Record<string, OneflowScrapPart[]>;
  tiers?: OneflowTier[];
  insMap?: Record<string, unknown>;
  drumList?: { items?: Array<Record<string, unknown>> };
}

function parseJson(text: string | null | undefined): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Walks any JSON value and collects `drums: [{ size, price }]` plan rows (OneFlow per-job drum plans, price in EGP). */
export function collectDrumPlanPrices(value: unknown, out: OneflowDrumPlanPrice[] = []): OneflowDrumPlanPrice[] {
  if (Array.isArray(value)) {
    for (const v of value) collectDrumPlanPrices(v, out);
    return out;
  }
  if (!isRecord(value)) return out;
  for (const [key, child] of Object.entries(value)) {
    if (key === 'drums' && Array.isArray(child)) {
      for (const d of child) {
        if (isRecord(d) && typeof d.size === 'string' && typeof d.price === 'number' && d.price > 0) {
          out.push({ size: d.size, price: d.price });
        }
      }
    } else {
      collectDrumPlanPrices(child, out);
    }
  }
  return out;
}

/** moh/fin/ga/margin/mode/ins as used by the OneFlow work sheets; a value is kept only when all sheets agree. */
export function deriveEngineDefaults(csDocs: Array<Record<string, unknown>>): {
  defaults: OneflowEngineDefaults | null;
  detail: string;
} {
  if (csDocs.length === 0) return { defaults: null, detail: 'no work sheets in dump' };
  const pick = (read: (cs: Record<string, unknown>) => unknown): unknown => {
    const values = csDocs.map(read).filter((v) => v !== undefined && v !== null);
    if (values.length === 0) return undefined;
    return values.every((v) => v === values[0]) ? values[0] : undefined;
  };
  const shipOf = (cs: Record<string, unknown>): Record<string, unknown> => (isRecord(cs.ship) ? cs.ship : {});
  const defaults: OneflowEngineDefaults = {
    moh: pick((cs) => cs.moh),
    fin: pick((cs) => cs.fin),
    ga: pick((cs) => cs.ga),
    margin: pick((cs) => cs.margin),
    mode: pick((cs) => cs.mode),
    ins: pick((cs) => shipOf(cs).ins),
  };
  return { defaults, detail: `${csDocs.length} work sheet(s); keys kept only where all sheets agree` };
}

export function loadOneflowCostSheetData(options: { dumpPath?: string; seedPath?: string } = {}): OneflowCostSheetData {
  const dumpPath = options.dumpPath ?? DEFAULT_ONEFLOW_DUMP;
  const seedPath = options.seedPath ?? DEFAULT_ONEFLOW_SEED;
  const warnings: string[] = [];
  const sources = {} as Record<SourceSection, string>;
  const dumpName = dumpPath.split(/[\\/]/).pop() ?? dumpPath;
  const seedName = seedPath.split(/[\\/]/).pop() ?? seedPath;

  let master: MasterDoc = {};
  let fx: OneflowFx | null = null;
  let csDocs: Array<Record<string, unknown>> = [];
  let drumPlanPrices: OneflowDrumPlanPrice[] = [];
  let dumpOk = false;

  if (fs.existsSync(dumpPath)) {
    try {
      const buf = fs.readFileSync(dumpPath);
      const dump = parseCustomDump(buf);
      const docs = new Map<string, unknown>();
      for (const row of readTableRows(buf, dump, 'app_doc')) {
        if (row.name) docs.set(row.name, parseJson(row.data));
      }
      const masterRaw = docs.get('master');
      if (isRecord(masterRaw) && isRecord(masterRaw.data)) master = masterRaw.data as MasterDoc;
      const settings = docs.get('settings');
      const rates = docs.get('rates');
      const fxRaw = (isRecord(rates) && rates.fx) || (isRecord(settings) && settings.fx) || null;
      fx = isRecord(fxRaw) ? (fxRaw as OneflowFx) : null;

      const works = readTableRows(buf, dump, 'app_work').map((r) => parseJson(r.data));
      const history = readTableRows(buf, dump, 'app_history').map((r) => parseJson(r.data));
      csDocs = works.map((w) => (isRecord(w) && isRecord(w.cs) ? w.cs : null)).filter((c): c is Record<string, unknown> => c !== null);
      drumPlanPrices = collectDrumPlanPrices([...works, ...history]);
      dumpOk = true;
    } catch (err) {
      warnings.push(`Dump ${dumpName} could not be read (${err instanceof Error ? err.message : String(err)}); using seed fallback.`);
    }
  } else {
    warnings.push(`Dump not found at ${dumpPath}; using seed fallback.`);
  }

  let seed: Record<string, unknown> = {};
  if (fs.existsSync(seedPath)) {
    const parsed = parseJson(fs.readFileSync(seedPath, 'utf8'));
    if (isRecord(parsed)) seed = parsed;
  }

  const dumpLabel = (detail: string) => `${dumpName} (${detail})`;
  const seedLabel = (detail: string) => `${seedName} (${detail})`;

  const pickArray = <T,>(section: SourceSection, fromDump: T[] | undefined, seedKey: string, dumpDetail: string): T[] => {
    if (dumpOk && Array.isArray(fromDump) && fromDump.length > 0) {
      sources[section] = dumpLabel(dumpDetail);
      return fromDump;
    }
    const s = seed[seedKey];
    if (Array.isArray(s) && s.length > 0) {
      sources[section] = seedLabel(`fallback, ${seedKey}`);
      return s as T[];
    }
    sources[section] = 'NOT AVAILABLE';
    return [];
  };

  const pickRecord = <T extends Record<string, unknown>>(
    section: SourceSection,
    fromDump: T | undefined,
    seedKey: string,
    dumpDetail: string
  ): T => {
    if (dumpOk && isRecord(fromDump) && Object.keys(fromDump).length > 0) {
      sources[section] = dumpLabel(dumpDetail);
      return fromDump;
    }
    const s = seed[seedKey];
    if (isRecord(s) && Object.keys(s).length > 0) {
      sources[section] = seedLabel(`fallback, ${seedKey}`);
      return s as T;
    }
    sources[section] = 'NOT AVAILABLE';
    return {} as T;
  };

  const materials = pickArray<OneflowMaterial>('materials', master.mats, 'mats', 'app_doc master.data.mats');
  const scrapRules = pickRecord<Record<string, OneflowScrapPart[]>>('scrapRules', master.rules, 'rules', 'app_doc master.data.rules');
  const volumeTiers = pickArray<OneflowTier>('volumeTiers', master.tiers, 'tiers', 'app_doc master.data.tiers');
  const incotermInsurance = pickRecord<Record<string, unknown>>('incotermInsurance', master.insMap, 'insMap', 'app_doc master.data.insMap');

  if (fx) sources.fxRates = dumpLabel(`app_doc rates.fx, date ${fx.date ?? 'n/a'}`);
  else sources.fxRates = 'NOT AVAILABLE (seed_master.json carries no FX)';

  const derived = deriveEngineDefaults(csDocs);
  sources.engineDefaults = csDocs.length > 0 ? dumpLabel(`app_work cs defaults: ${derived.detail}`) : 'NOT AVAILABLE (using built-in defaults)';

  const catalogRaw = master.drumList?.items ?? [];
  const drumCatalog: OneflowDrumCatalogEntry[] = catalogRaw
    .filter((d) => typeof d.code === 'string')
    .map((d) => ({
      code: String(d.code),
      flange: typeof d.flange === 'number' ? d.flange : undefined,
      barrel: typeof d.barrel === 'number' ? d.barrel : undefined,
      width: typeof d.width === 'number' ? d.width : undefined,
    }));
  sources.drumCatalog = drumCatalog.length > 0 ? dumpLabel('app_doc master.data.drumList.items') : 'NOT AVAILABLE';
  sources.drumPlanPrices =
    drumPlanPrices.length > 0
      ? dumpLabel('app_work / app_history cs.drums[].price (per-job drum plans, EGP)')
      : 'NOT AVAILABLE (no drum price data in the dump or seed)';

  return {
    materials,
    scrapRules,
    volumeTiers,
    incotermInsurance,
    fx,
    engineDefaults: derived.defaults,
    drumCatalog,
    drumPlanPrices,
    sources,
    warnings,
  };
}
