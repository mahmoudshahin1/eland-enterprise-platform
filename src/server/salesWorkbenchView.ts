/** Read models of the Sales workbench (internal projection only; customers never reach these endpoints). */

import { quotationExtrasTotal } from '../domain/salesTerms';
import { getInquiryProcessCode } from '../domain/inquiryProcessCommands';
import { deriveSalesState, salesActionsFor, salesActionsOnPath, type SalesActionFlags, type SalesActor, type SalesWorkbenchState } from '../domain/salesWorkbench';
import { isCustomerRequestOnPath } from '../domain/customerRequest';
import { isSentOnTechnicalOfficePath } from '../domain/quotationFlow';
import type { SalesInquiryRow } from './salesWorkbenchRepository';
import { isCancelRequestPending } from '../domain/inquiryCancelRequest';

export interface SalesRequestRow {
  id: string;
  inquiryNumber: string;
  customerName: string;
  vip: boolean;
  tcrNumbers: string[];
  /** Cable codes and descriptions of the lines, for search and the cable column. */
  cableSummary: string;
  cableCodes: string[];
  lineCount: number;
  value: number | null;
  currency: string | null;
  assigneeUserId: string | null;
  assigneeName: string | null;
  state: SalesWorkbenchState;
  /** The customer's reason when the state is "Cancelled by the customer". */
  customerCancelReason: string | null;
  /** The customer asked to cancel after the sales order was created and Sales has not answered yet. */
  cancelRequestPending: boolean;
  hasTechnicalOfficeLines: boolean;
  /** When the inquiry reached Sales (falls back to the last update for older data). */
  receivedAt: string;
  updatedAt: string;
  actions: SalesActionFlags;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function latestQuotation(row: SalesInquiryRow) {
  return row.quotations[0] ?? null;
}

export function isVipInquiry(row: SalesInquiryRow): boolean {
  return (
    row.technicalOfficeRequests.some((t) => t.processCode === 'VIP_FAST_TRACK') ||
    getInquiryProcessCode({ commercialMetadata: row.commercialMetadata }) === 'VIP_FAST_TRACK'
  );
}

export function stateOf(row: SalesInquiryRow): SalesWorkbenchState {
  return deriveSalesState({
    salesOutcome: row.salesOutcome,
    assigneeUserId: row.salesAssigneeUserId,
    quotationStatus: latestQuotation(row)?.status ?? null,
  });
}

/** What this Sales user may do on the request here (the server checks the same before each action). */
export function actionsOf(row: SalesInquiryRow, actor: SalesActor): SalesActionFlags {
  const actions = salesActionsFor(stateOf(row), row.salesAssigneeUserId, actor, row.technicalOfficeRequests.length > 0);
  return isCustomerRequestOnPath(row) ? salesActionsOnPath(actions, isSentOnTechnicalOfficePath(row)) : actions;
}

export function toSalesRequestRow(row: SalesInquiryRow, names: Map<string, string>, actor: SalesActor): SalesRequestRow {
  const quotation = latestQuotation(row);
  const state = stateOf(row);
  const hasTcr = row.technicalOfficeRequests.length > 0;
  const first = row.lines[0];
  return {
    id: row.id,
    inquiryNumber: row.inquiryNumber,
    customerName: row.customerName,
    vip: isVipInquiry(row),
    tcrNumbers: row.technicalOfficeRequests.map((t) => t.requestNumber),
    cableSummary: first ? `${first.cableDescription}${row.lines.length > 1 ? ` (+${row.lines.length - 1} more)` : ''}` : '',
    cableCodes: row.lines.map((l) => l.materialNumber).filter((m): m is string => Boolean(m)),
    lineCount: row.lines.length,
    value: quotation?.sellingPrice != null ? Number(quotation.sellingPrice) + (quotationExtrasTotal(Number(quotation.sellingPrice), row.commercialMetadata, quotation.currency) ?? 0) : null,
    currency: quotation?.currency ?? row.currency ?? null,
    assigneeUserId: row.salesAssigneeUserId,
    assigneeName: row.salesAssigneeUserId ? names.get(row.salesAssigneeUserId) ?? null : null,
    state,
    customerCancelReason: state === 'CANCELLED_BY_CUSTOMER' ? row.salesOutcomeReason ?? null : null,
    cancelRequestPending: row.status !== 'CANCELLED' && isCancelRequestPending(row.commercialMetadata),
    hasTechnicalOfficeLines: hasTcr,
    receivedAt: (row.salesReceivedAt ?? row.updatedAt).toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    actions: actionsOf(row, actor),
  };
}

export function inquiryHeader(row: SalesInquiryRow) {
  return {
    id: row.id,
    inquiryNumber: row.inquiryNumber,
    status: row.status,
    customerName: row.customerName,
    contactPerson: row.contactPerson,
    currency: row.currency,
    incoterms: row.incoterms,
    paymentTerms: row.paymentTerms,
    deliveryTerms: row.deliveryTerms,
    projectName: row.projectName,
    requestedDeliveryDate: iso(row.requestedDeliveryDate),
    notes: row.notes,
    outcome: row.salesOutcome,
    outcomeReason: row.salesOutcomeReason,
    quotation: latestQuotation(row)
      ? {
          id: latestQuotation(row)!.id,
          quotationNumber: latestQuotation(row)!.quotationNumber,
          versionNo: latestQuotation(row)!.versionNo,
          status: latestQuotation(row)!.status,
          issuedAt: iso(latestQuotation(row)!.issuedAt),
        }
      : null,
  };
}
