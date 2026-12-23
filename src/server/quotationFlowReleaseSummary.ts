/**
 * What the Technical Office hands over on release: how many drums the cables are cut on, and how many
 * containers the container study needs. The release notice carries both, and Costing sees them in its box.
 * No prices, cost or shipping charges here.
 */

import { getPrisma } from './db';
import { loadFingerprintLines, readContainerStudyStamp, stampIsStale, technicalDrumFingerprint } from './technicalContainerStamp';
import { currentContainerInputsHash } from './containerStudy/containerInputsHash';
import { planMixWords } from '../domain/containerStudy/containerPlanRecord';

export interface QuotationTechnicalSummary {
  cables: number;
  /** Cables with at least one drum row in their cutting schedule. */
  cablesWithDrums: number;
  drums: number;
  /** Containers of the chosen (or else recommended) type; null when no container study was calculated. */
  containers: number | null;
  containerTypeCode: string | null;
  /** True when the engineer picked the container type; false when it is the study's recommendation. */
  containerTypeSelected: boolean;
  /** R13-8A: the state of the saved plan the count comes from (LEGACY = saved before the checks), null when it comes from a server study or there is none. */
  containerState?: 'PRELIMINARY' | 'FINAL' | 'LEGACY' | null;
  /** The saved plan in words when it uses more than one type. */
  containerMix?: string | null;
}

/** Drums on one cable: the sum of "No. of drums" over its drum schedule rows. */
export function countScheduleDrums(schedule: unknown): number {
  if (!schedule || typeof schedule !== 'object') return 0;
  const rows = (schedule as { rows?: unknown }).rows;
  if (!Array.isArray(rows)) return 0;
  let total = 0;
  for (const row of rows) {
    const n = Number((row as { noOfDrums?: unknown } | null)?.noOfDrums);
    if (Number.isFinite(n) && n > 0) total += Math.trunc(n);
  }
  return total;
}

/** Same order as the container study screen's recommendation: most drums packed, fewest containers, best use. */
function recommendedType(containers: Array<{ typeCode: string; drumCountQ3: number; utilizationWeightPct: number }>): string | null {
  const byType = new Map<string, { drums: number; containers: number; utilization: number }>();
  for (const c of containers) {
    const t = byType.get(c.typeCode) ?? { drums: 0, containers: 0, utilization: 0 };
    t.drums += c.drumCountQ3;
    t.containers += 1;
    t.utilization += c.utilizationWeightPct;
    byType.set(c.typeCode, t);
  }
  return (
    [...byType.entries()]
      .map(([typeCode, t]) => ({ typeCode, drums: t.drums, containers: t.containers, avg: t.utilization / t.containers }))
      .sort((a, b) => b.drums - a.drums || a.containers - b.containers || b.avg - a.avg || a.typeCode.localeCompare(b.typeCode))[0]?.typeCode ?? null
  );
}

/**
 * Containers needed, read from the study's result: it holds one packing per container type, so the
 * count is for one type only. The type the engineer selected wins, else the study's recommendation.
 */
export function containerCountFor(
  containers: Array<{ typeCode: string | null; drumCountQ3: number; utilizationWeightPct: number }>,
  selectedTypeCode: string | null
): { containers: number | null; typeCode: string | null; selected: boolean } {
  const typed = containers.filter((c): c is { typeCode: string; drumCountQ3: number; utilizationWeightPct: number } => Boolean(c.typeCode));
  if (typed.length === 0) return { containers: null, typeCode: null, selected: false };
  const selectedCount = selectedTypeCode ? typed.filter((c) => c.typeCode === selectedTypeCode).length : 0;
  if (selectedTypeCode && selectedCount > 0) return { containers: selectedCount, typeCode: selectedTypeCode, selected: true };
  const recommended = recommendedType(typed);
  if (!recommended) return { containers: null, typeCode: null, selected: false };
  return { containers: typed.filter((c) => c.typeCode === recommended).length, typeCode: recommended, selected: false };
}

