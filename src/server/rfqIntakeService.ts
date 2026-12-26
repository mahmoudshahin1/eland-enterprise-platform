/**
 * RFQ intake for Sales: read a customer's item list and propose cables, then add the lines a person confirmed.
 * R13-9: the proposals come from the one cable matcher over the cable library; the browser's numbers are never trusted.
 *
 *   previewIntake  files and pasted text -> up to three candidates per line, each with its own scores. Nothing is written.
 *   commitIntake   the server looks up each chosen cable with the quotation's customer rules (ACTIVE, approved, shared or the
 *                  customer's own) and works its match out again; the outcome and percent the browser sends are ignored.
 */
import type { RequestActor } from './auth';
import { issue } from '../platform/errors/domainError';
import { getPrisma } from './db';
import { appendServerAudit } from './serverAudit';
import { assertCustomerActiveForQuoting } from './customerCompanyStatus';
import { assertMayChangeLines } from './inquiryVersionGuard';
import { addInquiryLine } from './commercialRepository';
import { createTechnicalOfficeRequest } from './masterDataRepository';
import { toCanonicalTcrStatus } from '../domain/tcrStatus';
import { allocateTechnicalOfficeRequestNumber } from './technicalOfficeRequestNumbering';
import { notifyWorkflowTransition } from './workflowNotificationService';
import { readIntakeFileLines } from './cableLibrary/cableDocumentReader';
import { loadCableLibrary } from './cableLibrary/cableLibraryRepository';
import { recomputeCableMatch } from './cableLibrary/matchRecompute';
import { intakeLineLengthMeters, intakeLineSourceNote, extractTextLines, proposeLines, type IntakeLineInput } from '../domain/rfqIntakeAgent';
import { readCableParameters } from '../domain/cableLibrary/cableParameters';

const MAX_FILES = 5;
const MAX_LINES = 500;

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

interface PreviewFile {
  name?: string;
  contentBase64?: string;
}

export async function previewIntake(body: Record<string, unknown>, _actor: RequestActor) {
  const files: PreviewFile[] = Array.isArray(body.files) ? (body.files as PreviewFile[]).slice(0, MAX_FILES) : [];
  const warnings: string[] = [];
  let lines: IntakeLineInput[] = [];
  for (const f of files) lines.push(...readIntakeFileLines(f, warnings));
  if (typeof body.text === 'string' && body.text.trim()) {
    const out = extractTextLines(body.text);
    lines.push(...out.lines);
    warnings.push(...out.warnings);
  }
  if (lines.length > MAX_LINES) {
    warnings.push(`Only the first ${MAX_LINES} lines were read.`);
    lines = lines.slice(0, MAX_LINES);
  }
  lines = lines.map((l, i) => ({ ...l, lineNo: i + 1 }));
  // The cables Sales may offer this customer: active and approved, shared ones plus the customer's own. A cable waiting for approval,
  // rejected, inactive or another customer's is not in the list at all.
  const customerMasterId = typeof body.customerMasterId === 'string' && body.customerMasterId.trim() ? body.customerMasterId.trim() : null;
  const library = await loadCableLibrary({ approvedCableMasterOnly: true, customerMasterIds: customerMasterId ? [customerMasterId] : [] }, ['CABLE_MASTER']);
  const result = proposeLines(lines, library);
  return { ...result, warnings, catalogueSize: library.length };
}

interface CommitLine {
  lineNo?: number;
  text?: string;
  quantity?: number | null;
  uom?: string | null;
  /** Ignored: the outcome is worked out again here. */
  outcome?: string;
  materialNumber?: string | null;
  requestDesign?: boolean;
  /** Ignored: the text is read again here. */
  parsed?: unknown;
  source?: string;
}

