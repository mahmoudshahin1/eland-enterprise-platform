/**
 * Display helpers shared by the cable build screens (Add cable on the Technical Office quotation and the
 * VIP Custom Cables build page).
 */
import type { BadgeTone } from '../ui/Badge';
import { CABLE_SOURCE_LABEL, type CableLibrarySourceKind, type RematchCandidate } from '../../domain/cableLibrary/cableRematch';
import { CABLE_PARAM_FIELDS, describeCableParams, type CableParams } from '../../domain/cableLibrary/cableParameters';
import { formatParamValue } from '../../domain/cableLibrary/cableRematch';

export const sourceLabel = (source: CableLibrarySourceKind) => CABLE_SOURCE_LABEL[source] ?? source;

export const SOURCE_TONE: Record<CableLibrarySourceKind, BadgeTone> = {
  CABLE_MASTER: 'brand',
  C2_LIBRARY: 'info',
  QUOTATION: 'neutral',
  VIP_REQUEST: 'copper',
};

/** Green from 90 %, amber from 60 %, otherwise neutral. */
export function matchTone(percent: number): BadgeTone {
  if (percent >= 90) return 'success';
  if (percent >= 60) return 'warning';
  return 'neutral';
}

/** "Exact", "Core match" or nothing, for a candidate's second badge. */
export function candidateKind(c: Pick<RematchCandidate, 'exact' | 'coreMatch'>): string | null {
  if (c.exact) return 'Exact';
  if (c.coreMatch) return 'Core match';
  return null;
}

/** The stated parameters as "Label: value" pairs, in the library's field order. */
export function paramPairs(params: CableParams): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const f of CABLE_PARAM_FIELDS) {
    const v = params[f.key];
    if (v === undefined || v === null || v === '') continue;
    out.push([f.label, formatParamValue(f.key, v)]);
  }
  return out;
}

export function paramsSummary(params: CableParams, fallback = ''): string {
  return describeCableParams(params) || fallback;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
