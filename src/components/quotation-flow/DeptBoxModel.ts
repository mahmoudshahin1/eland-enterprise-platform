/**
 * Department boxes on the Technical Office path (pure): which steps each box shows, and its words.
 */
import { workingDaysBetween } from '../../domain/quotationFlow';
import type { FlowAction, FlowEvent, FlowStage } from '../../services/quotationFlowApiService';

export type DeptBoxDepartment = 'procurement' | 'costing' | 'planning';
export type CostingScope = 'released' | 'questions' | 'all';

/** The steps a department box may show; anything else the user could do belongs to another screen. */
export const DEPT_BOX_ACTIONS: Record<DeptBoxDepartment, readonly FlowAction[]> = {
  procurement: ['procurement_reply'],
  costing: ['costing_reply', 'costing_return_to_technical_office', 'costing_complete'],
  planning: [],
};

/** The buttons to draw: only the steps the server lists as available, in the box's own order. */
export function deptActions(department: DeptBoxDepartment, available: readonly FlowAction[]): FlowAction[] {
  return DEPT_BOX_ACTIONS[department].filter((a) => available.includes(a));
}

/**
 * Costing done is drawn under the cost preview, not with the other buttons: on screen Costing reads the Technical
 * Office's work, then the cost preview, then presses Costing done.
 */
export const DEPT_ACTIONS_AFTER_PREVIEW: readonly FlowAction[] = ['costing_complete'];

/** The box's buttons split into those at the top and those under the cost preview (Costing only). */
export function splitDeptActions(department: DeptBoxDepartment, available: readonly FlowAction[]): { top: FlowAction[]; afterPreview: FlowAction[] } {
  const all = deptActions(department, available);
  if (department !== 'costing') return { top: all, afterPreview: [] };
  return { top: all.filter((a) => !DEPT_ACTIONS_AFTER_PREVIEW.includes(a)), afterPreview: all.filter((a) => DEPT_ACTIONS_AFTER_PREVIEW.includes(a)) };
}

/** What the top of the box says when its only step is under the cost preview. */
export const COSTING_DONE_BELOW_HINT = 'Read the technical view and the cost preview below, then press Costing done.';

/** The Costing box part a link names (`?scope=`): released by the Technical Office, questions from Sales, or all. */
export function parseCostingScope(value: string | null | undefined): CostingScope {
  return value === 'released' || value === 'questions' ? value : 'all';
}

export function isDeptBoxDepartment(value: unknown): value is DeptBoxDepartment {
  return value === 'procurement' || value === 'costing' || value === 'planning';
}

export const DEPT_BOX_TEXT: Record<DeptBoxDepartment, { title: string; subtitle: string; empty: string; pick: string; readOnly: string; doneHint: string }> = {
  procurement: {
    title: 'Procurement box',
    subtitle: 'Questions from Technical Office engineers.',
    empty: 'No quotation is waiting for Procurement.',
    pick: 'Pick a quotation.',
    readOnly: 'Nothing for Procurement to do on this quotation now.',
    doneHint: 'It went back to the Technical Office.',
  },
  costing: {
    title: 'Costing box',
    subtitle: 'Quotations the Technical Office released, and questions from Sales.',
    empty: 'Nothing is waiting for Costing.',
    pick: 'Pick a quotation.',
    readOnly: 'Nothing for Costing to do on this quotation now.',
    doneHint: 'Sales is notified.',
  },
  planning: {
    title: 'Released quotations',
    subtitle: 'Quotations the Technical Office released, newest first. Read only.',
    empty: 'No quotation has been released yet.',
    pick: 'Pick a quotation.',
    readOnly: 'Read only: Planning follows released quotations here.',
    doneHint: '',
  },
};

/** Where a quotation in the Costing box came from: a release by the Technical Office, or a question from Sales. */
export function costingSourceLabel(stage: FlowStage): string {
  if (stage === 'COSTING_QUESTION') return 'Question from Sales';
  if (stage === 'COSTING') return 'Technical Office release';
  return '—';
}

/**
 * The department's own counter: working days since the quotation reached the department it is in now
 * (Sunday to Thursday, Cairo time). Null when the arrival time is not known.
 */
export function departmentDaysHere(stageEnteredAt: string | null | undefined, now: Date = new Date()): number | null {
  if (!stageEnteredAt) return null;
  const from = new Date(stageEnteredAt);
  if (Number.isNaN(from.getTime()) || from.getTime() > now.getTime()) return 0;
  return Math.round(workingDaysBetween(from, now) * 10) / 10;
}

/** The newest step of one kind, for the comment it carries (events come newest first). */
export function latestEvent(events: readonly FlowEvent[], action: string): FlowEvent | null {
  let best: FlowEvent | null = null;
  for (const e of events) {
    if (e.action !== action) continue;
    if (!best || new Date(e.createdAt).getTime() > new Date(best.createdAt).getTime()) best = e;
  }
  return best;
}

/** Departments whose box shows the read-only technical view (cables, drums, containers, files) of the selected quotation. */
export const DEPT_SHOWS_TECHNICAL_VIEW: Record<DeptBoxDepartment, boolean> = {
  procurement: false,
  costing: true,
  planning: false,
};