/** Plain line for the release notice, e.g. "12 drums, 2 containers (40HC)." */
/** " (40HQ, preliminary)", " (1 × 40HQ + 1 × 20STD, final)", " (40HQ, legacy plan, not verified)", or nothing. */
function containerDetail(summary: QuotationTechnicalSummary): string {
  const what = summary.containerMix || summary.containerTypeCode || '';
  const state = summary.containerState === 'LEGACY' ? 'legacy plan, not verified' : summary.containerState ? summary.containerState.toLowerCase() : '';
  const parts = [what, state].filter(Boolean);
  return parts.length ? ` (${parts.join(', ')})` : '';
}

export function technicalSummaryLine(summary: QuotationTechnicalSummary | null | undefined): string {
  if (!summary) return '';
  const drums = `${summary.drums} ${summary.drums === 1 ? 'drum' : 'drums'}`;
  const containers =
    summary.containers === null
      ? 'no container study'
      : `${summary.containers} ${summary.containers === 1 ? 'container' : 'containers'}${containerDetail(summary)}`;
  return `${drums}, ${containers}.`;
}

const LIVE_STUDY = new Set(['DRAFT', 'VALIDATED', 'CONFIRMED']);

export async function getQuotationTechnicalSummary(inquiryId: string): Promise<QuotationTechnicalSummary | null> {
  const prisma = getPrisma();
  if (!prisma) return null;
  const [lines, studies, inquiry] = await Promise.all([
    loadFingerprintLines(prisma, inquiryId),
    prisma.containerStudy.findMany({
      where: { inquiryId },
      orderBy: [{ createdAt: 'desc' }],
      select: {
        status: true,
        shipmentGroup: { select: { containerTypePreferenceCode: true } },
        currentResult: { select: { containers: { select: { typeCode: true, drumCountQ3: true, utilizationWeightPct: true } } } },
      },
    }),
    prisma.commercialInquiry.findUnique({ where: { id: inquiryId }, select: { commercialMetadata: true } }),
  ]);
  const perLine = lines.map((l) => countScheduleDrums(l.drumSchedule));
  // The same study the container study screen shows: the newest live one, else the newest.
  const study = studies.find((s) => LIVE_STUDY.has(s.status)) ?? studies[0] ?? null;
  const counted = containerCountFor(
    (study?.currentResult?.containers ?? []).map((c) => ({ typeCode: c.typeCode, drumCountQ3: c.drumCountQ3, utilizationWeightPct: Number(c.utilizationWeightPct ?? 0) })),
    study?.shipmentGroup?.containerTypePreferenceCode ?? null
  );
  // No server study: the plan the engineer built on the quotation page (the Eland way, in the browser),
  // as long as the drums did not change after it.
  const stamp = counted.containers === null ? readContainerStudyStamp(inquiry?.commercialMetadata, inquiryId) : null;
  const inputsHashNow = stamp?.record?.inputsHash ? await currentContainerInputsHash(prisma, inquiryId) : null;
  const browserPlan = stamp?.plan && !stampIsStale(stamp, technicalDrumFingerprint(lines), inputsHashNow) ? stamp.plan : null;
  let containerState: QuotationTechnicalSummary['containerState'] = null;
  let containerMix: string | null = null;
  if (browserPlan) {
    counted.containers = browserPlan.containers;
    counted.typeCode = browserPlan.containerTypeCode;
    counted.selected = browserPlan.selected;
    // R13-8A: a plan saved with the checks says its state; one saved before them reads as a legacy plan, not verified.
    containerState = stamp?.record ? stamp.record.state : 'LEGACY';
    containerMix = stamp?.record ? planMixWords(stamp.record.arrangement.containers) : null;
  }
  return {
    cables: lines.length,
    cablesWithDrums: perLine.filter((n) => n > 0).length,
    drums: perLine.reduce((a, b) => a + b, 0),
    containers: counted.containers,
    containerTypeCode: counted.typeCode,
    containerTypeSelected: counted.selected,
    containerState,
    containerMix,
  };
}