export async function commitIntake(idOrNumber: string, body: Record<string, unknown>, actor: RequestActor) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: idOrNumber }, { inquiryNumber: idOrNumber }] },
    select: { id: true, inquiryNumber: true, customerName: true, customerMasterId: true, commercialMetadata: true },
  });
  if (!inquiry) throw issue('NOT_FOUND', `Inquiry ${idOrNumber} not found.`);
  // Before any design request is written: the lines below are refused one by one too.
  assertMayChangeLines(inquiry, actor);
  // A6: no quotation lines are added for an INACTIVE company.
  await assertCustomerActiveForQuoting(prisma, inquiry.customerMasterId);

  const lines: CommitLine[] = Array.isArray(body.lines) ? (body.lines as CommitLine[]).slice(0, MAX_LINES) : [];
  if (lines.length === 0) throw issue('VALIDATION_FAILED', 'Choose at least one line to add.');
  const missingQty = lines.filter((l) => !(typeof l.quantity === 'number' && l.quantity > 0));
  if (missingQty.length) {
    throw issue('VALIDATION_FAILED', 'Every chosen line needs a confirmed quantity. The agent does not guess quantities.', { lines: missingQty.map((l) => l.lineNo) });
  }

  // First every chosen cable is looked up and its match worked out from the server's own data; one that cannot be used stops the whole commit
  // (nothing is added), naming the lines.
  const ctx = { approvedCableMasterOnly: true, customerMasterIds: inquiry.customerMasterId ? [inquiry.customerMasterId] : [] };
  const percentByLine = new Map<number, number>();
  const refused: Array<{ lineNo: number | undefined; materialNumber: string; reason: string }> = [];
  for (const l of lines) {
    const materialNumber = typeof l.materialNumber === 'string' ? l.materialNumber.trim() : '';
    if (!materialNumber) continue;
    try {
      const { view } = await recomputeCableMatch({ source: 'CABLE_MASTER', id: materialNumber }, { text: String(l.text || '') }, ctx);
      percentByLine.set(Number(l.lineNo), view.matchPercent);
    } catch (err) {
      refused.push({ lineNo: l.lineNo, materialNumber, reason: err instanceof Error ? err.message : 'That cable cannot be used.' });
    }
  }
  if (refused.length) {
    throw issue('VALIDATION_FAILED', `${refused.length === 1 ? 'A chosen cable' : 'Some chosen cables'} cannot be used on this quotation: ${refused.map((r) => `${r.materialNumber} (${r.reason})`).join(' ')}`, { lines: refused });
  }

  const added: Array<{ lineNo?: number; materialNumber: string | null; matchPercent?: number; technicalOfficeRequest?: string }> = [];
  for (const l of lines) {
    const uom = String(l.uom || 'KM').toUpperCase() === 'M' ? 'M' : 'KM';
    const materialNumber = typeof l.materialNumber === 'string' ? l.materialNumber.trim() : '';
    const useCatalogue = Boolean(materialNumber);
    let tcrNumber: string | undefined;
    let tcrId: string | null = null;
    if (!useCatalogue && l.requestDesign) {
      tcrNumber = await allocateTechnicalOfficeRequestNumber(actor);
      const tcr = await createTechnicalOfficeRequest({
        requestNumber: tcrNumber,
        canonicalStatus: toCanonicalTcrStatus('Submitted'),
        displayStatus: 'Submitted',
        configuration: { source: 'RFQ_INTAKE_AGENT', inquiryNumber: inquiry.inquiryNumber, requestedText: l.text, parsed: readCableParameters(String(l.text || '')), origin: l.source ?? null },
        customer: inquiry.customerName ?? undefined,
        quantity: `${l.quantity} ${uom}`,
        requesterId: actor.id,
        requesterName: actor.name,
        requesterEmail: actor.email,
        reason: 'RFQ intake: no released Cable Master record matches the requested conductor, cores, size and voltage.',
      });
      tcrId = tcr.id;
    }
    await addInquiryLine(
      inquiry.id,
      {
        materialNumber: useCatalogue ? materialNumber : undefined,
        cableDescription: String(l.text || '').slice(0, 500),
        // The line counts drums (1 until planned); the length asked for is requestedLengthMeters.
        requestedQuantity: 1,
        quantityUom: uom,
        // The required length the Technical Office cuts drums for: 2 km is 2000 m, not the 1000 m default.
        requestedLengthMeters: intakeLineLengthMeters(Number(l.quantity), uom),
        notes: [intakeLineSourceNote(l.source ? String(l.source) : null), tcrNumber ? `Design requested: ${tcrNumber}` : null].filter(Boolean).join(' · ') || undefined,
      },
      actor
    );
    if (tcrNumber) {
      await notifyWorkflowTransition('CUSTOMER_TO_TO', {
        inquiryId: inquiry.id,
        inquiryNumber: inquiry.inquiryNumber,
        requestNumber: tcrNumber,
        requestId: tcrId,
        customerName: inquiry.customerName,
        customerMasterId: inquiry.customerMasterId,
        constructionDescription: String(l.text || '').slice(0, 200),
      });
    }
    added.push({ lineNo: l.lineNo, materialNumber: useCatalogue ? materialNumber : null, matchPercent: percentByLine.get(Number(l.lineNo)), technicalOfficeRequest: tcrNumber });
  }

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: inquiry.inquiryNumber,
    action: 'RFQ_INTAKE_COMMIT',
    newValue: { added },
  });
  return { inquiryNumber: inquiry.inquiryNumber, added };
}
