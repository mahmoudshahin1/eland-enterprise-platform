/**
 * Department boxes on the Technical Office path (pure): which steps each box shows, and its words.
 */
import type { FlowAction } from '../../services/quotationFlowApiService';

export type DeptBoxDepartment = 'procurement' | 'costing' | 'planning';
export type CostingScope = 'released' | 'questions' | 'all';

/** The steps a department box may show; anything else the user could do belongs to another screen. */
export const DEPT_BOX_ACTIONS: Record<DeptBoxDepartment, readonly FlowAction[]> = {
  procurement: ['procurement_reply'],
  costing: ['costing_reply', 'costing_complete'],
  planning: [],
};

/** The buttons to draw: only the steps the server lists as available, in the box's own order. */
export function deptActions(department: DeptBoxDepartment, available: readonly FlowAction[]): FlowAction[] {
  return DEPT_BOX_ACTIONS[department].filter((a) => available.includes(a));
}

export function isDeptBoxDepartment(value: unknown): value is DeptBoxDepartment {
  return value === 'procurement' || value === 'costing' || value === 'planning';
}

export const DEPT_BOX_TEXT: Record<DeptBoxDepartment, { title: string; subtitle: string; empty: string; pick: string; readOnly: string; doneHint: string }> = {
  procurement: {
    title: 'Procurement box',
    subtitle: 'Questions from the Technical Office. Answer available or not available, with a comment; it goes back to the engineer.',
    empty: 'No quotation is waiting for Procurement.',
    pick: 'Pick a quotation to see the engineer’s question and its progress.',
    readOnly: 'Nothing for Procurement to do on this quotation now.',
    doneHint: 'It went back to the Technical Office.',
  },
  costing: {
    title: 'Costing box',
    subtitle: 'Quotations the Technical Office released, and questions from Sales.',
    empty: 'Nothing is waiting for Costing.',
    pick: 'Pick a quotation to see its progress and answer it.',
    readOnly: 'Nothing for Costing to do on this quotation now.',
    doneHint: 'Sales is told.',
  },
  planning: {
    title: 'Released quotations',
    subtitle: 'Quotations the Technical Office released, newest first. Read only.',
    empty: 'No quotation has been released yet.',
    pick: 'Pick a quotation to see its progress.',
    readOnly: 'Read only: Planning follows released quotations here.',
    doneHint: '',
  },
};
