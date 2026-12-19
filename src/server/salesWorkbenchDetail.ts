/** Drawer read model of one Sales request: lines, costing snapshots, BOM summary and the end-to-end timeline. */

import type { RequestActor } from './auth';
import { projectLineCostingForActor } from './commercialProjection';
import { stampsFromEvents } from '../domain/requestSlaTimeline';
import { buildSalesTimeline } from '../domain/salesSlaTimeline';
import { salesActionsFor, type SalesActor } from '../domain/salesWorkbench';
import type { SalesInquiryRow } from './salesWorkbenchRepository';
import { bomRowsFor, costingSnapshotsFor, engineerAssignedAt, userNames } from './salesWorkbenchRepository';
import { inquiryHeader, isVipInquiry, stateOf } from './salesWorkbenchView';
import { readCancelNote, readCancelRequest } from '../domain/inquiryCancelRequest';
import { isSalesQuotationRecord } from '../domain/salesQuotationNumber';
import { lineCostingRuleApplies } from './lineCostingAccess';
import { drumFlagsFromCosting } from '../domain/costing/drumReadiness';

const BOM_PREVIEW_ROWS = 12;

export type CostingLabel = 'Costing Approved' | 'Auto-Costed VIP';

export async function buildSalesRequestDetail(row: SalesInquiryRow, sales: SalesActor, actor: RequestActor) {
  const tcrByLine = new Map(row.technicalOfficeRequests.filter((t) => t.inquiryLineId).map((t) => [t.inquiryLineId as string, t]));
  const calcIds = row.lines.map((l) => l.costingCalculationId).filter((id): id is string => Boolean(id));
  const materials = [...new Set(row.lines.map((l) => l.materialNumber).filter((m): m is string => Boolean(m)))];
  const [snapshots, bomRows, names] = await Promise.all([
    costingSnapshotsFor(calcIds),
    bomRowsFor(materials),
    userNames([row.salesAssigneeUserId ?? '']),
  ]);

  // The line cost breakdown (materials, layers, cost sheet) is not for a Sales representative on a quotation Sales
  // made (the Costing workbench rule, src/domain/lineCostingAccess.ts): the line keeps its costing label and the two
  // drum facts offer readiness needs (standard drum assumed, drum codes with no price), with no cost figure.
  const breakdownWithheld = lineCostingRuleApplies(actor) && isSalesQuotationRecord(row.commercialMetadata);
  const lines = row.lines.map((line) => {
    const tcr = tcrByLine.get(line.id) ?? null;
    const snapshot = line.costingCalculationId ? snapshots.get(line.costingCalculationId) ?? null : null;
    const label: CostingLabel | null = snapshot ? (tcr?.autoCostedAt ? 'Auto-Costed VIP' : 'Costing Approved') : null;
    const bom = bomRows.filter((b) => b.cableMaterialNumber === line.materialNumber);
    return {
      id: line.id,
      lineNumber: line.lineNumber,
      materialNumber: line.materialNumber,
      description: line.cableDescription,
      quantity: Number(line.requestedQuantity),
      uom: line.quantityUom,
      lengthMeters: Number(line.requestedLengthMeters),
      tcr: tcr ? { id: tcr.id, requestNumber: tcr.requestNumber, state: tcr.customCableState } : null,
      costing: snapshot
        ? breakdownWithheld
          ? { label, preview: null, breakdownWithheld: true, ...drumFlagsFromCosting(snapshot) }
          : { label, preview: projectLineCostingForActor(snapshot, actor) }
        : null,
      bom: {
        total: bom.length,
        rows: bom.slice(0, BOM_PREVIEW_ROWS).map((b) => ({
          rawMaterialCode: b.rawMaterialCode,
          rawMaterialName: b.rawMaterial?.description ?? null,
          quantity: Number(b.consumption),
          unit: b.uom,
          processStage: b.processStage,
        })),
      },
    };
  });

  // Technical Office milestones come from the first custom cable request; the approval is the latest one.
  const tcrs = row.technicalOfficeRequests;
  const first = tcrs[0] ?? null;
  const events = first ? await engineerAssignedAt(first.id) : [];
  const stamps = stampsFromEvents(events, { openedAt: first?.createdAt ?? row.inquiryDate });
  const approvedTcr = tcrs.filter((t) => t.approvedAt).sort((a, b) => b.approvedAt!.getTime() - a.approvedAt!.getTime())[0] ?? null;
  const timeline = buildSalesTimeline({
    openedAt: row.inquiryDate,
    engineerName: first?.assignedTo?.fullName ?? null,
    engineerAssignedAt: stamps.assignedAt,
    technicalApprovedAt: approvedTcr?.approvedAt ?? null,
    technicalApprovedBy: approvedTcr?.approvedByUserName ?? null,
    autoCostedAt: tcrs.find((t) => t.autoCostedAt)?.autoCostedAt ?? null,
    salesReceivedAt: row.salesReceivedAt,
    salesAssignedAt: row.salesAssignedAt,
    salesAssigneeName: row.salesAssigneeUserId ? names.get(row.salesAssigneeUserId) ?? null : null,
    quotedAt: row.quotedAt,
    salesClosedAt: row.salesClosedAt,
    salesOutcome: row.salesOutcome,
  });

  return {
    inquiry: inquiryHeader(row),
    vip: isVipInquiry(row),
    assigneeUserId: row.salesAssigneeUserId,
    assigneeName: row.salesAssigneeUserId ? names.get(row.salesAssigneeUserId) ?? null : null,
    state: stateOf(row),
    lines,
    tcrs: tcrs.map((t) => ({ id: t.id, requestNumber: t.requestNumber, state: t.customCableState })),
    timeline,
    actions: salesActionsFor(stateOf(row), row.salesAssigneeUserId, sales, tcrs.length > 0),
    customerCancel: customerCancelOf(row, sales),
  };
}

/**
 * The customer's cancellation as Sales sees it: a request waiting for an answer (after the sales order), the
 * answer given, or a direct cancel. `canDecide`: same rule as the server routes (holder or manager when held).
 */
function customerCancelOf(row: SalesInquiryRow, sales: SalesActor) {
  const meta = row.commercialMetadata && typeof row.commercialMetadata === 'object' && !Array.isArray(row.commercialMetadata)
    ? (row.commercialMetadata as Record<string, unknown>)
    : {};
  const request = readCancelRequest(meta);
  const cancelled = row.status === 'CANCELLED' && meta.cancelReason !== 'SUPERSEDED';
  const canDecide =
    request?.status === 'PENDING' && !cancelled && (sales.isManager || !row.salesAssigneeUserId || row.salesAssigneeUserId === sales.userId);
  return {
    /** The inquiry itself was cancelled (not replaced by a new version). */
    inquiryCancelled: cancelled,
    note: readCancelNote(meta),
    request,
    canDecide,
  };
}
