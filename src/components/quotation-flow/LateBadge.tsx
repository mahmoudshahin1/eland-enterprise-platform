import React from 'react';
import { DEPARTMENT_DUE_WORKING_DAYS, type CounterDepartment } from '../../domain/quotationFlow';

/**
 * R13 step 6L (LR6): the one Late mark every screen shows. The word "Late" sits beside the status (colour is never the
 * only signal) and the row gets one quiet tint. It shows only what the server says (`late` on the row); no screen works
 * the rule out itself. It stays while the quotation is late in the department that has it.
 */
const DEPARTMENT_NAME: Record<string, string> = {
  TECHNICAL_OFFICE: 'the Technical Office',
  PROCUREMENT: 'Procurement',
  COSTING: 'Costing',
  SALES: 'Sales',
};

export interface LateFields {
  late?: boolean;
  lateDepartment?: string | null;
}

/** The title of the mark: the department that has it and its limit, read from the domain (never typed here). */
export function lateTitle(lateDepartment?: string | null): string {
  const where = lateDepartment ? DEPARTMENT_NAME[lateDepartment] ?? null : null;
  const days = lateDepartment && lateDepartment in DEPARTMENT_DUE_WORKING_DAYS ? DEPARTMENT_DUE_WORKING_DAYS[lateDepartment as CounterDepartment] : DEPARTMENT_DUE_WORKING_DAYS.TECHNICAL_OFFICE;
  return `${where ? `Late at ${where}: ` : 'Late: '}over ${days} working days (Sunday to Thursday)`;
}

/** `bare`: only the word, for a screen that wraps it in its own pill (the pilot header). */
export const LateBadge: React.FC<LateFields & { bare?: boolean }> = ({ late, lateDepartment, bare }) => {
  if (!late) return null;
  return bare ? (
    <span data-testid="late-badge" title={lateTitle(lateDepartment)}>
      Late
    </span>
  ) : (
    <span
      data-testid="late-badge"
      className="ml-1.5 inline-flex items-center border border-red-300 bg-red-50 px-1.5 py-px text-[11px] font-bold uppercase text-red-700"
      title={lateTitle(lateDepartment)}
    >
      Late
    </span>
  );
};

/** The quiet tint of a late row. */
export const lateRowClass = (row: LateFields): string => (row.late ? 'bg-red-50/50' : '');
