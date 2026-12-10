/**
 * CostSheet shipping + insurance: insCharged() and the shipping block of calc().
 */
import type { CostSheetGateError, CostSheetShippingInput } from './costSheetTypes';

/** Default insurance map (OneFlow DEF_INS, version 2). */
export const COST_SHEET_DEFAULT_INSURANCE_MAP: Readonly<Record<string, boolean>> = {
  EXW: false,
  'EX WORK': false,
  FOB: false,
  FCA: false,
  CFR: false,
  CIF: true,
  CIP: true,
  DAP: true,
  DDP: true,
};

/** Longest matching incoterm key wins (exact or followed by a space); unknown incoterm = charged. */
export function csInsCharged(map: Readonly<Record<string, boolean>>, term: string | null | undefined): boolean {
  const t = String(term || '').trim().toUpperCase();
  for (const k of Object.keys(map).sort((a, b) => b.length - a.length)) {
    if (t === k || t.startsWith(k + ' ')) return !!map[k];
  }
  return true;
}

export type CostSheetShippingOutcome =
  | { ok: true; ship: number; insuranceCharged: boolean }
  | { ok: false; error: CostSheetGateError };

/** ship = (r20*c20 + r40*c40) * usd / q, plus totalPrice * ins when the incoterm charges insurance. */
export function csShipping(
  sh: CostSheetShippingInput,
  insuranceMap: Readonly<Record<string, boolean>>,
  usd: number,
  q: number,
  totalPrice: number
): CostSheetShippingOutcome {
  const charged = csInsCharged(insuranceMap, sh.term);
  if (!(sh.c20 + sh.c40 > 0)) return { ok: true, ship: 0, insuranceCharged: charged };
  const bad = (n: number, r: number | null) => n > 0 && (r === null || r === undefined || !Number.isFinite(+r));
  if (bad(sh.c20, sh.r20) || bad(sh.c40, sh.r40)) {
    return {
      ok: false,
      error: {
        code: 'SHIPPING_RATE_MISSING',
        message: "Shipping rate is missing for this destination (20'/40'). Enter it or choose another destination.",
      },
    };
  }
  let ship = (((sh.r20 as number) * sh.c20 + (sh.r40 as number) * sh.c40) * usd) / q;
  if (charged) ship += totalPrice * sh.ins;
  return { ok: true, ship, insuranceCharged: charged };
}
