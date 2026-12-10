/**
 * rc8: the ordered length of a sales-order line. The stored `quantity` is not a length on every path (older
 * orders carried the number of drums with UOM "M"), so the length comes from the line's metres when known:
 *   lengthMeters → drumQuantity × cuttingLengthMeters → quantity in KM → quantity in M.
 * Always shown in km (with metres), the unit cable is sold in.
 */
export interface SoLineLengthInput {
  quantity?: unknown;
  quantityUom?: string | null;
  lengthMeters?: unknown;
  cuttingLengthMeters?: unknown;
  drumQuantity?: unknown;
}

const n = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? x : null;
};

export function soLineLengthMeters(line: SoLineLengthInput): number | null {
  const length = n(line.lengthMeters);
  if (length) return length;
  const drums = n(line.drumQuantity);
  const cut = n(line.cuttingLengthMeters);
  if (drums && cut) return drums * cut;
  const q = n(line.quantity);
  const uom = String(line.quantityUom || '').toUpperCase();
  if (q && uom === 'KM') return q * 1000;
  if (q && (uom === 'M' || uom === 'MTR' || uom === 'METER')) return q;
  return null;
}

export function soLineLengthKm(line: SoLineLengthInput): number | null {
  const m = soLineLengthMeters(line);
  return m == null ? null : m / 1000;
}

export function formatSoLineLength(line: SoLineLengthInput): string {
  const m = soLineLengthMeters(line);
  if (m == null) return '—';
  const km = m / 1000;
  return `${km.toLocaleString(undefined, { maximumFractionDigits: 3 })} km (${m.toLocaleString(undefined, { maximumFractionDigits: 0 })} m)`;
}
