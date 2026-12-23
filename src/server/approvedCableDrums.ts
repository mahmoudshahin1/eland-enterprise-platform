/**
 * R13-14.6: the approved default drum of a cable as a suggestion on the Technical Office's Cutting & Drums. For Sales quotations and the
 * Technical Office path only: a customer's own (Eland / VIP) inquiry chooses its drums as before. No price is read.
 */
import type { PrismaClient } from '@prisma/client';
import type { ApprovedDrumSuggestion } from '../domain/approvedCableDrum';
import { salesPricingApprovalApplies } from '../domain/salesPricingApproval';
import { allowedDrumCodesForLine } from './packing/linePackingResolve';

/**
 * By line id, the default of the line's cable: its approved drum (active in the Drum Master) and length per drum. None when the cable has
 * no approved list, the drum is inactive or gone, or the cable's packing is on and its rules do not allow that drum.
 */
export async function approvedDrumsOfLines(
  db: PrismaClient,
  inquiry: { id: string; commercialMetadata: unknown },
  lines: ReadonlyArray<{ id: string; materialNumber: string | null }>
): Promise<Map<string, ApprovedDrumSuggestion>> {
  const out = new Map<string, ApprovedDrumSuggestion>();
  if (!salesPricingApprovalApplies(inquiry)) return out;
  const materials = [...new Set(lines.map((l) => l.materialNumber).filter((v): v is string => Boolean(v)))];
  const defaults = materials.length ? await db.cableDrum.findMany({ where: { materialNumber: { in: materials }, status: 'CURRENT', isDefault: true } }) : [];
  if (defaults.length === 0) return out;
  const active = new Set((await db.drumMaster.findMany({ where: { drumCode: { in: defaults.map((d) => d.drumCode) }, status: 'ACTIVE' }, select: { drumCode: true } })).map((d) => d.drumCode));
  const byCable = new Map(defaults.filter((d) => active.has(d.drumCode)).map((d) => [d.materialNumber, { drumCode: d.drumCode, lengthM: Number(d.lengthM) }]));
  for (const line of lines) {
    const suggestion = line.materialNumber ? byCable.get(line.materialNumber) : undefined;
    if (!suggestion) continue;
    const allowed = await allowedDrumCodesForLine(db, line.id);
    if (!allowed || allowed.includes(suggestion.drumCode)) out.set(line.id, suggestion);
  }
  return out;
}
