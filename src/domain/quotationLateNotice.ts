/**
 * R13 step 6L (LR7, LR10): who is told when a quotation passes its limit in a department, and what they read.
 * Pure, so the rules can be tested. The server resolves roles to people and sends (src/server/quotationLate).
 *
 * - Technical Office: the engineer who holds it and every Technical Office manager. In the box with nobody on it:
 *   the managers only.
 * - Procurement and Costing: the manager of the department; the flow keeps no person as holder there, so, with no
 *   holder, every user of the department too.
 * - Sales: the owning Sales representative and the Sales Manager of the quotation's region (the Administrator where
 *   the region has none, the same rule as Urgent).
 * Planning is not in the flow: it is never told.
 */

import { COUNTER_DEPARTMENT_LABEL, DEPARTMENT_DUE_WORKING_DAYS, type CounterDepartment } from './quotationFlow';
import { notificationPaths } from './notificationTargets';

export const QUOTATION_LATE_EVENT = 'QUOTATION_LATE';

export const LATE_NOTICE_ROLES = {
  technicalOfficeManager: 'TECHNICAL_OFFICE_MANAGER',
  procurementManager: 'PROCUREMENT_MANAGER',
  procurementUser: 'PROCUREMENT_USER',
  costingManager: 'COSTING_MANAGER',
  costingUser: 'COSTING_USER',
  administrator: 'SYSTEM_ADMINISTRATOR',
} as const;

/** The page a late notice opens: the department's own page for the quotation. */
export type LateNoticePage = 'technical_office' | 'procurement' | 'costing' | 'sales';

export interface LateNoticeFacts {
  inquiryNumber: string;
  versionNo: number;
  department: CounterDepartment;
  /** The person who has the quotation in the department now (the Technical Office engineer), or null. */
  holderUserId: string | null;
  holderName: string | null;
  /** Sales: the owning Sales representative(s). */
  salesOwnerUserIds: string[];
  /** Sales: the active Sales Managers of the quotation's region (empty when the region has none or is not set). */
  regionSalesManagerIds: string[];
}

export interface LateNoticePlan {
  users: string[];
  roles: string[];
  page: LateNoticePage;
  title: string;
  message: string;
}

/** The link of a late notice: the quotation on that department's own page, or (no quotation) the department's list. */
export function lateNoticeLink(page: LateNoticePage, inquiryId: string | null): string {
  if (!inquiryId) {
    switch (page) {
      case 'technical_office':
        return '/internal/technical-office';
      case 'procurement':
        return '/internal/procurement';
      case 'costing':
        return '/internal/costing?tab=quotation_box';
      case 'sales':
        return '/internal/quotations';
    }
  }
  switch (page) {
    case 'technical_office':
      return notificationPaths.toQuotation(inquiryId);
    case 'procurement':
      return notificationPaths.departmentBox('procurement', inquiryId);
    case 'costing':
      return notificationPaths.costingQuotation(inquiryId);
    case 'sales':
      return notificationPaths.salesQuotation(inquiryId);
  }
}

const PAGE_OF: Record<CounterDepartment, LateNoticePage> = {
  TECHNICAL_OFFICE: 'technical_office',
  PROCUREMENT: 'procurement',
  COSTING: 'costing',
  SALES: 'sales',
};

const unique = (ids: Array<string | null | undefined>) => [...new Set(ids.filter((id): id is string => Boolean(id)))];

function holderLine(f: LateNoticeFacts): string {
  if (f.department === 'TECHNICAL_OFFICE') return f.holderUserId ? `${f.holderName ?? 'An engineer'} has it` : 'In the box, nobody has it';
  if (f.department === 'SALES') return f.salesOwnerUserIds.length ? 'It is with the Sales owner' : 'Nobody owns it yet';
  return f.holderUserId ? `${f.holderName ?? 'A colleague'} has it` : `In the ${COUNTER_DEPARTMENT_LABEL[f.department]} box, nobody has it`;
}

export function planLateNotice(f: LateNoticeFacts): LateNoticePlan {
  const label = `${f.inquiryNumber} V${f.versionNo}`;
  const base = {
    page: PAGE_OF[f.department],
    title: `${label} is late at ${COUNTER_DEPARTMENT_LABEL[f.department]}`,
    message: `${holderLine(f)}. Over ${DEPARTMENT_DUE_WORKING_DAYS[f.department]} working days (Sunday to Thursday).`,
  };
  switch (f.department) {
    case 'TECHNICAL_OFFICE':
      return { ...base, users: unique([f.holderUserId]), roles: [LATE_NOTICE_ROLES.technicalOfficeManager] };
    case 'PROCUREMENT':
      return { ...base, users: unique([f.holderUserId]), roles: f.holderUserId ? [LATE_NOTICE_ROLES.procurementManager] : [LATE_NOTICE_ROLES.procurementManager, LATE_NOTICE_ROLES.procurementUser] };
    case 'COSTING':
      return { ...base, users: unique([f.holderUserId]), roles: f.holderUserId ? [LATE_NOTICE_ROLES.costingManager] : [LATE_NOTICE_ROLES.costingManager, LATE_NOTICE_ROLES.costingUser] };
    case 'SALES':
      return f.regionSalesManagerIds.length
        ? { ...base, users: unique([...f.salesOwnerUserIds, ...f.regionSalesManagerIds]), roles: [] }
        : { ...base, users: unique(f.salesOwnerUserIds), roles: [LATE_NOTICE_ROLES.administrator] };
  }
}

/** One line of the first scan's summary: a quotation that is already late and who is told about it. */
export interface LateSummaryItem {
  inquiryNumber: string;
  versionNo: number;
  department: CounterDepartment;
  page: LateNoticePage;
}

export interface LateSummaryNotice {
  title: string;
  message: string;
  page: LateNoticePage;
}

const PAGE_LABEL: Record<CounterDepartment, string> = COUNTER_DEPARTMENT_LABEL;

/**
 * LR10: the first scan after deploy finds quotations that are already late. A person is told once, in one notice that
 * lists them ("5 quotations are late at the Technical Office"), never one notice per quotation.
 */
export function summarizeLateItems(items: LateSummaryItem[]): LateSummaryNotice | null {
  if (items.length === 0) return null;
  const byDepartment = new Map<CounterDepartment, LateSummaryItem[]>();
  for (const item of items) byDepartment.set(item.department, [...(byDepartment.get(item.department) ?? []), item]);
  const parts = [...byDepartment.entries()].map(([department, list]) => `${list.length} ${list.length === 1 ? 'quotation is' : 'quotations are'} late at ${PAGE_LABEL[department]}`);
  const title = parts.length === 1 ? parts[0] : `${items.length} quotations are late`;
  const shown = items.slice(0, 8).map((i) => `${i.inquiryNumber} V${i.versionNo}`);
  const more = items.length > shown.length ? ` and ${items.length - shown.length} more` : '';
  const message = `${parts.join('; ')}. Over the limit of working days (Sunday to Thursday): ${shown.join(', ')}${more}.`;
  // The page of the department with the most late quotations (the first on a tie).
  const biggest = [...byDepartment.entries()].sort((a, b) => b[1].length - a[1].length)[0][1][0].page;
  return { title, message, page: biggest };
}
