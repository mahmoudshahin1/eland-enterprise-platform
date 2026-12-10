/** Sales workbench orchestration: actor rights, visibility, guarded actions, audit and notifications. */

import type { RequestActor } from './auth';
import { appendServerAudit } from './serverAudit';
import { assertCanManageQuotations } from './rbac';
import { actorRoleCodes } from './orgStructureRepository';
import { notifyWorkflowTransition } from './workflowNotificationService';
import { createV2QuotationDraft, issueV2Quotation } from './v2QuotationRepository';
import {
  assignIfUnassigned,
  closeIfHeldBy,
  listAssignableSalesUsers,
  listSalesInquiryRows,
  loadSalesInquiryRow,
  ownedCustomerIdsOf,
  releaseIfHeldBy,
  returnUpstream,
  userNames,
  type SalesInquiryRow,
  type TcrReturnMove,
} from './salesWorkbenchRepository';
import { stateOf, toSalesRequestRow } from './salesWorkbenchView';
import { buildSalesRequestDetail } from './salesWorkbenchDetail';
import { checkSalesAction, SALES_ASSIGN_CONFLICT_MESSAGE, type SalesAction, type SalesActor } from '../domain/salesWorkbench';
import { countBySalesPill } from '../domain/salesStatusGroups';
import { customCableActorFrom, tcrStatusForCustomCableState, transitionCustomCable, type CustomCableState } from '../domain/customCableWorkflow';
import type { WorkflowNotificationContext, WorkflowNotificationEvent } from '../domain/workflowNotificationPlan';

type Coded = Error & { code: string; details?: unknown };
const fail = (code: string, message: string): never => {
  throw Object.assign(new Error(message), { code }) as Coded;
};

const MANAGER_ROLES = ['SALES_MANAGER', 'SYSTEM_ADMINISTRATOR'];
const SALES_STATES: readonly string[] = ['SALES_READY', 'CUSTOMER_NOTIFIED'];

/** Sales users and administrators only; engineers, costing users and customers are refused. */
export function resolveSalesActor(actor: RequestActor): SalesActor {
  if (actor.userType === 'customer') fail('UNAUTHORIZED', 'Customer users cannot use the Sales workbench.');
  assertCanManageQuotations(actor);
  const roles = actorRoleCodes(actor);
  const isManager = roles.some((r) => MANAGER_ROLES.includes(r));
  if (!isManager && !customCableActorFrom(actor).canWorkSales) fail('UNAUTHORIZED', 'Your role is not authorized to use the Sales workbench.');
  if (!actor.id) fail('UNAUTHORIZED', 'Sign in is required.');
  return { userId: actor.id as string, isManager };
}

export async function listSalesWorkbench(actor: RequestActor) {
  const sales = resolveSalesActor(actor);
  const rows = await listSalesInquiryRows({
    all: sales.isManager,
    userId: sales.userId,
    ownedCustomerIds: sales.isManager ? [] : await ownedCustomerIdsOf(sales.userId),
  });
  const names = await userNames(rows.map((r) => r.salesAssigneeUserId ?? ''));
  const requests = rows.map((r) => toSalesRequestRow(r, names, sales));
  return { requests, statusCounts: countBySalesPill(requests.map((r) => r.state)), canAssign: sales.isManager };
}

export async function listSalesUsers(actor: RequestActor) {
  resolveSalesActor(actor);
  return listAssignableSalesUsers();
}

async function loadVisible(idOrNumber: string, sales: SalesActor): Promise<SalesInquiryRow> {
  const row = await loadSalesInquiryRow(idOrNumber);
  if (!row) return fail('NOT_FOUND', `Request ${idOrNumber} not found.`);
  if (!sales.isManager && row.salesAssigneeUserId && row.salesAssigneeUserId !== sales.userId) {
    const owned = row.customerMasterId ? (await ownedCustomerIdsOf(sales.userId)).includes(row.customerMasterId) : false;
    if (!owned) fail('NOT_FOUND', `Request ${idOrNumber} not found.`);
  }
  return row;
}

export async function getSalesRequestDetail(idOrNumber: string, actor: RequestActor) {
  const sales = resolveSalesActor(actor);
  return buildSalesRequestDetail(await loadVisible(idOrNumber, sales), sales, actor);
}

const AUDIT_ACTION: Record<SalesAction, string> = {
  assign: 'SALES_ASSIGN',
  take: 'SALES_TAKE',
  release: 'SALES_RELEASE',
  mark_won: 'SALES_MARK_WON',
  mark_lost: 'SALES_MARK_LOST',
  return_to_costing: 'SALES_RETURN_TO_COSTING',
  return_to_technical_office: 'SALES_RETURN_TO_TO',
};

function tcrReturnMoves(row: SalesInquiryRow, action: 'sales_return_to_costing' | 'sales_return_to_to', reason: string, sales: SalesActor): TcrReturnMove[] {
  const moves: TcrReturnMove[] = [];
  for (const t of row.technicalOfficeRequests) {
    if (!t.customCableState || !SALES_STATES.includes(t.customCableState)) continue;
    const actorCaps = { ...customCableActorFrom({ id: sales.userId, roles: ['SALES_MANAGER'] }) };
    const result = transitionCustomCable({ state: t.customCableState as CustomCableState, holderUserId: t.assignedToUserId, processCode: t.processCode }, action, actorCaps, { reason });
    if (result.ok === false) return fail('INVALID_STATE', result.message);
    const to = tcrStatusForCustomCableState(result.next.state);
    moves.push({
      id: t.id,
      fromState: t.customCableState,
      fromCanonical: t.canonicalStatus,
      fromDisplay: t.displayStatus,
      holderUserId: t.assignedToUserId,
      toState: result.next.state,
      toCanonical: to.canonical,
      toDisplay: to.display,
    });
  }
  return moves;
}

