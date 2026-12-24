/**
 * Item 9.2: the five stages an inquiry moves through, so the same inquiry reads the same colour on
 * its card, its status dot and the dashboard chart. The stage tints are CSS tokens in src/index.css
 * (--stage-<stage>-bg / --stage-<stage>-fg); this file only decides which stage an inquiry is in.
 *
 * The stages follow the customer journey (VIP_JOURNEY_STEPS): Cables, Cutting & drums, Calculate,
 * Offer, Submit & contract. The container study is optional and is not a stage. Approved keeps its
 * orange pill and is not a stage tint; an approved inquiry is in the Submit & contract stage.
 */
import { parseInquiryDrumSchedule } from './inquiryDrumSchedule';
import { isInquiryOrdered } from './inquiryOrderState';

export type InquiryStage = 'cables' | 'drums' | 'calculate' | 'offer' | 'submit';

export const INQUIRY_STAGES: readonly InquiryStage[] = ['cables', 'drums', 'calculate', 'offer', 'submit'];

export const INQUIRY_STAGE_LABELS: Record<InquiryStage, string> = {
  cables: 'Cables',
  drums: 'Cutting & drums',
  calculate: 'Calculate',
  offer: 'Offer',
  submit: 'Submit & contract',
};

/** The token pair for a stage, for places that need the colour itself (charts). */
export function inquiryStageColorVar(stage: InquiryStage, part: 'bg' | 'fg' = 'fg'): string {
  return `var(--stage-${stage}-${part})`;
}

export interface InquiryStageLineInput {
  drumSchedule?: unknown;
  cuttingLengthMeters?: unknown;
  materialCost?: unknown;
}

export interface InquiryStageInput {
  status?: string | null;
  commercialMetadata?: unknown;
  commercialProductsTotal?: unknown;
  lines?: InquiryStageLineInput[] | null;
}

function positive(value: unknown): boolean {
  if (value == null || value === '') return false;
  const n = Number(value);
  return Number.isFinite(n) && n > 0;
}

function lineHasDrums(line: InquiryStageLineInput): boolean {
  if (positive(line.cuttingLengthMeters)) return true;
  let schedule: unknown = line.drumSchedule;
  if (typeof schedule === 'string') {
    try {
      schedule = JSON.parse(schedule);
    } catch {
      return false;
    }
  }
  return (parseInquiryDrumSchedule(schedule)?.rows.length ?? 0) > 0;
}

function meta(input: InquiryStageInput): Record<string, unknown> {
  const raw = input.commercialMetadata;
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

/**
 * The stage an inquiry is in, or null for a cancelled inquiry (it has left the journey).
 * Non-draft statuses decide the stage on their own; a draft is placed by how far its lines have got.
 * The dashboard reads the same function on the server, so the chart and the cards agree.
 */
export function inquiryStage(input: InquiryStageInput): InquiryStage | null {
  const status = String(input.status || '').toUpperCase();
  if (status === 'CANCELLED' || status === 'CANCELED') return null;

  const m = meta(input);
  const lifecycle = String(m.portalLifecycle || '').toUpperCase();
  const ordered = isInquiryOrdered(m);
  if (
    status === 'CLOSED' ||
    status === 'SUBMITTED' ||
    m.submittedToSales === true ||
    lifecycle === 'ACCEPTED' ||
    ordered
  ) {
    return 'submit';
  }
  if (status === 'QUOTED' || status === 'READY_FOR_COMMERCIAL') return 'offer';
  if (status === 'UNDER_REVIEW' || status === 'ENGINEERING_REVIEW' || status === 'ENGINEERING_BLOCKED') {
    return 'calculate';
  }

  const lines = input.lines || [];
  if (lines.length === 0) return 'cables';
  const calculated = positive(input.commercialProductsTotal) || lines.some((line) => line.materialCost != null && line.materialCost !== '');
  if (calculated) return 'offer';
  if (lines.every(lineHasDrums)) return 'calculate';
  return 'drums';
}

/** Count inquiries per stage, in stage order, leaving out cancelled ones. */
export function countInquiriesByStage(inquiries: InquiryStageInput[]): Array<{ stage: InquiryStage; count: number }> {
  const counts = new Map<InquiryStage, number>(INQUIRY_STAGES.map((stage) => [stage, 0]));
  for (const inquiry of inquiries) {
    const stage = inquiryStage(inquiry);
    if (stage) counts.set(stage, (counts.get(stage) || 0) + 1);
  }
  return INQUIRY_STAGES.map((stage) => ({ stage, count: counts.get(stage) || 0 }));
}
