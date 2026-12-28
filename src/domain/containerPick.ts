/**
 * Which container a request travels in (owner decision, 27 Dec 2026): when the customer picked none, Calculate takes the
 * cheapest that holds the load; the customer's own pick always stays and is only warned about. One calculation for
 * Calculate and the Container Study.
 */
import { calculateCertifiedContainerStudy, resolveDrumMasterPhysicalDimensions, type CertifiedDrumInput } from './energyaCertifiedContainerStudyEngine';
import { constructionFromLine, estimateCableGeometry } from './cableGeometryEstimate';
import { parseInquiryDrumSchedule } from './inquiryDrumSchedule';
import { CONTAINER_WHEN_NONE_PICKED, hasContainerPrice, unitSeaFreightUsd } from './inquiryGrandTotal';

export const PICK_CONTAINER_TYPES = ['20STD', '40STD', '40HQ', '40OT'] as const;
export type PickContainerType = (typeof PICK_CONTAINER_TYPES)[number];

/** Tallest drum flange each type takes, with the limits the container engine labels by; an open top takes any. */
const FLANGE_BELOW_MM: Record<PickContainerType, number> = { '20STD': 2300, '40STD': 2300, '40HQ': 2600, '40OT': Infinity };
const INSIDE_WIDTH_MM = 2350;
const MAX_PAYLOAD_KG = 26000;

export interface PickDrumRecord {
  drumCode: string;
  description?: string | null;
  flange?: number | string | null;
  outerWidth?: number | string | null;
  emptyDrumNetWeightKg?: number | string | null;
}

/** Size and gross weight of a filled drum: Drum Master sizes when the drum is known. */
export function physicalDrum(master: PickDrumRecord[], code: string, cuttingLengthM: number, weightKgKm: number) {
  const d = master.find((x) => x.drumCode === code || x.description === code);
  const fallback = resolveDrumMasterPhysicalDimensions(code, cuttingLengthM, weightKgKm);
  if (!d || !(Number(d.flange) > 0)) return fallback;
  const tare = Number(d.emptyDrumNetWeightKg) > 0 ? Number(d.emptyDrumNetWeightKg) : Math.round(Number(d.flange) * 0.15);
  const cableKg = Math.round((cuttingLengthM / 1000) * weightKgKm);
  return { flangeMm: Number(d.flange), widthMm: Number(d.outerWidth) || fallback.widthMm, tareWeightKg: tare, grossWeightKg: cableKg + tare };
}

const mm = (n: number) => Math.round(n).toLocaleString('en-US');

/** Why this type cannot take one of the drums; null when each of them goes in. The screen and the server ask this. */
export function containerRefusal(type: PickContainerType, drums: CertifiedDrumInput[]): string | null {
  for (const d of drums) {
    if (d.flangeMm >= FLANGE_BELOW_MM[type]) return `A drum of this load is ${mm(d.flangeMm)} mm high and does not pass the door.`;
    if (d.widthMm > INSIDE_WIDTH_MM) return `A drum of this load is ${mm(d.widthMm)} mm wide, more than the inside of the box.`;
    if (d.grossWeightKg > MAX_PAYLOAD_KG) return `A drum of this load weighs ${mm(d.grossWeightKg)} kg, more than the box may carry.`;
  }
  return null;
}

/** Containers of this type for these drums; null when a drum does not go into this type at all. */
export function containersNeeded(type: PickContainerType, drums: CertifiedDrumInput[]): number | null {
  if (containerRefusal(type, drums)) return null;
  const study = calculateCertifiedContainerStudy(drums, 'Rolling', MAX_PAYLOAD_KG, type);
  const placed = study.containers.reduce((n, c) => n + c.placedDrums.length, 0);
  const asked = drums.reduce((n, d) => n + Math.max(0, Math.floor(d.quantity || 0)), 0);
  return asked > 0 && placed === asked ? study.containers.length : null;
}

/** The lowest total freight (containers times price) that holds every drum; null when the destination has no price. */
export function pickCheapestContainer(drums: CertifiedDrumInput[], destination: string | null | undefined): { type: PickContainerType; count: number; total: number } | null {
  if (!hasContainerPrice(destination)) return null;
  const options = PICK_CONTAINER_TYPES.flatMap((type) => {
    const count = containersNeeded(type, drums);
    return count ? [{ type, count, total: count * unitSeaFreightUsd(type, destination) }] : [];
  });
  return options.sort((a, b) => a.total - b.total || a.count - b.count)[0] ?? null;
}

export interface PickLine {
  lineNumber: number;
  materialNumber?: string | null;
  drumSchedule?: unknown;
  drumType?: string | null;
  cuttingLengthMeters?: unknown;
  requestedQuantity?: unknown;
  configurationPayload?: unknown;
  cableDescription?: string | null;
}

