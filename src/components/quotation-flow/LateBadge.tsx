import React from 'react';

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

export const LateBadge: React.FC<LateFields> = ({ late, lateDepartment }) => {
  if (!late) return null;
  const where = lateDepartment ? DEPARTMENT_NAME[lateDepartment] ?? null : null;
  return (
    <span
      data-testid="late-badge"
      className="ml-1.5 inline-flex items-center border border-red-300 bg-red-50 px-1.5 py-px text-[11px] font-bold uppercase text-red-700"
      title={where ? `Late at ${where}: over 3 working days (Sunday to Thursday)` : 'Late: over 3 working days (Sunday to Thursday)'}
    >
      Late
    </span>
  );
};

/** The quiet tint of a late row. */
export const lateRowClass = (row: LateFields): string => (row.late ? 'bg-red-50/50' : '');
