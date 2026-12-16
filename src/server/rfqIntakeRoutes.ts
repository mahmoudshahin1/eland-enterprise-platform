/**
 * RFQ intake API (Workflow B — sales-led RFQ).
 *
 *   GET  /api/rfq-intake/customers?q=            customer picker for internal sales users
 *   POST /api/rfq-intake/preview                  read BOQ files / pasted text → proposals (no writes)
 *   POST /api/rfq-intake/inquiries/:id/commit     add the lines a person confirmed; request designs
 *
 * Internal users only. The VIP self-service path (customer portal, VIP Calculate) is untouched.
 * The agent proposes; it never writes on its own and never invents a quantity.
 */
import { Router } from 'express';
import * as XLSX from 'xlsx';
import { DomainError, issue } from '../platform/errors/domainError';
import { resolveRequestActor, type RequestActor } from './auth';
import { assertCanManageInquiry } from './rbac';
import { getPrisma } from './db';
import { appendServerAudit } from './serverAudit';
import { addInquiryLine } from './commercialRepository';
import { createTechnicalOfficeRequest } from './masterDataRepository';
import { toCanonicalTcrStatus } from '../domain/tcrStatus';
import { allocateTechnicalOfficeRequestNumber } from './technicalOfficeRequestNumbering';
import { notifyWorkflowTransition } from './workflowNotificationService';
import {
  extractBoqLines,
  intakeLineLengthMeters,
  extractTextLines,
  proposeLines,
  type CableMasterCandidate,
  type IntakeLineInput,
  type ParsedCableRequest,
} from '../domain/rfqIntakeAgent';

export const rfqIntakeRouter = Router();

const MAX_FILES = 5;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_LINES = 500;

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

async function requireInternalSales(req: { headers: { authorization?: string } }): Promise<RequestActor> {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email && !actor.name) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', 'RFQ intake is for internal sales users.');
  assertCanManageInquiry(actor);
  return actor;
}

function send(res: { status: (n: number) => { json: (b: unknown) => unknown } }, err: unknown) {
  if (err instanceof DomainError) {
    const status = err.code === 'UNAUTHORIZED' ? 403 : err.code === 'NOT_FOUND' ? 404 : err.code === 'DATA_REQUIRED' ? 503 : 400;
    return res.status(status).json({ error: err.message, code: err.code, details: err.details });
  }
  const e = err as { code?: string; message?: string };
  if (e?.code === 'NOT_FOUND') return res.status(404).json({ error: e.message, code: e.code });
  if (e?.code === 'INVALID_STATE' || e?.code === 'INVALID_CONFIGURATION') return res.status(400).json({ error: e.message, code: e.code });
  return res.status(500).json({ error: e?.message || 'RFQ intake failed.', code: 'ERROR' });
}

/* ---------------- customer picker ---------------- */

rfqIntakeRouter.get('/customers', async (req, res) => {
  try {
    await requireInternalSales(req);
    const prisma = requirePrisma();
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const customers = await prisma.customer.findMany({
      where: {
        status: 'ACTIVE',
        ...(q
          ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }, { legalName: { contains: q, mode: 'insensitive' } }] }
          : {}),
      },
      orderBy: { name: 'asc' },
      take: 20,
      include: { paymentTerm: true, contacts: { where: { active: true }, orderBy: { isPrimary: 'desc' }, take: 5 } },
    });
    res.json({
      customers: customers.map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        defaultInquiryProcessCode: c.defaultInquiryProcessCode ?? 'STANDARD_WORKFLOW',
        defaultCurrency: c.defaultCurrency ?? null,
        paymentTerms: c.paymentTerm?.name || c.paymentTerms || null,
        contacts: c.contacts.map((p) => ({ id: p.id, name: p.name, isPrimary: p.isPrimary })),
      })),
    });
  } catch (err) {
    send(res, err);
  }
});

/* ---------------- preview (read-only) ---------------- */

interface PreviewFile {
  name?: string;
  contentBase64?: string;
}

function readFileLines(file: PreviewFile, warnings: string[]): IntakeLineInput[] {
  const name = String(file.name || 'file');
  const b64 = String(file.contentBase64 || '');
  const bytes = Buffer.from(b64, 'base64');
  if (bytes.length === 0) {
    warnings.push(`${name}: the file is empty.`);
    return [];
  }
  if (bytes.length > MAX_FILE_BYTES) {
    warnings.push(`${name}: larger than 8 MB, not read.`);
    return [];
  }
  const ext = name.toLowerCase().split('.').pop() || '';
  if (['xlsx', 'xls', 'xlsm', 'csv'].includes(ext)) {
    const wb = XLSX.read(bytes, { type: 'buffer' });
    const lines: IntakeLineInput[] = [];
    for (const sheetName of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], { header: 1, blankrows: false, raw: false });
      const out = extractBoqLines(rows, wb.SheetNames.length > 1 ? `${name} › ${sheetName}` : name);
      lines.push(...out.lines);
      warnings.push(...out.warnings.map((w) => `${name}${wb.SheetNames.length > 1 ? ` › ${sheetName}` : ''}: ${w}`));
    }
    return lines;
  }
  if (['txt'].includes(ext)) {
    const out = extractTextLines(bytes.toString('utf8'), name);
    warnings.push(...out.warnings.map((w) => `${name}: ${w}`));
    return out.lines;
  }
  warnings.push(`${name}: ${ext.toUpperCase() || 'this'} files are kept as attachments but not read yet. Paste the cable lines or attach the BOQ as Excel.`);
  return [];
}

