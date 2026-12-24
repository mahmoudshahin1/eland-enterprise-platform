/**
 * R13-5: who sees an inquiry-level file (a file on the quotation itself, not on one cable).
 *
 * The Technical Office and Costing upload a file with a visibility:
 *   INTERNAL           the technical path only (Technical Office, Costing, Procurement, Planning, administrators).
 *                      Never a Sales user and never a customer.
 *   SALES_AND_CUSTOMER Sales sees it at once; the customer sees it only after Sales issued the quotation.
 * A file Sales or the customer attached keeps today's behaviour (Sales and the customer see it).
 * Any value other than SALES_AND_CUSTOMER is treated as INTERNAL, so a bad value hides a file instead of showing it.
 *
 * Pure: the server passes the viewer and whether Sales issued the quotation.
 */

import { flowActorRoles } from './quotationFlow';

export const INQUIRY_FILE_VISIBILITIES = ['INTERNAL', 'SALES_AND_CUSTOMER'] as const;
export type InquiryFileVisibilityValue = (typeof INQUIRY_FILE_VISIBILITIES)[number];
export const DEFAULT_INQUIRY_FILE_VISIBILITY: InquiryFileVisibilityValue = 'SALES_AND_CUSTOMER';

export type InquiryFileDepartment = 'TECHNICAL_OFFICE' | 'COSTING' | 'SALES' | 'ADMIN';
export type InquiryFileViewer = 'CUSTOMER' | 'SALES' | 'STAFF';

export function isInquiryFileVisibilityValue(value: unknown): value is InquiryFileVisibilityValue {
  return typeof value === 'string' && (INQUIRY_FILE_VISIBILITIES as readonly string[]).includes(value);
}

/** The department an uploader speaks for; null for a customer. */
export function inquiryFileDepartmentOf(actor: { userType?: string; roles?: readonly string[]; role?: string | null }): InquiryFileDepartment | null {
  if (actor.userType === 'customer') return null;
  const roles = flowActorRoles(actor);
  if (roles.admin) return 'ADMIN';
  if (roles.technicalOffice) return 'TECHNICAL_OFFICE';
  if (roles.costing) return 'COSTING';
  if (roles.sales) return 'SALES';
  return null;
}

/** Technical Office, Costing and administrators decide who sees what they upload; nobody else does. */
export function mayChooseFileVisibility(department: InquiryFileDepartment | null): boolean {
  return department === 'TECHNICAL_OFFICE' || department === 'COSTING' || department === 'ADMIN';
}

export function inquiryFileViewerOf(actor: { userType?: string; roles?: readonly string[]; role?: string | null }): InquiryFileViewer {
  if (actor.userType === 'customer') return 'CUSTOMER';
  const roles = flowActorRoles(actor);
  if (roles.admin || roles.technicalOffice || roles.costing || roles.procurement || roles.planning) return 'STAFF';
  return 'SALES';
}

/** Files the Technical Office or Costing put on the quotation: the customer waits for Sales to issue it. */
function staffUploaded(department: string | null | undefined): boolean {
  return department === 'TECHNICAL_OFFICE' || department === 'COSTING' || department === 'ADMIN';
}

export function inquiryFileVisibleTo(
  file: { visibility: string | null | undefined; uploadedByDepartment: string | null | undefined },
  viewer: InquiryFileViewer,
  context: { salesIssued: boolean }
): boolean {
  if (viewer === 'STAFF') return true;
  if (file.visibility !== 'SALES_AND_CUSTOMER') return false;
  if (viewer === 'SALES') return true;
  return !staffUploaded(file.uploadedByDepartment) || context.salesIssued;
}

/** Only the department that uploaded a Technical Office / Costing file takes it down (an administrator always can). */
export function mayRemoveInquiryFile(file: { uploadedByDepartment: string | null | undefined }, department: InquiryFileDepartment | null): boolean {
  if (department === 'ADMIN') return true;
  if (!staffUploaded(file.uploadedByDepartment)) return true; // Sales and customer files keep today's rule
  return department !== null && department === file.uploadedByDepartment;
}
