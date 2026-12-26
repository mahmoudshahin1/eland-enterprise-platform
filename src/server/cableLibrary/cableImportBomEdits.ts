/**
 * The BOMs a manager or Section Head corrected at Add to master (src/domain/cableLibrary/bomEdit.ts), written in the approval's own
 * transaction after the uploaded cables: each becomes the next version of its cable. The quotation that brought the cable stays on the
 * version it was priced with; its departments are told, and decide whether to price again.
 */
import type { Prisma } from '@prisma/client';
import type { RequestActor } from '../auth';
import { issue } from '../../platform/errors/domainError';
import type { BomEdit } from '../../domain/cableLibrary/bomEdit';
import { displayInquiryNumber } from '../../domain/inquiryPortalLifecycle';
import { notificationPaths } from '../../domain/notificationTargets';
import { getPrisma } from '../db';
import { applyImportRowToExistingCable } from './cableImportApply';
import { addNewMaterials } from './cableImportNewCables';
import { stagedBomOf } from './cableImportLive';
import { COSTING_ROLES, recipientsFor } from '../quotationFlowNotifications';
import { deliverQuotationNotice } from '../quotationNoticeDelivery';
import { disabledChannelsFor } from '../notificationEventChannels';

type Tx = Prisma.TransactionClient;
type Row = { id: string; batchId: string; materialNumber: string; bom: Prisma.JsonValue };

export const DESIGN_CHANGED_EVENT = 'CABLE_DESIGN_CHANGED_AFTER_PRICING';

export async function applyBomEdits(tx: Tx, edits: readonly BomEdit[], rows: readonly Row[], approver: { id: string | null; name: string | null }, actor: RequestActor, fileName: string): Promise<Array<{ materialNumber: string; versionNo: number }>> {
  const out: Array<{ materialNumber: string; versionNo: number }> = [];
  for (const edit of edits) {
    const row = rows.find((r) => r.id === edit.rowId);
    if (!row) throw issue('VALIDATION_FAILED', 'A corrected BOM is of a cable that is not being added now.');
    const wanted = edit.lines.map((l) => l.code);
    const known = new Map((await tx.rawMaterial.findMany({ where: { code: { in: wanted, mode: 'insensitive' } }, select: { code: true } })).map((m) => [m.code.toUpperCase(), m.code]));
    const nameless = edit.lines.find((l) => !known.has(l.code.toUpperCase()) && !l.description);
    if (nameless) throw issue('VALIDATION_FAILED', `Cable ${row.materialNumber}: ${nameless.code} is a new material, so it needs a description.`);
    // A stage the upload gave a material is kept.
    const stageOf = new Map(stagedBomOf(row.bom).map((l) => [l.rawMaterialCode.toUpperCase(), l.processStage]));
    const bom = edit.lines.map((l, i) => ({
      sheetRow: i + 1, materialNumber: row.materialNumber, rawMaterialCode: known.get(l.code.toUpperCase()) ?? l.code, consumption: l.quantity, uom: l.uom, processStage: stageOf.get(l.code.toUpperCase()) ?? '',
      ...(known.has(l.code.toUpperCase()) ? {} : { newMaterial: l.description! }),
    })) as unknown as Prisma.JsonValue;
    await addNewMaterials(tx, [{ bom }], actor, row.batchId);
    const params = (edit.weightKgKm ? { 'Weight kg/km': String(edit.weightKgKm) } : {}) as Prisma.JsonValue;
    const applied = await applyImportRowToExistingCable(tx, { materialNumber: row.materialNumber, batchId: row.batchId, params, bom }, approver, { fileName: `${fileName}, corrected` });
    if (applied.versionNo != null) out.push({ materialNumber: row.materialNumber, versionNo: applied.versionNo });
  }
  return out;
}

/** Costing and the quotation's Sales owner hear that a cable changed after it was priced. Says no material to Sales. */
export async function tellDesignChanged(rowIds: readonly string[], materials: readonly string[], actor: RequestActor): Promise<void> {
  const prisma = getPrisma();
  if (!prisma || !materials.length) return;
  try {
    const lines = await prisma.commercialInquiryLine.findMany({
      where: { cableImportRowId: { in: [...rowIds] }, materialNumber: { in: [...materials] }, costingCalculationId: { not: null }, inquiry: { isCurrent: true, status: { notIn: ['CANCELLED', 'CLOSED'] } } },
      select: { materialNumber: true, inquiry: { select: { id: true, inquiryNumber: true, versionNo: true, commercialMetadata: true, quotationFlow: { select: { salesUserId: true } } } } },
    });
    const off = await disabledChannelsFor(DESIGN_CHANGED_EVENT);
    for (const id of new Set(lines.map((l) => l.inquiry.id))) {
      const own = lines.filter((l) => l.inquiry.id === id);
      const { inquiry } = own[0];
      const label = `${displayInquiryNumber(inquiry)} V${inquiry.versionNo}`;
      const cables = own.map((l) => l.materialNumber).join(', ');
      const notice = { title: `A cable of ${label} changed after pricing`, eventCode: DESIGN_CHANGED_EVENT, entityId: id };
      const options = { email: true, emailFailure: '[design changed] email not queued' };
      const message = `The design of ${cables} was corrected when it was added to the Cable Master. The price of ${label} did not change.`;
      await deliverQuotationNotice(await recipientsFor([], COSTING_ROLES, actor.id ?? ''), { ...notice, message, link: notificationPaths.costingQuotation(id) }, off, options);
      const owner = inquiry.quotationFlow?.salesUserId;
      if (owner) await deliverQuotationNotice(await recipientsFor([owner], [], actor.id ?? ''), { ...notice, message: `${message} To price it again, send it back to Costing.`, link: notificationPaths.salesQuotation(id) }, off, options);
    }
  } catch (err) {
    console.warn('[design changed] notice failed (cables kept)', err);
  }
}
