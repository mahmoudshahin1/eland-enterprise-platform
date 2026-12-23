/**
 * R13-4 rule 6: the conditions behind the counters that the lists apply (no list code here, so the list service
 * can import it). See quotationFlowCounters.ts for what each counter means.
 */

import type { Prisma } from '@prisma/client';
import { getPrisma } from './db';

export type FlowCounterKey = 'new' | 'updates' | 'clarifications' | 'returnRequests';
export type FlowCounterAudience = 'SALES' | 'TECHNICAL_OFFICE';

export function isCounterKey(value: unknown): value is FlowCounterKey {
  return value === 'new' || value === 'updates' || value === 'clarifications' || value === 'returnRequests';
}

/** The versions behind a counter that needs the chat tables (the rest is a plain condition on the list itself). */
export async function counterInquiryIds(key: FlowCounterKey, audience: FlowCounterAudience): Promise<string[]> {
  const prisma = getPrisma();
  if (!prisma) return [];
  if (key === 'returnRequests') {
    const rows = await prisma.quotationReturnRequest.findMany({ where: { status: 'OPEN', toDepartment: audience }, select: { inquiryId: true } });
    return [...new Set(rows.map((r) => r.inquiryId))];
  }
  if (key === 'clarifications') {
    if (audience === 'TECHNICAL_OFFICE') {
      const rows = await prisma.technicalClarificationThread.findMany({
        where: { visibility: 'INTERNAL', topic: 'TO_QUESTION_FOR_CUSTOMER', status: 'OPEN', inquiryId: { not: null } },
        select: { inquiryId: true },
      });
      return [...new Set(rows.map((r) => r.inquiryId as string))];
    }
    const rows = await prisma.technicalClarificationThread.findMany({
      where: { visibility: 'CUSTOMER', status: 'OPEN', technicalOfficeRequestId: null, inquiryId: { not: null } },
      select: { inquiryId: true, messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { authorRole: true } } },
    });
    return [...new Set(rows.filter((r) => r.messages[0]?.authorRole === 'CUSTOMER').map((r) => r.inquiryId as string))];
  }
  return [];
}

/** The Technical Office list condition of a counter (the ids come from counterInquiryIds). */
export function technicalOfficeCounterWhere(key: FlowCounterKey, ids: string[] | null): Prisma.QuotationFlowWhereInput | null {
  switch (key) {
    case 'new':
      return { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', inquiry: { versionNo: 1 } };
    case 'updates':
      return { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', inquiry: { versionNo: { gt: 1 } } };
    case 'clarifications':
    case 'returnRequests':
      return { inquiryId: { in: ids ?? [] } };
  }
}

