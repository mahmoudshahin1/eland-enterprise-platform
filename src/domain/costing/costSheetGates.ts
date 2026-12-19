/**
 * Costing gates exposed on the preview result: engineering, bom, rawMaterials (legacy readiness semantics from
 * costingEngine.evaluateCostingGates) and prices, fx, drums (from the CostSheet engine outcome).
 */
import type { CostSheetGateCode, CostSheetGateError } from './costSheetTypes';
import type { CostSheetStaleWarning } from './costSheetStaleness';

export type CostSheetGateName = 'engineering' | 'bom' | 'rawMaterials' | 'prices' | 'fx' | 'drums';
export type CostSheetGateStatus = 'PASS' | 'BLOCKED' | 'WARN';

export interface CostSheetGateResult {
  gate: CostSheetGateName;
  status: CostSheetGateStatus;
  message: string;
  codes: string[];
}

export interface CostSheetGateInput {
  /** blockingReasons of the legacy readiness evaluation ("Gate 1 Failed: ...", "Gate 2 ...", "Gate 3 ..."). */
  legacyBlockingReasons: readonly string[];
  /** Null when the engine did not run (no BOM / invalid request). */
  engineErrors: readonly CostSheetGateError[] | null;
  loadErrors: readonly CostSheetGateError[];
  assumedDrumPlan: boolean;
  drumPriceMissing: boolean;
  /** Old LME / exchange-rate dates: a passing prices / fx gate becomes a warning (never a block). */
  staleWarnings?: readonly CostSheetStaleWarning[];
}

const PRICE_CODES: ReadonlySet<CostSheetGateCode> = new Set([
  'MISSING_PRICE',
  'MISSING_LME',
  'FIXED_METAL_BASE_MISSING',
  'MATERIAL_NOT_FOUND',
  'INVALID_BOM_LINE',
  'SCRAP_RULE_NOT_FOUND',
  'SCRAP_RULE_INVALID',
  'MARGIN_INVALID',
  'SHIPPING_RATE_MISSING',
  'SETTINGS_MISSING',
  'INVALID_ORDER',
]);

function legacyGate(gate: CostSheetGateName, marker: string, passMessage: string, reasons: readonly string[]): CostSheetGateResult {
  const hits = reasons.filter((r) => r.includes(marker));
  return hits.length
    ? { gate, status: 'BLOCKED', message: hits.join(' '), codes: [marker.replace(/\s+/g, '_').toUpperCase()] }
    : { gate, status: 'PASS', message: passMessage, codes: [] };
}

/** A passing gate becomes a warning carrying the age messages of `code`. */
function warnWhenStale(gate: CostSheetGateResult, stale: readonly CostSheetStaleWarning[], code: CostSheetStaleWarning['code']): void {
  const hits = stale.filter((w) => w.code === code);
  if (gate.status !== 'PASS' || hits.length === 0) return;
  gate.status = 'WARN';
  gate.message = hits.map((w) => w.message).join(' ');
  gate.codes = [code];
}

function engineGate(
  gate: CostSheetGateName,
  errors: readonly CostSheetGateError[] | null,
  match: (e: CostSheetGateError) => boolean,
  passMessage: string
): CostSheetGateResult {
  if (errors === null) {
    return { gate, status: 'WARN', message: 'Not evaluated: the estimate did not run.', codes: [] };
  }
  const hits = errors.filter(match);
  return hits.length
    ? { gate, status: 'BLOCKED', message: hits.map((e) => e.message).join(' '), codes: Array.from(new Set(hits.map((e) => e.code))) }
    : { gate, status: 'PASS', message: passMessage, codes: [] };
}

export function buildCostSheetGates(input: CostSheetGateInput): {
  gates: CostSheetGateResult[];
  bomStatus: 'READY' | 'BLOCKED';
  fxStatus: 'READY' | 'BLOCKED';
} {
  const errors = input.engineErrors === null ? null : [...input.engineErrors, ...input.loadErrors];
  const drums = engineGate('drums', errors, (e) => e.code === 'NO_DRUMS', 'Drum plan is available.');
  if (drums.status === 'PASS' && (input.assumedDrumPlan || input.drumPriceMissing)) {
    drums.status = 'WARN';
    drums.message = input.drumPriceMissing
      ? 'Drum plan is assumed and at least one drum has no price; packing was treated as 0.'
      : 'Drum plan is assumed (no Technical Office drum plan on this line).';
    drums.codes = input.drumPriceMissing ? ['DRUM_PRICE_MISSING'] : ['ASSUMED_DRUM_PLAN'];
  }
  const gates: CostSheetGateResult[] = [
    legacyGate('engineering', 'Gate 1', 'Engineering mapping is approved.', input.legacyBlockingReasons),
    legacyGate('bom', 'Gate 2', 'BOM is approved and conflict-free.', input.legacyBlockingReasons),
    legacyGate('rawMaterials', 'Gate 3', 'All BOM raw materials exist in master data.', input.legacyBlockingReasons),
    engineGate('prices', errors, (e) => PRICE_CODES.has(e.code), 'All prices, LME and cost parameters are available.'),
    engineGate('fx', errors, (e) => e.code === 'FX_NOT_CONFIGURED', 'Exchange rates are configured.'),
    drums,
  ];
  // A BOM line in a unit other than kg cannot be costed from a price per tonne: the BOM gate blocks.
  const unitErrors = (errors ?? []).filter((e) => e.code === 'BOM_UNIT_NOT_KG');
  if (unitErrors.length > 0) {
    const bom = gates[1];
    const text = unitErrors.map((e) => e.message).join(' ');
    bom.message = bom.status === 'BLOCKED' ? `${bom.message} ${text}` : text;
    bom.status = 'BLOCKED';
    bom.codes = Array.from(new Set([...bom.codes, 'BOM_UNIT_NOT_KG']));
  }
  warnWhenStale(gates[3], input.staleWarnings ?? [], 'LME_STALE');
  warnWhenStale(gates[4], input.staleWarnings ?? [], 'FX_STALE');
  return {
    gates,
    bomStatus: gates[1].status === 'BLOCKED' ? 'BLOCKED' : 'READY',
    fxStatus: gates[4].status === 'BLOCKED' ? 'BLOCKED' : 'READY',
  };
}
