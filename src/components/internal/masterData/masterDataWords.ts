import type { MasterDataQualityIssue, MasterDataQualityKpi } from '../../../types';

/** The Master Data screens in plain words: what a stored code, a kind of data or a figure is called on screen. */

const KIND: Record<string, string> = {
  cables: 'Cable master',
  boms: 'Cable BOM',
  raw_materials: 'Raw materials',
  drums: 'Drum master',
};
export const kindLabel = (kind: string): string => KIND[kind] ?? sentence(kind);

/** ROLLED_BACK -> "Rolled back". */
export function sentence(code: string): string {
  const words = code.replace(/_/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A message that carries the "no price" code, said in words. */
export const plainMessage = (message: string): string =>
  message.replace(/^PRICE_NOT_CONFIGURED\./, 'No price is set.').replace(/is PRICE_NOT_CONFIGURED/g, 'is not set').replace(/as PRICE_NOT_CONFIGURED/g, 'as "no price set"').replace(/PRICE_NOT_CONFIGURED/g, 'no price set');

export const domainLabel = (domain: MasterDataQualityIssue['domain'] | string): string => (domain === 'RawMaterial' ? 'Raw material' : domain);

export const KPI_LABEL: Record<keyof MasterDataQualityKpi, string> = {
  totalCables: 'Total cables',
  activeCables: 'Active cables',
  cablesWithoutBom: 'Cables without BOM',
  bomsWithMissingRawMaterials: 'BOMs with missing raw materials',
  rawMaterialsWithoutPrice: 'Raw materials without price',
  activeDrums: 'Active drums',
  inactiveDrums: 'Inactive drums',
  cablesMissingDiameter: 'Cables missing diameter',
  cablesMissingWeight: 'Cables missing weight',
  duplicateCables: 'Duplicate cables',
  duplicateBoms: 'Duplicate BOMs',
  invalidReferences: 'Invalid references',
  missingCostingConfiguration: 'Missing costing configuration',
};

type BadgeTone = 'success' | 'warning' | 'error' | 'info' | 'neutral';

/** In use or not, for a cable, a drum, a raw material or a rate. */
export const inUseTone = (status: string): BadgeTone => (status === 'ACTIVE' ? 'success' : 'neutral');

const BATCH_TONE: Record<string, BadgeTone> = { COMMITTED: 'success', REJECTED: 'error', ROLLED_BACK: 'warning', PARTIAL: 'warning', PREVIEWED: 'info' };
export const batchTone = (status: string): BadgeTone => BATCH_TONE[status] ?? 'neutral';

export const figure = (n: number | null | undefined): string => (n == null || !Number.isFinite(Number(n)) ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: 6 }));