/** The filled drums of the request, or the number of the first line whose drum or cable weight is not known. */
export function drumsOfLines(lines: PickLine[], master: PickDrumRecord[], weightByMaterial: Record<string, number>): { drums: CertifiedDrumInput[] } | { missingLine: number } {
  const drums: CertifiedDrumInput[] = [];
  for (const line of lines) {
    const payload = (line.configurationPayload || {}) as Record<string, unknown>;
    const weight =
      Number(payload.approxWeightKgKm ?? payload.weightKgKm ?? payload.weight) ||
      weightByMaterial[line.materialNumber || ''] ||
      estimateCableGeometry(constructionFromLine(line as never))?.weightKgKm ||
      0;
    const rows =
      parseInquiryDrumSchedule(line.drumSchedule)?.rows ??
      (line.drumType && Number(line.cuttingLengthMeters) > 0
        ? [{ drumCode: line.drumType, cuttingLengthM: Number(line.cuttingLengthMeters), noOfDrums: Number(line.requestedQuantity) || 1 }]
        : []);
    const known = rows.every((r) => master.some((d) => (d.drumCode === r.drumCode || d.description === r.drumCode) && Number(d.flange) > 0));
    if (!rows.length || !known || !(weight > 0)) return { missingLine: line.lineNumber };
    for (const row of rows) {
      const dims = physicalDrum(master, row.drumCode, row.cuttingLengthM || 500, weight);
      drums.push({ drumCode: row.drumCode, flangeMm: dims.flangeMm, widthMm: dims.widthMm, grossWeightKg: dims.grossWeightKg, quantity: row.noOfDrums || 1 });
    }
  }
  return { drums };
}

/** The same refusal judged from the lines of a request; a load with an unknown drum or weight is not judged. */
export function containerRefusalForLines(type: PickContainerType, lines: PickLine[], master: PickDrumRecord[], weightByMaterial: Record<string, number>): string | null {
  const load = drumsOfLines(lines, master, weightByMaterial);
  return 'missingLine' in load ? null : containerRefusal(type, load.drums);
}

export interface ContainerChoice {
  preferredContainerType: PickContainerType | null;
  preferredContainerCount: number | null;
  containerPickedBy: 'CUSTOMER' | 'AUTO' | null;
  /** What the customer must read about the container; null when there is nothing to say. */
  containerNotice: string | null;
}

/**
 * The container fields after a Calculate. A saved container without containerPickedBy was saved before this rule and
 * counts as the customer's.
 */
export function containerChoiceAfterCalculate(
  meta: Record<string, unknown>,
  lines: PickLine[],
  master: PickDrumRecord[],
  weightByMaterial: Record<string, number>
): ContainerChoice {
  const saved = PICK_CONTAINER_TYPES.find((t) => t === meta.preferredContainerType) ?? null;
  const own = saved && meta.containerPickedBy !== 'AUTO' ? saved : null;
  const load = drumsOfLines(lines, master, weightByMaterial);
  const fallback = `The sea freight is a general estimate for one ${CONTAINER_WHEN_NONE_PICKED.type}.`;
  const none = (why: string): ContainerChoice => ({ preferredContainerType: null, preferredContainerCount: null, containerPickedBy: null, containerNotice: `${why} ${fallback}` });

  if (own) {
    const savedCount = Number(meta.preferredContainerCount) || 1;
    const kept = (count: number, containerNotice: string | null): ContainerChoice => ({ preferredContainerType: own, preferredContainerCount: count, containerPickedBy: 'CUSTOMER', containerNotice });
    if ('missingLine' in load) return kept(savedCount, `The drum or cable weight of line ${load.missingLine} is not known, so your ${own} could not be checked against the load.`);
    const need = containersNeeded(own, load.drums);
    if (need == null) return kept(savedCount, `A drum of this load does not go into your ${own}. It is kept as you picked it: choose another in Container Study.`);
    return kept(need, need > 1 ? `The load needs ${need} × ${own}, and the total counts ${need}. Your container type is kept.` : null);
  }

  const destination = typeof meta.deliveryDestination === 'string' ? meta.deliveryDestination : null;
  if (!hasContainerPrice(destination)) return none('No container price is set for this destination, so no container was picked.');
  if ('missingLine' in load) return none(`The drum or cable weight of line ${load.missingLine} is not known, so no container was picked.`);
  const best = pickCheapestContainer(load.drums, destination);
  if (!best) return none('No container type takes every drum of this load, so none was picked.');
  return { preferredContainerType: best.type, preferredContainerCount: best.count, containerPickedBy: 'AUTO', containerNotice: null };
}
