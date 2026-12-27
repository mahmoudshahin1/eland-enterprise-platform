/**
 * R13-4: who hears about a directed comment or a return request, and how (bell, plus the e-mail the channel
 * switches allow). The author is never told of their own message. A failure here never undoes the message.
 */

import { getPrisma } from './db';
import { deliverQuotationNotice } from './quotationNoticeDelivery';
import { quotationLabel } from '../domain/quotationLabel';
import { disabledChannelsFor } from './notificationEventChannels';
import { COSTING_ROLES, PLANNING_ROLES, PROCUREMENT_ROLES, TECHNICAL_OFFICE_ROLES, recipientsFor } from './quotationFlowNotifications';
import { notificationPaths } from '../domain/notificationTargets';
import { DEPARTMENT_LABEL } from '../domain/quotationComments';
import type { FlowDepartment } from '../domain/quotationFlow';

export type ChatEventCode =
  | 'QUOTATION_COMMENT_DIRECTED'
  | 'QUOTATION_RETURN_REQUESTED'
  | 'QUOTATION_RETURN_ACCEPTED'
  | 'QUOTATION_RETURN_DECLINED';

export interface ChatAudience {
  department: FlowDepartment;
  /** Sales owner and the engineer holding the quotation, when known. */
  salesUserId: string | null;
  holderUserId: string | null;
  /** Tell exactly these people (the department only picks the link). */
  onlyUsers?: string[];
  /** Roles told besides the named people (with onlyUsers). */
  extraRoles?: string[];
}

/** The people (ids) and roles of a department for one quotation. Sales is the quotation's Sales owner. */
export function audienceOf({ department, salesUserId, holderUserId, onlyUsers, extraRoles }: ChatAudience): { users: string[]; roles: string[] } {
  if (onlyUsers) return { users: onlyUsers, roles: extraRoles ?? [] };
  switch (department) {
    case 'SALES':
      return { users: salesUserId ? [salesUserId] : [], roles: [] };
    case 'TECHNICAL_OFFICE':
      return holderUserId ? { users: [holderUserId], roles: ['TECHNICAL_OFFICE_MANAGER'] } : { users: [], roles: TECHNICAL_OFFICE_ROLES };
    case 'COSTING':
      return { users: [], roles: COSTING_ROLES };
    case 'PROCUREMENT':
      return { users: [], roles: PROCUREMENT_ROLES };
    case 'PLANNING':
      return { users: [], roles: PLANNING_ROLES };
  }
}

function linkFor(department: FlowDepartment, inquiryId: string): string {
  switch (department) {
    case 'SALES':
      return notificationPaths.salesQuotation(inquiryId);
    case 'TECHNICAL_OFFICE':
      return notificationPaths.toQuotation(inquiryId);
    case 'COSTING':
      return notificationPaths.costingQuotation(inquiryId);
    case 'PROCUREMENT':
      return notificationPaths.departmentBox('procurement', inquiryId);
    case 'PLANNING':
      return notificationPaths.departmentBox('planning', inquiryId);
  }
}

export interface ChatNotice {
  eventCode: ChatEventCode;
  inquiryId: string;
  inquiryNumber: string;
  versionNo: number;
  actorUserId: string;
  actorName: string;
  title: string;
  message: string;
  /** Who is told, and where each department's link opens. */
  audiences: ChatAudience[];
}

export async function notifyChat(notice: ChatNotice): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  try {
    const off = await disabledChannelsFor(notice.eventCode).catch(() => new Set<'EMAIL' | 'WHATSAPP' | 'BELL'>());
    // A return request needs somebody to answer, so it is mailed too. A comment stays in the app.
    const mailed = notice.eventCode !== 'QUOTATION_COMMENT_DIRECTED';
    const customer = mailed ? (await prisma.commercialInquiry.findUnique({ where: { id: notice.inquiryId }, select: { customerName: true } }))?.customerName : null;
    const told = new Set<string>();
    for (const a of notice.audiences) {
      const { users, roles } = audienceOf(a);
      const fresh = (await recipientsFor(users.filter(Boolean), roles, notice.actorUserId)).filter((u) => !told.has(u.id));
      for (const u of fresh) told.add(u.id);
      const link = linkFor(a.department, notice.inquiryId);
      await deliverQuotationNotice(
        fresh,
        { title: notice.title, message: customer ? `${notice.message}\nCustomer: ${customer}.` : notice.message, link, eventCode: notice.eventCode, entityId: notice.inquiryId },
        off,
        { email: mailed, emailFailure: '[quotation-chat] mail not queued (message kept)' }
      );
    }
  } catch (err) {
    console.warn('[quotation-chat] notification failed:', err instanceof Error ? err.message : err);
  }
}

export function directedTitle(inquiryNumber: string, versionNo: number, from: string, to: FlowDepartment): string {
  return `${from} wrote to ${DEPARTMENT_LABEL[to]}: ${quotationLabel(inquiryNumber, versionNo)}`;
}