async function notify(event: WorkflowNotificationEvent, context: WorkflowNotificationContext): Promise<void> {
  await notifyWorkflowTransition(event, context);
}

export async function performSalesAction(
  idOrNumber: string,
  action: SalesAction,
  input: { reason?: string; assigneeUserId?: string },
  actor: RequestActor
) {
  const sales = resolveSalesActor(actor);
  const row = await loadVisible(idOrNumber, sales);
  const holder = row.salesAssigneeUserId;
  const hasTcr = row.technicalOfficeRequests.length > 0;
  const check = checkSalesAction(action, stateOf(row), holder, sales, hasTcr, input);
  if (check.ok === false) return fail(check.code, check.message);

  const reason = (input.reason || '').trim() || null;
  const actorName = actor.name || actor.email || null;
  const assigneeId = action === 'take' ? sales.userId : (input.assigneeUserId || '').trim();

  if (action === 'assign') {
    const eligible = await listAssignableSalesUsers();
    if (!eligible.some((u) => u.userId === assigneeId)) fail('VALIDATION_FAILED', 'Choose an active Sales user.');
  }

  if (action === 'assign' || action === 'take') {
    if (!(await assignIfUnassigned(row.id, assigneeId))) fail('CONFLICT', SALES_ASSIGN_CONFLICT_MESSAGE);
  } else if (action === 'release') {
    if (!(await releaseIfHeldBy(row.id, holder as string))) fail('CONFLICT', 'This request was changed by someone else. Refresh and try again.');
  } else if (action === 'mark_won' || action === 'mark_lost') {
    const outcome = action === 'mark_won' ? 'WON' : 'LOST';
    if (!(await closeIfHeldBy(row.id, holder as string, outcome, reason))) fail('CONFLICT', 'This request was changed by someone else. Refresh and try again.');
  } else {
    const tcrAction = action === 'return_to_costing' ? 'sales_return_to_costing' : 'sales_return_to_to';
    await returnUpstream({
      inquiryId: row.id,
      holderUserId: holder,
      reason: reason as string,
      action: tcrAction,
      moves: hasTcr ? tcrReturnMoves(row, tcrAction, reason as string, sales) : [],
      actor: { id: actor.id, name: actorName },
    });
  }

  await appendServerAudit({
    actorId: actor.id,
    actorName,
    entity: 'CommercialInquiry',
    entityId: row.inquiryNumber,
    action: AUDIT_ACTION[action],
    oldValue: { assigneeUserId: holder, state: stateOf(row) },
    newValue: { assigneeUserId: action === 'assign' || action === 'take' ? assigneeId : null, reason },
    message: `Sales workbench ${action.replace(/_/g, ' ')}: ${row.inquiryNumber}`,
  }).catch((err) => console.warn('[sales-workbench] audit failed', row.inquiryNumber, err));

  const base: WorkflowNotificationContext = {
    inquiryId: row.id,
    inquiryNumber: row.inquiryNumber,
    customerName: row.customerName,
    customerMasterId: row.customerMasterId,
    reason,
  };
  const tcr = row.technicalOfficeRequests.find((t) => t.customCableState && SALES_STATES.includes(t.customCableState)) ?? row.technicalOfficeRequests[0];
  const salesContext = { ...base, requestId: row.id };
  if (action === 'assign' && assigneeId !== sales.userId) await notify('SALES_ASSIGNED', { ...salesContext, recipientUserIds: [assigneeId] });
  if (action === 'release') await notify('SALES_RELEASED', salesContext);
  if (action === 'mark_won') await notify('SALES_WON', salesContext);
  if (action === 'mark_lost') await notify('SALES_LOST', salesContext);
  if (action === 'return_to_costing') await notify('SALES_RETURNED_TO_COSTING', { ...base, requestId: tcr?.id ?? null, requestNumber: tcr?.requestNumber ?? null });
  if (action === 'return_to_technical_office') {
    await notify('SALES_RETURNED_TO_TO', { ...base, requestId: tcr?.id ?? null, requestNumber: tcr?.requestNumber ?? null });
  }

  return getSalesRequestDetail(row.id, actor);
}

/** Generate / send the quotation through the existing quotation service (its own rights and gates apply). */
export async function runQuotationStep(idOrNumber: string, step: 'generate' | 'send', actor: RequestActor) {
  const sales = resolveSalesActor(actor);
  const row = await loadVisible(idOrNumber, sales);
  if (!row.salesAssigneeUserId) fail('CONFLICT', 'Take the request before working on its quotation.');
  if (!sales.isManager && row.salesAssigneeUserId !== sales.userId) fail('UNAUTHORIZED', 'Only the assigned Sales user or a Sales manager can do this.');
  if (step === 'generate') await createV2QuotationDraft(row.id, actor);
  else await issueV2Quotation(row.id, actor);
  return getSalesRequestDetail(row.id, actor);
}
