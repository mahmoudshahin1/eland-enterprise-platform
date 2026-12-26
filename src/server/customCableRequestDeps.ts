import { Prisma } from '@prisma/client';
import { displayInquiryNumber } from '../domain/inquiryPortalLifecycle';
import { getPrisma } from './db';
import { assertCanAccessInquiryOwnership } from './rbac';
import { assertMayChangeLines } from './inquiryVersionGuard';
import { appendServerAudit } from './serverAudit';
import { notifyWorkflowTransition } from './workflowNotificationService';
import { allocateTechnicalOfficeRequestNumber } from './technicalOfficeRequestNumbering';
import { findConfiguratorCatalogMatches } from './configuratorCatalogRepository';
import { OPEN_REQUEST_STATES, type CustomCableRequestDeps } from './customCableRequestService';
import { readInquiryProcessFromMetadata } from '../domain/inquiryProcessResolver';
import { resolveInquiryProcess } from './inquiryProcessRepository';
import { findSalesOwnerUserIds, findTeamIdForCustomer } from './orgStructureRepository';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw Object.assign(new Error('Database is not configured.'), { code: 'DB_UNAVAILABLE' });
  return prisma;
}

const json = (value: unknown) => value as Prisma.InputJsonValue;

/** Prisma-backed collaborators of "Send to Technical Office". */
export const prismaCustomCableRequestDeps: CustomCableRequestDeps = {
  async loadInquiry(inquiryId) {
    const row = await requirePrisma().commercialInquiry.findUnique({
      where: { id: inquiryId },
      select: { id: true, inquiryNumber: true, status: true, customerName: true, customerId: true, customerMasterId: true, commercialMetadata: true },
    });
    if (!row) return null;
    return {
      id: row.id,
      inquiryNumber: displayInquiryNumber(row),
      status: row.status,
      customerName: row.customerName,
      customerId: row.customerId,
      customerMasterId: row.customerMasterId,
      commercialMetadata: row.commercialMetadata,
    };
  },

  assertCanAccess(actor, inquiry) {
    assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
    assertMayChangeLines(inquiry, actor);
  },

  findCatalogMatches(filter, actor) {
    return findConfiguratorCatalogMatches(filter, {
      customerMasterIds: actor.userType === 'customer' ? actor.customerMasterIds ?? [] : null,
    });
  },

  async countOpenRequests(inquiry) {
    return requirePrisma().technicalOfficeRequest.count({
      where: {
        customCableState: { in: [...OPEN_REQUEST_STATES] },
        ...(inquiry.customerMasterId ? { customerId: inquiry.customerMasterId } : { inquiryId: inquiry.id }),
      },
    });
  },

  allocateRequestNumber: allocateTechnicalOfficeRequestNumber,

  async resolveOrgContext(inquiry) {
    const row = await requirePrisma().commercialInquiry.findUnique({ where: { id: inquiry.id }, select: { commercialMetadata: true } });
    const process =
      readInquiryProcessFromMetadata(row?.commercialMetadata) ?? (await resolveInquiryProcess(inquiry.customerMasterId));
    const masterId = inquiry.customerMasterId;
    return {
      processCode: process.processCode,
      teamId: masterId ? await findTeamIdForCustomer(masterId, 'TECHNICAL_OFFICE') : null,
      salesOwnerUserIds: masterId ? await findSalesOwnerUserIds(masterId) : [],
    };
  },

  async persist(input) {
    const { inquiry, requestNumber, construction, requester } = input;
    return requirePrisma().$transaction(async (tx) => {
      const last = await tx.commercialInquiryLine.aggregate({ where: { inquiryId: inquiry.id }, _max: { lineNumber: true } });
      const lineNumber = (last._max.lineNumber ?? 0) + 1;
      const line = await tx.commercialInquiryLine.create({
        data: {
          inquiryId: inquiry.id,
          lineNumber,
          cableDescription: construction,
          // rc8: requestedQuantity is the number of drums (1 until someone plans them); the length is in metres.
          requestedQuantity: input.drums ?? 1,
          quantityUom: 'M',
          requestedLengthMeters: input.totalLengthMeters,
          cuttingLengthMeters: input.cuttingLengthMeters,
          configurationPayload: json({ ...input.catalogFilter, engineeringSelections: input.selections }),
          cableAuthorityStatus: 'TECHNICALLY_VALID_NOT_MASTER',
          technicalOfficeRequestId: requestNumber,
          costingReadinessStatus: 'NOT_READY',
          status: 'TECHNICAL_OFFICE_REQUIRED',
          notes: input.notes || null,
        },
        select: { id: true, lineNumber: true },
      });
      const request = await tx.technicalOfficeRequest.create({
        data: {
          requestNumber,
          canonicalStatus: 'SUBMITTED',
          displayStatus: 'Submitted',
          customCableState: 'SUBMITTED_TO_TO',
          configuration: json({
            engineeringSelections: input.selections,
            specification: input.specification,
            construction,
            company: input.company,
            notes: input.notes || null,
            requestAnyway: input.requestAnyway,
          }),
          customer: inquiry.customerName,
          quantity: String(input.quantityKm),
          requesterId: requester.id,
          requesterName: requester.name,
          requesterEmail: requester.email,
          reason: input.requestAnyway
            ? 'Custom cable requested although an approved catalog cable matches.'
            : 'Technically valid configuration — Cable Master record not found.',
          customerId: inquiry.customerMasterId,
          inquiryId: inquiry.id,
          inquiryLineId: line.id,
          source: 'CONFIGURATOR',
          freeTextSpecification: construction,
          processCode: input.processCode,
          teamId: input.teamId,
        },
        select: { id: true, requestNumber: true },
      });
      await tx.technicalOfficeRequestEvent.create({
        data: {
          requestId: request.id,
          fromCanonicalStatus: null,
          toCanonicalStatus: 'SUBMITTED',
          fromDisplayStatus: null,
          toDisplayStatus: 'Submitted',
          changedByUserId: requester.id,
          changedByUserName: requester.name,
          notes: `Submitted to the Technical Office from inquiry ${inquiry.inquiryNumber} line ${line.lineNumber}`,
          metadata: { action: 'submit', fromState: null, toState: 'SUBMITTED_TO_TO', holderUserId: null },
        },
      });
      return { requestId: request.id, requestNumber: request.requestNumber, lineId: line.id, lineNumber: line.lineNumber };
    });
  },

  async audit({ actor, inquiry, request, construction }) {
    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'TechnicalOfficeRequest',
      entityId: request.requestNumber,
      action: 'TCR_NEW',
      newValue: { inquiryId: inquiry.id, lineId: request.lineId, lineNumber: request.lineNumber },
      message: `${request.requestNumber} ${construction}`,
    });
  },

  notify: notifyWorkflowTransition,
};
