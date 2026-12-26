/** The cables built on quotations and not in the Cable Master yet, for the queue of the people who add them. The quotations go on meanwhile. */
import type { PrismaClient } from '@prisma/client';
import { QUOTATION_CABLE_BATCH_PREFIX, parseQuotationCableBatch, pendingCableOnLine } from '../../domain/cableLibrary/lineNewCable';

export interface QuotationCableWaiting {
  materialNumber: string;
  description: string;
  inquiryId: string;
  inquiryNumber: string;
  customerName: string;
  lineNumber: number;
  builtBy: string | null;
  builtAt: string | null;
}

export async function cablesWaitingOnQuotations(prisma: PrismaClient): Promise<QuotationCableWaiting[]> {
  const cables = await prisma.cableMaster.findMany({
    where: { approvalStatus: 'PENDING_TO_APPROVAL', sourceBatch: { startsWith: QUOTATION_CABLE_BATCH_PREFIX } },
    select: { materialNumber: true, description: true, sourceBatch: true },
    orderBy: { createdAt: 'asc' },
  });
  const builtOn = new Map(cables.flatMap((c) => (parseQuotationCableBatch(c.sourceBatch) ? [[parseQuotationCableBatch(c.sourceBatch)!.lineId, c] as const] : [])));
  const lines = builtOn.size
    ? await prisma.commercialInquiryLine.findMany({
        where: { id: { in: [...builtOn.keys()] } },
        select: { id: true, lineNumber: true, materialNumber: true, configurationPayload: true, inquiry: { select: { id: true, inquiryNumber: true, customerName: true } } },
      })
    : [];
  return lines.flatMap((l): QuotationCableWaiting[] => {
    const cable = builtOn.get(l.id)!;
    const record = pendingCableOnLine(l);
    if (record?.materialNumber !== cable.materialNumber) return [];
    return [{ materialNumber: cable.materialNumber, description: cable.description, inquiryId: l.inquiry.id, inquiryNumber: l.inquiry.inquiryNumber, customerName: l.inquiry.customerName, lineNumber: l.lineNumber, builtBy: record.builtBy, builtAt: record.builtAt }];
  });
}
