import { drumTypeLabelFromCode } from './drumScheduleDocument';

export type PackingType = 'Steel' | 'Wooden' | 'Wooden Fumigated';

/** The Packing Type of a drum (owner decision D9), from the Drum Master's own words and the drum code; null when they do not say it. */
export function packingTypeOf(drum: { drumCode: string; drumType?: string | null; description?: string | null }): PackingType | null {
  const words = `${drum.drumType ?? ''} ${drum.description ?? ''}`;
  const kind = `${drumTypeLabelFromCode(drum.drumCode, drum.drumType) ?? ''} ${words}`;
  if (/steel/i.test(kind) && !/wood/i.test(kind)) return 'Steel';
  if (!/wood/i.test(kind) || /plywood/i.test(kind)) return null;
  return /fumigat|ispm|heat.?treat/i.test(words) ? 'Wooden Fumigated' : 'Wooden';
}

export const NOT_ENTERED = 'Not entered';

/** Flange x barrel x width in mm; "Not entered" unless the Drum Master holds all three. */
export function drumSizeText(drum: { flange?: unknown; barrel?: unknown; width?: unknown } | null | undefined): string {
  const sizes = [drum?.flange, drum?.barrel, drum?.width].map(Number);
  return sizes.every((n) => Number.isFinite(n) && n > 0) ? sizes.map((n) => Math.round(n)).join(' x ') : NOT_ENTERED;
}
