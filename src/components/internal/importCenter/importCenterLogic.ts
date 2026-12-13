/**
 * Pure helpers for the Import Center wizard: step gating, maker/checker rules, labels and
 * formatting. Kept free of React so they are unit-testable and so the UI never re-implements a
 * business rule -- the server remains the enforcement point (these only decide what to show).
 */
import type { BatchDetailDto, JobDto, LifecycleStatus } from '../../../services/importCenterApiService';

export type StepId = 'upload' | 'structure' | 'mapping' | 'relationships' | 'validate' | 'dryrun' | 'approval' | 'report';

export const WIZARD_STEPS: { id: StepId; label: string }[] = [
  { id: 'upload', label: 'Upload' },
  { id: 'structure', label: 'Structure' },
  { id: 'mapping', label: 'Mapping' },
  { id: 'relationships', label: 'Relationships' },
  { id: 'validate', label: 'Validate' },
  { id: 'dryrun', label: 'Dry Run' },
  { id: 'approval', label: 'Approval' },
  { id: 'report', label: 'Import Report' },
];

const STAGED: LifecycleStatus[] = ['VALIDATED', 'AWAITING_APPROVAL', 'APPROVED', 'QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'ROLLED_BACK', 'REJECTED'];
const EXECUTION: LifecycleStatus[] = ['APPROVED', 'QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'ROLLED_BACK'];

/** A step is reachable once the data it shows exists. Sequence is advisory, not a security control. */
export function isStepEnabled(step: StepId, detail: BatchDetailDto | null): boolean {
  if (step === 'upload') return true;
  if (!detail) return false;
  const status = detail.batch.lifecycleStatus;
  const hasFiles = detail.files.length > 0;
  const staged = STAGED.includes(status);
  const hasDryRun = Boolean(detail.batch.metricsJson?.dryRun);
  switch (step) {
    case 'structure':
    case 'mapping':
    case 'validate':
      return hasFiles;
    case 'relationships':
      return hasFiles && staged;
    case 'dryrun':
      return staged && ['VALIDATED', 'AWAITING_APPROVAL', 'APPROVED', 'QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'ROLLED_BACK'].includes(status);
    case 'approval':
      return hasDryRun && ['VALIDATED', 'AWAITING_APPROVAL', 'APPROVED', 'REJECTED', ...EXECUTION].includes(status);
    case 'report':
      return EXECUTION.includes(status);
    default:
      return false;
  }
}

/** The step a batch should open on, from its lifecycle. */
export function defaultStepFor(detail: BatchDetailDto | null): StepId {
  if (!detail || detail.files.length === 0) return 'upload';
  switch (detail.batch.lifecycleStatus) {
    case 'DRAFT':
      return 'structure';
    case 'VALIDATED':
      return detail.batch.metricsJson?.dryRun ? 'approval' : 'dryrun';
    case 'AWAITING_APPROVAL':
    case 'REJECTED':
      return 'approval';
    case 'APPROVED':
    case 'QUEUED':
    case 'PROCESSING':
    case 'COMPLETED':
    case 'FAILED':
    case 'ROLLED_BACK':
      return 'report';
    default:
      return 'structure';
  }
}

/** Mapping, sheet and upload edits are only accepted while the batch is DRAFT or VALIDATED. */
export function isBatchEditable(status: LifecycleStatus | undefined): boolean {
  return status === 'DRAFT' || status === 'VALIDATED';
}

export function shouldPoll(detail: BatchDetailDto | null, activeJob: JobDto | null): boolean {
  if (activeJob && (activeJob.status === 'QUEUED' || activeJob.status === 'RUNNING')) return true;
  const s = detail?.batch.lifecycleStatus;
  if (s === 'QUEUED' || s === 'PROCESSING') return true;
  return detail?.batch.stageLabel === 'ROLLING_BACK';
}

// ---- maker / checker -------------------------------------------------------------------------------

export interface ApprovalView {
  canSubmit: boolean;
  /** Approve/Reject controls are shown. */
  showDecision: boolean;
  /** Approve/Reject controls are usable. */
  canDecide: boolean;
  /** Why the decision is disabled (shown next to the disabled controls). */
  blockedReason: string | null;
}

/**
 * D6: the approver must differ from the submitter. The server enforces it unconditionally
 * (APPROVER_MUST_DIFFER); the UI mirrors it so the maker sees why they cannot decide.
 */
export function approvalView(input: {
  lifecycleStatus: LifecycleStatus;
  submittedById: string | null;
  currentUserId: string | null | undefined;
  canCreate: boolean;
  canApprove: boolean;
  hasDryRun: boolean;
}): ApprovalView {
  const { lifecycleStatus: status, submittedById, currentUserId, canCreate, canApprove, hasDryRun } = input;
  const canSubmit = status === 'VALIDATED' && canCreate && hasDryRun;
  const showDecision = status === 'AWAITING_APPROVAL' && canApprove;
  const isMaker = Boolean(currentUserId && submittedById && currentUserId === submittedById);
  return {
    canSubmit,
    showDecision,
    canDecide: showDecision && !isMaker,
    blockedReason: showDecision && isMaker ? 'You submitted this batch. A different approver must approve or reject it (maker-checker rule).' : null,
  };
}

// ---- labels ----------------------------------------------------------------------------------------

export const LIFECYCLE_LABEL: Record<LifecycleStatus, string> = {
  DRAFT: 'Draft',
  VALIDATED: 'Validated',
  AWAITING_APPROVAL: 'Awaiting approval',
  APPROVED: 'Approved',
  QUEUED: 'Queued',
  PROCESSING: 'Processing',
  COMPLETED: 'Completed',
  REJECTED: 'Rejected',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  ROLLED_BACK: 'Rolled back',
};

export type Tone = 'neutral' | 'success' | 'warning' | 'error' | 'info' | 'brand';

export function lifecycleTone(status: LifecycleStatus): Tone {
  switch (status) {
    case 'COMPLETED':
    case 'APPROVED':
      return 'success';
    case 'FAILED':
    case 'REJECTED':
      return 'error';
    case 'AWAITING_APPROVAL':
    case 'ROLLED_BACK':
      return 'warning';
    case 'QUEUED':
    case 'PROCESSING':
    case 'VALIDATED':
      return 'info';
    default:
      return 'neutral';
  }
}

const HELD_LABELS: Record<string, string> = {
  HELD_NEW_CABLE_NEEDS_CODES: 'New cable: itemCode / customerCode not supplied (D1)',
  HELD_NEW_DRUM_NEEDS_DIMENSIONS: 'New drum: dimensions / capacity not supplied (D2)',
  HELD_ROW_ERROR: 'Row has a validation error',
  HELD_DUPLICATE: 'Duplicate key in the file',
  HELD_BOM_HAS_ERROR: 'BOM contains an error row',
  HELD_BOM_HAS_NEGATIVE_VALUE: 'BOM contains a negative value',
  HELD_ROUTING_HAS_ERROR: 'Routing contains an error row',
  HELD_ROUTING_HAS_NEGATIVE_VALUE: 'Routing contains a negative value',
  HELD_MBOM_HAS_NEGATIVE_VALUE: 'MBOM line has a negative value',
  HELD_DRUM_NOT_IN_MASTER: 'Drum not in the drum master',
  HELD_UNRESOLVED_RELATION: 'Unresolved relation',
};

export function heldReasonLabel(code: string): string {
  return HELD_LABELS[code] ?? code.replace(/^HELD_/, '').replace(/_/g, ' ').toLowerCase();
}

export const DIFFERENCE_KINDS = [
  { kind: 'VALUE', label: 'Value (business difference)', hint: 'Source and master disagree; review before relying on the staged value.' },
  { kind: 'ROUNDING', label: 'Rounding', hint: 'Equal after the legacy rounding rule.' },
  { kind: 'COSMETIC', label: 'Cosmetic', hint: 'Differs only by case or whitespace.' },
  { kind: 'MASTER_DERIVED', label: 'Master derived', hint: 'The master value was generated by the legacy importer.' },
  { kind: 'MASTER_EMPTY', label: 'Master empty', hint: 'Master has no value; the source enriches it.' },
] as const;

/** Sum per-kind master-difference counts across every entity of a dry run / promotion result. */
export function sumDifferences(entities: Record<string, { differences?: Partial<Record<string, number>> }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of Object.values(entities)) for (const [k, v] of Object.entries(e.differences ?? {})) out[k] = (out[k] ?? 0) + (v ?? 0);
  return out;
}

export const ENTITY_LABEL: Record<string, string> = {
  c2_cable: 'Cables',
  c2_drum: 'Drums',
  c2_putup_drum: 'Put-up / drum',
  c2_drum_usage: 'Material drum usage',
  c2_dbom: 'Design BOM headers',
  c2_dbom_item: 'Design BOM items',
  c2_routing: 'Routings',
  c2_mbom: 'Manufacturing BOM',
  source_material: 'Source materials',
};

export const RELATION_LABEL: Record<string, string> = {
  CABLE_PUTUP: 'Cable to put-up',
  PUTUP_DRUM: 'Put-up to drum',
  MATERIAL_DRUM_USAGE: 'Material to drum usage',
  MATERIAL_DBOM: 'Material to design BOM',
  DBOM_ITEM_COMPONENT: 'BOM item to component',
  MATERIAL_ROUTING: 'Material to routing',
  ROUTING_MBOM: 'Routing to manufacturing BOM',
  MBOM_COMPONENT: 'MBOM line to component',
  COMPONENT_RAW_MATERIAL: 'Component to raw material master',
};

export function relationLabel(type: string): string {
  return RELATION_LABEL[type] ?? type.replace(/_/g, ' ').toLowerCase();
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '-';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function percent(n: number | null | undefined): string {
  return n === null || n === undefined ? '-' : `${Math.round(n * 100)}%`;
}

export function confirmRollbackText(counts: { toInsert: number; toUpdate: number; unchanged: number; held: number } | null, batchNumber: string): string {
  const c = counts ?? { toInsert: 0, toUpdate: 0, unchanged: 0, held: 0 };
  const n = (v: number) => v.toLocaleString('en-US');
  return `Roll back batch ${batchNumber}? This removes the ${n(c.toInsert)} record(s) the import inserted and restores the previously active dataset version. ${n(c.unchanged)} unchanged and ${n(c.held)} held row(s) were never written, and the cable, drum and raw-material masters are not modified by an import or by its rollback.`;
}

// ---- mapping ---------------------------------------------------------------------------------------

/** D1: a Material No. column identifies the record; itemCode / customerCode may never be taken from it. */
export const MATERIAL_NO_FORBIDDEN_TARGETS = ['itemCode', 'customerCode'] as const;

export function isTargetDisabledForColumn(materialNumberColumn: boolean, targetField: string): boolean {
  return materialNumberColumn && (MATERIAL_NO_FORBIDDEN_TARGETS as readonly string[]).includes(targetField);
}

export type MappingChip = 'CONFIRMED' | 'PROPOSED' | 'AMBIGUOUS' | 'UNMAPPED';

export interface MappingRowState {
  key: string;
  target: string | null;
  /** The matcher flagged this column's proposal as ambiguous. */
  ambiguous: boolean;
  /** The admin explicitly confirmed an ambiguous proposal (or chose the target by hand). */
  confirmed: boolean;
  /** Already stored as a CONFIRMED decision on the server. */
  saved: boolean;
  /** The admin changed the target in this session. */
  edited: boolean;
}

export function mappingChip(r: MappingRowState): MappingChip {
  if (!r.target) return r.ambiguous && !r.saved ? 'AMBIGUOUS' : 'UNMAPPED';
  if (r.ambiguous && !r.confirmed && !r.saved) return 'AMBIGUOUS';
  if (r.saved && !r.edited) return 'CONFIRMED';
  return 'PROPOSED';
}

/**
 * PUT payload: every decided column. An ambiguous proposal the admin has not confirmed is omitted
 * (left undecided, so the server keeps blocking validation) instead of being silently accepted.
 */
export function buildMappingPayload(rows: MappingRowState[]): { sourceColumnKey: string; targetField: string | null; confirm: boolean }[] {
  const out: { sourceColumnKey: string; targetField: string | null; confirm: boolean }[] = [];
  for (const r of rows) {
    if (r.ambiguous && !r.confirmed && !r.saved && !r.edited) continue;
    out.push({ sourceColumnKey: r.key, targetField: r.target, confirm: true });
  }
  return out;
}
