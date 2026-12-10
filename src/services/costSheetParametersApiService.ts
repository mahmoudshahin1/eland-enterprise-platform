import { httpClient } from '../api/httpClient';

const BASE = '/api/admin/costing/costsheet';

export type CostSheetTablePath =
  | 'raw-material-parameters'
  | 'scrap-rules'
  | 'volume-tiers'
  | 'estimate-settings'
  | 'drum-prices'
  | 'incoterm-insurance';

export interface RawMaterialParameterRow {
  id: string;
  rawMaterialCode: string;
  description: string;
  addon: number;
  addonCurrency: string | null;
  clearance: number;
  /** Fraction (0.02 = 2 %). */
  clearancePct: number;
  factor: number;
}

export type ScrapKind = 'PERCENT' | 'FIXED_LENGTH_M' | 'PER_CUT_M' | 'FIXED_MASS_KG';

export interface ScrapPartRow {
  kind: ScrapKind;
  /** PERCENT is a fraction; the other kinds are metres or kilograms. */
  value: number;
  materialGroup: string[];
}

export interface ScrapRuleRow {
  id: string;
  code: string;
  ruleName: string;
  name: string;
  active: boolean;
  parts: ScrapPartRow[];
}

export interface VolumeTierRow {
  id: string;
  minMeters: number;
  /** Fraction (-0.02 = 2 % discount on the add-on). */
  adjFraction: number;
  active: boolean;
}

export interface EstimateSettingRow {
  id: string;
  mohPct: number;
  finPct: number;
  gaPct: number;
  insuranceRate: number;
  fxBasis: 'SELL' | 'BUY';
  marginMode: 'MARGIN_ON_PRICE' | 'MARKUP_ON_COST';
  defaultMarginPct: number | null;
}

export interface DrumPriceRow {
  drumCode: string;
  description: string;
  unitPrice: number | null;
  priceCurrency: string | null;
}

export interface IncotermInsuranceRow {
  code: string;
  name: string;
  insuranceCharged: boolean | null;
}

export async function listCostSheetTable<T>(token: string | null, path: CostSheetTablePath): Promise<T> {
  const data = await httpClient.get<Record<string, T>>(`${BASE}/${path}`, { token });
  return (path === 'estimate-settings' ? data.setting : data.rows) as T;
}

/** Saves one row and returns the refreshed table. */
export async function saveCostSheetRow<T>(token: string | null, path: CostSheetTablePath, body: Record<string, unknown>): Promise<T> {
  const data = await httpClient.put<Record<string, T>>(`${BASE}/${path}`, body, { token });
  return (path === 'estimate-settings' ? data.setting : data.rows) as T;
}

export async function listCostSheetCurrencies(token: string | null): Promise<string[]> {
  const data = await httpClient.get<{ currencies: string[] }>(`${BASE}/currencies`, { token });
  return data.currencies;
}