async function loadCatalogue(): Promise<CableMasterCandidate[]> {
  const prisma = requirePrisma();
  return prisma.cableMaster.findMany({
    where: { status: 'ACTIVE' },
    select: {
      materialNumber: true, description: true, conductor: true, cores: true, conductorSize: true, voltage: true,
      insulation: true, screen: true, armour: true, sheath: true, sheathColour: true, standard: true,
    },
  });
}

rfqIntakeRouter.post('/preview', async (req, res) => {
  try {
    await requireInternalSales(req);
    const body = req.body || {};
    const files: PreviewFile[] = Array.isArray(body.files) ? body.files.slice(0, MAX_FILES) : [];
    const warnings: string[] = [];
    let lines: IntakeLineInput[] = [];
    for (const f of files) lines.push(...readFileLines(f, warnings));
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
    const catalogue = await loadCatalogue();
    const result = proposeLines(lines, catalogue);
    res.json({ ...result, warnings, catalogueSize: catalogue.length });
  } catch (err) {
    send(res, err);
  }
});

/* ---------------- commit (person-confirmed) ---------------- */

interface CommitLine {
  lineNo?: number;
  text?: string;
  quantity?: number | null;
  uom?: string | null;
  outcome?: string;
  materialNumber?: string | null;
  requestDesign?: boolean;
  parsed?: ParsedCableRequest;
  source?: string;
}

rfqIntakeRouter.post('/inquiries/:id/commit', async (req, res) => {
  try {
    const actor = await requireInternalSales(req);
    const prisma = requirePrisma();
    const inquiry = await prisma.commercialInquiry.findFirst({
      where: { OR: [{ id: req.params.id }, { inquiryNumber: req.params.id }] },
      select: { id: true, inquiryNumber: true, customerName: true, customerMasterId: true },
    });
    if (!inquiry) throw issue('NOT_FOUND', `Inquiry ${req.params.id} not found.`);

    const lines: CommitLine[] = Array.isArray(req.body?.lines) ? req.body.lines.slice(0, MAX_LINES) : [];
    if (lines.length === 0) throw issue('VALIDATION_FAILED', 'Choose at least one line to add.');
    const missingQty = lines.filter((l) => !(typeof l.quantity === 'number' && l.quantity > 0));
    if (missingQty.length) {
      throw issue('VALIDATION_FAILED', 'Every chosen line needs a confirmed quantity. The agent does not guess quantities.', {
        lines: missingQty.map((l) => l.lineNo),
      });
    }

    const added: Array<{ lineNo?: number; materialNumber: string | null; technicalOfficeRequest?: string }> = [];
    for (const l of lines) {
      const uom = String(l.uom || 'KM').toUpperCase() === 'M' ? 'M' : 'KM';
      const useCatalogue = (l.outcome === 'EXISTS' || l.outcome === 'CLOSE') && l.materialNumber;
      let tcrNumber: string | undefined;
      if (!useCatalogue && l.requestDesign) {
        tcrNumber = await allocateTechnicalOfficeRequestNumber(actor);
        await createTechnicalOfficeRequest({
          requestNumber: tcrNumber,
          canonicalStatus: toCanonicalTcrStatus('Submitted'),
          displayStatus: 'Submitted',
          configuration: { source: 'RFQ_INTAKE_AGENT', inquiryNumber: inquiry.inquiryNumber, requestedText: l.text, parsed: l.parsed ?? null, origin: l.source ?? null },
          customer: inquiry.customerName ?? undefined,
          quantity: `${l.quantity} ${uom}`,
          requesterId: actor.id,
          requesterName: actor.name,
          requesterEmail: actor.email,
          reason: 'RFQ intake: no released Cable Master record matches the requested conductor, cores, size and voltage.',
        });
      }
      await addInquiryLine(
        inquiry.id,
        {
          materialNumber: useCatalogue ? String(l.materialNumber) : undefined,
          cableDescription: String(l.text || '').slice(0, 500),
          requestedQuantity: Number(l.quantity),
          quantityUom: uom,
          // The required length the Technical Office cuts drums for: 2 km is 2000 m, not the 1000 m default.
          requestedLengthMeters: intakeLineLengthMeters(Number(l.quantity), uom),
          notes: [l.source ? `From ${l.source}` : null, tcrNumber ? `Design requested: ${tcrNumber}` : null].filter(Boolean).join(' · ') || undefined,
        },
        actor
      );
      if (tcrNumber) {
        await notifyWorkflowTransition('CUSTOMER_TO_TO', {
          inquiryId: inquiry.id,
          inquiryNumber: inquiry.inquiryNumber,
          requestNumber: tcrNumber,
          customerName: inquiry.customerName,
          customerMasterId: inquiry.customerMasterId,
          constructionDescription: String(l.text || '').slice(0, 200),
        });
      }
      added.push({ lineNo: l.lineNo, materialNumber: useCatalogue ? String(l.materialNumber) : null, technicalOfficeRequest: tcrNumber });
    }

    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'CommercialInquiry',
      entityId: inquiry.inquiryNumber,
      action: 'RFQ_INTAKE_COMMIT',
      newValue: { added },
    });
    res.status(201).json({ inquiryNumber: inquiry.inquiryNumber, added });
  } catch (err) {
    send(res, err);
  }
});
