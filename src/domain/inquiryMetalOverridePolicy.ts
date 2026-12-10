/**
 * VIP inquiry metal-price override rules (UX-1a2).
 * Override is inquiry-scoped only — never mutates published / global LME rows.
 */

export const INQUIRY_METAL_OVERRIDE_BAND = {
  /** Reject rates below 50% of the reference LME cash ask. */
  minRatio: 0.5,
  /** Reject rates above 200% of the reference LME cash ask. */
  maxRatio: 2,
} as const;

/** Absolute floor/ceiling when no LME reference exists on the inquiry. */
export const INQUIRY_METAL_ABSURD_BOUNDS = {
  minUsdPerMt: 100,
  maxUsdPerMt: 100_000,
} as const;

export type MetalOverrideProcessCode = 'VIP_FAST_TRACK' | 'STANDARD_WORKFLOW' | string;

function fail(message: string, code: string): never {
  throw Object.assign(new Error(message), { code });
}

function parsePositive(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function ratesEqual(a: number | null, b: number | null): boolean {
  if (a == null || b == null) return a === b;
  return Math.abs(a - b) < 1e-9;
}

function readOriginalRate(meta: Record<string, unknown>, metal: 'copper' | 'aluminium'): number | null {
  const snap = meta.originalSystemDefault;
  if (!snap || typeof snap !== 'object' || Array.isArray(snap)) return null;
  const side = (snap as Record<string, unknown>)[metal];
  if (!side || typeof side !== 'object' || Array.isArray(side)) return null;
  return parsePositive((side as Record<string, unknown>).priceRate);
}

function readRate(meta: Record<string, unknown>, metal: 'copper' | 'aluminium'): number | null {
  return parsePositive(meta[metal === 'copper' ? 'copperPriceRate' : 'aluminiumPriceRate']);
}

function readSource(meta: Record<string, unknown>, metal: 'copper' | 'aluminium'): string {
  return String(meta[metal === 'copper' ? 'copperPriceSource' : 'aluminiumPriceSource'] || '')
    .trim()
    .toUpperCase();
}

/** True when copper or aluminium header rate / source would change. */
export function metalHeaderRatesChanged(
  existingMeta: Record<string, unknown>,
  incomingMeta: Record<string, unknown>
): boolean {
  for (const metal of ['copper', 'aluminium'] as const) {
    const nextRate = Object.prototype.hasOwnProperty.call(
      incomingMeta,
      metal === 'copper' ? 'copperPriceRate' : 'aluminiumPriceRate'
    )
      ? readRate({ ...existingMeta, ...incomingMeta }, metal)
      : readRate(existingMeta, metal);
    const prevRate = readRate(existingMeta, metal);
    if (!ratesEqual(prevRate, nextRate)) return true;

    const nextSource = Object.prototype.hasOwnProperty.call(
      incomingMeta,
      metal === 'copper' ? 'copperPriceSource' : 'aluminiumPriceSource'
    )
      ? readSource({ ...existingMeta, ...incomingMeta }, metal)
      : readSource(existingMeta, metal);
    if (nextSource !== readSource(existingMeta, metal)) return true;
  }
  return false;
}

export function inquiryHasCustomerMetalOverride(meta: Record<string, unknown> | null | undefined): boolean {
  if (!meta) return false;
  return readSource(meta, 'copper') === 'INQUIRY_OVERRIDE' || readSource(meta, 'aluminium') === 'INQUIRY_OVERRIDE';
}

/**
 * Validate a VIP override rate against the inquiry LME reference (originalSystemDefault or market quote).
 * Does not write MarketMetalPrice / global LME.
 */
export function assertMetalRateWithinLmeBand(
  rate: number,
  lmeReference: number | null,
  metalLabel: 'Copper' | 'Aluminium'
): void {
  if (!(rate > 0) || !Number.isFinite(rate)) {
    fail(`${metalLabel} price must be a number greater than 0.`, 'METAL_OVERRIDE_INVALID');
  }
  if (lmeReference != null && lmeReference > 0) {
    const min = lmeReference * INQUIRY_METAL_OVERRIDE_BAND.minRatio;
    const max = lmeReference * INQUIRY_METAL_OVERRIDE_BAND.maxRatio;
    if (rate < min || rate > max) {
      fail(
        `${metalLabel} override ${rate} USD/MT is outside the allowed band (${min.toFixed(2)}–${max.toFixed(2)}) of LME ${lmeReference} USD/MT.`,
        'METAL_OVERRIDE_OUT_OF_BAND'
      );
    }
    return;
  }
  if (rate < INQUIRY_METAL_ABSURD_BOUNDS.minUsdPerMt || rate > INQUIRY_METAL_ABSURD_BOUNDS.maxUsdPerMt) {
    fail(
      `${metalLabel} override ${rate} USD/MT is outside the sane range (${INQUIRY_METAL_ABSURD_BOUNDS.minUsdPerMt}–${INQUIRY_METAL_ABSURD_BOUNDS.maxUsdPerMt} USD/MT).`,
      'METAL_OVERRIDE_ABSURD'
    );
  }
}

/**
 * Server gate for inquiry header metal PATCH.
 * - Standard: reject any rate that would become an override (differs from create-time LME snapshot).
 * - VIP: allow override only within the LME band; clear (match LME) always allowed.
 * - Issued quotation: reject any metal rate/source change.
 * Never mutates global LME.
 */
export function assertInquiryMetalOverridePatchAllowed(args: {
  processCode: MetalOverrideProcessCode;
  existingMeta: Record<string, unknown>;
  incomingMeta: Record<string, unknown>;
  quotationIssued: boolean;
}): void {
  const { processCode, existingMeta, incomingMeta, quotationIssued } = args;
  if (!metalHeaderRatesChanged(existingMeta, incomingMeta)) return;

  if (quotationIssued) {
    fail(
      'Metal prices are locked after the quotation is issued. Create a revision to change them.',
      'METAL_OVERRIDE_LOCKED'
    );
  }

  const merged = { ...existingMeta, ...incomingMeta };
  const isVip = processCode === 'VIP_FAST_TRACK';

  for (const metal of ['copper', 'aluminium'] as const) {
    const label = metal === 'copper' ? 'Copper' : 'Aluminium';
    const nextRate = readRate(merged, metal);
    const original = readOriginalRate(existingMeta, metal);
    const prevRate = readRate(existingMeta, metal);

    if (ratesEqual(nextRate, prevRate) && readSource(merged, metal) === readSource(existingMeta, metal)) {
      continue;
    }

    if (nextRate == null) {
      // Clearing a rate is not an override; costing readiness will block later.
      continue;
    }

    const isOverride = original == null || !ratesEqual(nextRate, original);

    if (!isVip && isOverride) {
      fail(
        `${label} price override is only allowed on VIP Fast Track inquiries.`,
        'METAL_OVERRIDE_VIP_ONLY'
      );
    }

    if (isVip && isOverride) {
      assertMetalRateWithinLmeBand(nextRate, original, label);
    }
  }
}
