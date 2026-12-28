import { attachMissingLineTds } from './lineTdsAttachment';
import { salesRecordWhere } from './salesRecordScope';
import { attachmentDisposition } from './attachmentDisposition';
import { isCancelRequestPending } from '../domain/inquiryCancelRequest';
import { inquiryStage } from '../domain/inquiryStage';
import { inquiryFileViewerOf } from '../domain/inquiryFileVisibility';
import { withCustomerRequestStages } from './customerRequestStageService';
import { Router } from 'express';
import { DomainError } from '../platform/errors/domainError';
import { resolveRequestActor, type RequestActor } from './auth';
import { canManageInquiryToo, requireCostingInquiryAuth } from './costingInquiryAuth';
import { activityFor, offerWithCustomerNumber, type ActivityEvent } from './customerPageDetails';
import { canReadBomOfQuotation, commercialRecordFor, messagesWithoutMaterials, quotationCostingFor } from './bomAccess';
import { assertMayViewLineCostBreakdown } from './lineCostingAccess';
import { parseCostingOverrides } from './costing/costingInputOverrides';
import { listApprovedShipmentMasters, resolveShipmentCustomerMasterId } from './shippingCostRepository';
import { getPublishedCableMetalQuotes, getPublishedCableMetalQuotesOnOrBefore } from './marketMetalPriceDefaultRepository';
import { exportInquiryExcel } from './inquiryExportService';
import { sendExcelResponse } from './excelWorkbook';
import {
  inquiryOwnershipRefusal,
  assertCanCalculateInquiryCost,
  assertCanManageInquiry,
  assertCanManageQuotations,
  assertCanExportInquiry,
  assertCanUseDrumOptimization,
  assertCanWriteCommercialRecords,
} from './rbac';
import {
  addInquiryLine,
  addInquiryAttachment,
  cancelInquiry,
  calculateInquiryCost,
  calculateInquiryLineCost,
  createInquiry,
  createInquiryRevision,
  createQuotationFromInquiry,
  createQuotationRevision,
  deleteInquiryLine,
  deleteInquiryAttachment,
  duplicateInquiryLine,
  getInquiryAttachmentContent,
  getInquiryById,
  getInquiryLineCosting,
  getQuotationById,
  getQuotationCosting,
  listInquiries,
  listInquiryActivity,
  listInquiryAttachments,
  listInquiryVersions,
  listQuotations,
  reorderInquiryLines,
  submitInquiry,
  updateInquiry,
  updateInquiryLine,
  autoOptimizeInquiryLineDrumSchedule,
  sendInquiryToSales,
  confirmInquiryDrumSchedule,
} from './commercialRepository';
import { isInquiryKpiBucket, isQuotationKpiBucket } from '../domain/customerListKpi';
import {
  filterQuotationsByBucket,
  getInquiryKpis,
  getQuotationKpis,
  listInquiryPage,
} from './customerListKpiService';
import { listInquiryKpiRows, loadInquiriesByIds } from './customerListKpiRepository';
import { listPlatformFieldDefinitions } from './platformConfigurationRepository';
import {
  inquiryManifestAsMetadata,
  mergeFieldMetadata,
  projectMetadataForActor,
  toPlatformMergeInput,
} from '../platform/metadata/metadataService';
import { getPrisma } from './db';
import { salesOrderTotals } from './commercialCommitmentRepository';
import { isOrdinaryQuotation } from '../domain/customerRequest';
import {
  isInternalActor,
  projectActivityEventForActor,
  projectCalculateLineForActor,
  projectChangedInquiryForActor,
  projectChangedLineForActor,
  projectInquiryForActor,
  projectInquiryListForActor,
  projectLineCalculationForActor,
  projectLineCostingForActor,
  projectQuotationForActor,
  projectQuotationListForActor,
} from './commercialProjection';
import { resolveCustomerScope, assertCustomerBusinessScope, auditAmbiguousCustomerScope } from './customerScope';
import { isCustomerScopeForbidden } from './customerScopeGuard';
import { respondIfCustomerInactiveForQuoting } from './customerCompanyStatus';
import { assertCustomerPortalPermission } from './customerPortalPermissions';
import { resolveLegacyInquiryParam } from './legacyInquiryNumber';
import {
  deleteLineAttachmentForActor,
  downloadLineAttachmentForActor,
  listLineAttachmentsForActor,
  uploadLineAttachmentForActor,
} from './inquiryLineAttachmentService';
import type { CreateQuotationInput } from '../domain/commercialDomain';

/** Create and change requests (not reads) are Sales work: Finance and the others only view. */
function isWriteMethod(method: string | undefined): boolean {
  return Boolean(method) && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
}

async function actorFromRequest(req: { headers: { authorization?: string } }) {
  return resolveRequestActor(req.headers.authorization);
}

async function requireInquiryAuth(req: { headers: { authorization?: string }; method?: string }, res: { status: (n: number) => { json: (b: unknown) => unknown } }) {
  const actor = await actorFromRequest(req);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  try {
    assertCanManageInquiry(actor);
    if (isWriteMethod(req.method)) assertCanWriteCommercialRecords(actor);
    assertCustomerBusinessScope(actor);
  } catch (err) {
    if (err instanceof DomainError) {
      if (err.code === 'CONFIGURATION_REQUIRED') {
        await auditAmbiguousCustomerScope(actor);
        res.status(403).json({ error: err.message, code: err.code });
        return null;
      }
      res.status(403).json({ error: err.message, code: err.code });
      return null;
    }
    throw err;
  }
  return actor;
}

async function requireQuotationAuth(req: { headers: { authorization?: string }; method?: string }, res: { status: (n: number) => { json: (b: unknown) => unknown } }) {
  const actor = await actorFromRequest(req);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  try {
    assertCanManageQuotations(actor);
    if (isWriteMethod(req.method)) assertCanWriteCommercialRecords(actor);
    assertCustomerBusinessScope(actor);
  } catch (err) {
    if (err instanceof DomainError) {
      res.status(403).json({ error: err.message, code: err.code });
      return null;
    }
    throw err;
  }
  return actor;
}

function parseListQuery(req: { query: Record<string, unknown> }) {
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const q = typeof req.query.q === 'string' ? req.query.q : undefined;
  const page = req.query.page ? Number(req.query.page) : 1;
  const pageSize = req.query.pageSize ? Number(req.query.pageSize) : 25;
  const sortBy =
    typeof req.query.sortBy === 'string'
      ? (req.query.sortBy as 'inquiryDate' | 'updatedAt' | 'customerName' | 'status')
      : 'updatedAt';
  const sortDir: 'asc' | 'desc' = req.query.sortDir === 'asc' ? 'asc' : 'desc';
  const includeVersions = req.query.includeVersions === 'true';
  const isCurrent = includeVersions ? undefined : req.query.isCurrent === 'false' ? false : true;
  const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined;
  const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined;
  const cableType = typeof req.query.cableType === 'string' && req.query.cableType ? req.query.cableType : undefined;
  return { status, q, page, pageSize, sortBy, sortDir, isCurrent, dateFrom, dateTo, cableType };
}

/** Reads `bucket`: undefined when absent, null when present but not one of the allowed buckets. */
function parseBucketParam<B extends string>(
  value: unknown,
  isBucket: (candidate: unknown) => candidate is B
): B | null | undefined {
  if (value === undefined || value === '') return undefined;
  return isBucket(value) ? value : null;
}

async function inquiryListScope(
  actor: Awaited<ReturnType<typeof requireInquiryAuth>> & object,
  req: { query: Record<string, unknown> }
) {
  if (actor.userType === 'customer') {
    const scope = await resolveCustomerScope(actor);
    return { customerIds: scope.matchKeys, customerMasterIds: scope.masterIds };
  }
  return { customerId: typeof req.query.customerId === 'string' ? req.query.customerId : undefined, salesScope: await salesRecordWhere(actor) };
}

const COSTING_UNPROCESSABLE = new Set([
  'NOT_READY',
  'COSTING_NOT_READY',
  'BOM_NOT_READY',
  'PRICE_NOT_CONFIGURED',
  'ENGINEERING_NOT_APPROVED',
  'BOM_CONFLICT_UNRESOLVED',
  'RAW_MATERIAL_NOT_FOUND',
  'PRICE_EXPIRED',
  'PRICE_UOM_MISMATCH',
  'PRICE_UOM_INCOMPATIBLE',
  'PRICE_UOM_REQUIRED',
  'PRICE_CURRENCY_MISMATCH',
  'FX_NOT_CONFIGURED',
  'INQUIRY_COPPER_PRICE_REQUIRED',
  'INQUIRY_ALUMINIUM_PRICE_REQUIRED',
  'INQUIRY_METAL_UOM_INVALID',
  'DRUM_CONFIGURATION_REQUIRED',
  'INVALID_REQUEST_INPUTS',
]);

async function primaryCustomerPhone(customerMasterId: string | null | undefined): Promise<string | null> {
  if (!customerMasterId) return null;
  const prisma = getPrisma();
  if (!prisma) return null;
  const contact = await prisma.customerContact.findFirst({
    where: { customerId: customerMasterId, active: true },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    select: { phone: true, mobile: true },
  });
  const phone = contact?.phone?.trim() || contact?.mobile?.trim() || '';
  return phone || null;
}

/** A refusal is told as one, not as a failure of the server: the screens and the logs read them differently. */
function failureStatus(err: { code?: string }): number {
  if (err.code === 'UNAUTHORIZED' || err.code === 'FORBIDDEN') return 403;
  return err.code === 'METAL_OVERRIDE_VIP_ONLY' ? 422 : 500;
}

export const inquiriesRouter = Router();
export const quotationsRouter = Router();
// Item 6: an old INQ number of a renumbered Sales quotation still opens it.
inquiriesRouter.param('id', resolveLegacyInquiryParam);

inquiriesRouter.get('/', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;

  try {
    await assertCustomerPortalPermission(actor, 'CUSTOMER_PORTAL:INQUIRY:VIEW');
    const query = parseListQuery(req);
    const bucket = parseBucketParam(req.query.bucket, isInquiryKpiBucket);
    if (bucket === null) {
      return res.status(400).json({ error: 'Unknown inquiry status bucket.', code: 'VALIDATION_FAILED' });
    }
    const scope = await inquiryListScope(actor, req);
    // A bucket or cable type filters in the same dataset as the KPI counts, so card and list always agree.
    const result =
      bucket || query.cableType
        ? await listInquiryPage(
            { ...scope, ...query, bucket },
            { loadKpiRows: listInquiryKpiRows, loadByIds: loadInquiriesByIds }
          )
        : await listInquiries({ ...scope, ...query });
    // Item 9.1: each row carries its offer value (selling total), so the card can lead with it.
    const { attachInquiryCommercialPricingMany } = await import('./commercialLinePricingAttach');
    const priced = await attachInquiryCommercialPricingMany(result.inquiries as any[]).catch((err) => {
      console.warn('[inquiries] list pricing attach failed; rows sent without values', err?.message || err);
      return result.inquiries;
    });
    // Item 9.2: the stage is decided here, before the projection hides cost fields, so the customer
    // card, the staff register and the dashboard chart all read one rule on the same data.
    let staged = (priced as any[]).map((inquiry) => ({ ...inquiry, stage: inquiryStage(inquiry) }));
    // The customer follows where each request is, by department (owner decision 18 Dec).
    if (actor.userType === 'customer') staged = await withCustomerRequestStages(staged);
    res.json({
      ...result,
      inquiries: projectInquiryListForActor(staged as typeof result.inquiries, actor),
    });
  } catch (err: any) {
    if (err instanceof DomainError && (err.code === 'FORBIDDEN' || err.code === 'UNAUTHORIZED')) {
      return res.status(403).json({ error: err.message, code: err.code });
    }
    res.status(500).json({ error: err.message });
  }
});

inquiriesRouter.get('/kpis', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const query = parseListQuery(req);
    const scope = await inquiryListScope(actor, req);
    res.json(
      await getInquiryKpis(
        {
          ...scope,
          q: query.q,
          isCurrent: query.isCurrent,
          dateFrom: query.dateFrom,
          dateTo: query.dateTo,
          cableType: query.cableType,
        },
        { loadKpiRows: listInquiryKpiRows }
      )
    );
  } catch (err: any) {
    if (isCustomerScopeForbidden(err)) {
      return res.status(403).json({ error: err.message, code: err.code });
    }
    res.status(500).json({ error: err.message });
  }
});

inquiriesRouter.get('/meta/field-definitions', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const [header, line] = await Promise.all([
      listPlatformFieldDefinitions('INQUIRY'),
      listPlatformFieldDefinitions('INQUIRY_LINE'),
    ]);
    const merged = projectMetadataForActor(
      mergeFieldMetadata(inquiryManifestAsMetadata(), toPlatformMergeInput([...header, ...line])),
      actor
    );
    const overlay = merged.filter(
      (f) => f.entityCode === 'INQUIRY' || f.entityCode === 'INQUIRY_LINE'
    );
    res.json({
      fields: overlay.map((f) => ({
        entityCode: f.entityCode,
        fieldCode: f.fieldCode,
        label: f.label,
        visible: f.visible,
        required: f.required,
        customerVisible: f.customerVisible,
        displayOrder: f.displayOrder,
        readOnly: f.readOnly,
        section: f.section,
        tab: f.tab,
        dataType: f.dataType,
        defaultValue: f.defaultValue,
        helpText: f.helpText,
        lookupEntity: f.lookupEntity,
        source: f.source,
      })),
      source: overlay.some((f) => f.source === 'PLATFORM_FIELD_DEFINITION')
        ? 'PlatformFieldDefinition'
        : 'CODE_MANIFEST',
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

inquiriesRouter.get('/market-metal-quotes', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  const date = typeof req.query.date === 'string' ? req.query.date.trim() : '';
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: 'date must be YYYY-MM-DD.' });
  }
  try {
    const quotes = date
      ? await getPublishedCableMetalQuotesOnOrBefore(date)
      : await getPublishedCableMetalQuotes();
    const cash = (quote: { id: string; quoteDate: string; cashAsk: number } | null) =>
      quote ? { id: quote.id, quoteDate: quote.quoteDate, cashAsk: quote.cashAsk } : null;
    res.json({ copper: cash(quotes.copper), aluminium: cash(quotes.aluminium) });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

inquiriesRouter.get('/:id/versions', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const versions = await listInquiryVersions(req.params.id, actor);
    // Item 5: each version carries the customer-safe commercial value (its own offer/quotation total),
    // so the register's nested rows and the Versions tab can show a value to every role.
    const { attachInquiryCommercialPricing } = await import('./commercialLinePricingAttach');
    // One version's pricing error must not hide the whole list: that version then shows no value.
    const priced = await Promise.all(
      versions.map((version) => attachInquiryCommercialPricing(version).catch((err) => {
        console.warn(`[inquiries] could not price version ${version.id}:`, err instanceof Error ? err.message : err);
        return version;
      }))
    );
    res.json({ versions: projectInquiryListForActor(priced, actor) });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(500).json({ error: err.message });
  }
});

inquiriesRouter.get('/:id', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;

  try {
    const inquiry = await getInquiryById(req.params.id, inquiryFileViewerOf(actor));
    if (!inquiry) return res.status(404).json({ error: 'Inquiry not found.' });

    const refused = inquiryOwnershipRefusal(actor, inquiry.customerId, inquiry.customerMasterId);
    if (refused) return res.status(403).json({ error: refused.message, code: refused.code });

    let shipmentMasters = {
      destinationPorts: [] as Array<{ code: string; name: string }>,
      incoterms: [] as Array<{ code: string; name: string }>,
      combinations: [] as Array<{
        countryCode: string;
        countryLabel: string;
        incotermCode: string;
        destinationPortCode: string;
        destinationPortName: string;
      }>,
    };
    try {
      const shipmentCustomerId = await resolveShipmentCustomerMasterId({
        customerMasterId: inquiry.customerMasterId,
        customerId: inquiry.customerId,
      });
      shipmentMasters = await listApprovedShipmentMasters(shipmentCustomerId);
    } catch {
      shipmentMasters = { destinationPorts: [], incoterms: [], combinations: [] };
    }
    const phone = await primaryCustomerPhone(inquiry.customerMasterId);
    const withContact = { ...inquiry, customerContact: phone ? { phone } : null };
    res.json({
      inquiry: projectInquiryForActor(
        actor.userType === 'customer' ? (await withCustomerRequestStages([withContact]))[0] : withContact,
        actor
      ),
      shipmentMasters,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

inquiriesRouter.get('/:id/export', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    assertCanExportInquiry(actor);
    const exported = await exportInquiryExcel(req.params.id, actor);
    sendExcelResponse(res, exported.filename, exported.buffer);
  } catch (err: any) {
    if (err instanceof DomainError) {
      const status = err.code === 'NOT_FOUND' ? 404 : err.code === 'UNAUTHORIZED' ? 403 : 400;
      return res.status(status).json({ error: err.message, code: err.code });
    }
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(500).json({ error: err.message });
  }
});

inquiriesRouter.post('/', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;

  try {
    const inquiry = await createInquiry(req.body || {}, actor);
    res.status(201).json({
      inquiry: projectInquiryForActor(inquiry, actor),
      message: 'Commercial inquiry created successfully.',
    });
  } catch (err: any) {
    if (respondIfCustomerInactiveForQuoting(err, res)) return;
    if (err instanceof DomainError) {
      const status = err.code === 'UNAUTHORIZED' || err.code === 'CONFIGURATION_REQUIRED' ? 403 : 400;
      return res.status(status).json({ error: err.message, code: err.code });
    }
    res.status(500).json({ error: err.message });
  }
});

inquiriesRouter.patch('/:id', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const inquiry = await updateInquiry(req.params.id, req.body || {}, actor);
    res.json({ inquiry: projectInquiryForActor(inquiry, actor), message: 'Inquiry updated successfully.' });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    if (err.code === 'VALIDATION_FAILED') return res.status(422).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/lines', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;

  try {
    const line = await addInquiryLine(req.params.id, req.body || {}, actor);
    const targetInquiryId = line.inquiryId || req.params.id;
    // rc7: a released cable's Cable Master TDS becomes the line's technical offer at once.
    await attachMissingLineTds(targetInquiryId, actor).catch(() => []);
    const inquiry = await getInquiryById(targetInquiryId, inquiryFileViewerOf(actor));
    res.status(201).json({
      line: projectInquiryForActor({ lines: [line] }, actor).lines?.[0],
      inquiry: inquiry ? projectInquiryForActor(inquiry, actor) : undefined,
      message: 'Inquiry line added successfully.',
    });
  } catch (err: any) {
    if (err.code === 'INVALID_CONFIGURATION') {
      return res.status(422).json({ error: err.message, decision: err.decision, code: err.code });
    }
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    // Custom cable lines go through "Send to Technical Office": field errors (422) and conflicts (409) pass through.
    if (err.code === 'VALIDATION_FAILED') return res.status(422).json({ error: err.message, code: err.code, details: err.details });
    if (err.code === 'CONFLICT') return res.status(409).json({ error: err.message, code: err.details?.reason || err.code, details: err.details });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/lines/reorder', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const lineIds = Array.isArray(req.body?.lineIds) ? req.body.lineIds : [];
    const inquiry = await reorderInquiryLines(req.params.id, lineIds, actor);
    res.json({ inquiry: inquiry ? projectInquiryForActor(inquiry, actor) : null });
  } catch (err: any) {
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.patch('/:id/lines/:lineId', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const line = await updateInquiryLine(req.params.id, req.params.lineId, req.body || {}, actor);
    const targetInquiryId = line.inquiryId || req.params.id;
    if (req.body && typeof req.body === 'object' && 'materialNumber' in req.body) {
      await attachMissingLineTds(targetInquiryId, actor).catch(() => []);
    }
    res.json({
      line: projectChangedLineForActor(line, actor),
      revisedInquiryId: line.inquiryId !== req.params.id ? line.inquiryId : undefined,
      message: 'Inquiry line updated successfully.',
    });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/lines/:lineId/drum-schedule/confirm', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await confirmInquiryDrumSchedule(req.params.id, req.params.lineId, req.body || {}, actor);
    res.json({
      line: projectChangedLineForActor(result.line, actor),
      schedule: result.schedule,
      lifecycleStatus: result.schedule?.lifecycleStatus || 'CONFIRMED',
      message: 'Drum plan confirmed.',
    });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message, code: err.code });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'VALIDATION_FAILED') return res.status(422).json({ error: err.message, code: err.code, details: err.details });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/lines/:lineId/drum-schedule/auto-optimize', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    assertCanUseDrumOptimization(actor);
    const result = await autoOptimizeInquiryLineDrumSchedule(req.params.id, req.params.lineId, req.body || {}, actor);
    res.json({
      line: projectChangedLineForActor(result.line, actor),
      schedule: result.schedule,
      lifecycleStatus: result.schedule?.lifecycleStatus || 'CONFIRMED',
      summary: result.summary,
      warnings: result.warnings,
      message: 'Drum plan optimized and confirmed.',
    });
  } catch (err: any) {
    if (err instanceof DomainError) return res.status(403).json({ error: err.message, code: err.code });
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message, code: err.code });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'VALIDATION_FAILED') return res.status(422).json({ error: err.message, code: err.code, details: err.details });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.delete('/:id/lines/:lineId', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await deleteInquiryLine(req.params.id, req.params.lineId, actor);
    res.json({
      ...result,
      revisedInquiryId: result.revised ? result.inquiryId : undefined,
    });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/lines/:lineId/duplicate', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const line = await duplicateInquiryLine(req.params.id, req.params.lineId, actor);
    res.status(201).json({
      line: projectInquiryForActor({ lines: [line] }, actor).lines?.[0],
      message: 'Inquiry line duplicated successfully.',
    });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.get('/:id/lines/:lineId/attachments', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const attachments = await listLineAttachmentsForActor(actor, req.params.id, req.params.lineId);
    res.json({ attachments });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/lines/:lineId/attachments', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const attachment = await uploadLineAttachmentForActor(actor, req.params.id, req.params.lineId, req.body || {});
    res.status(201).json({ attachment });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    if (err.code === 'INVALID_REQUEST_INPUTS') return res.status(400).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.get('/:id/lines/:lineId/attachments/:attachmentId', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const row = await downloadLineAttachmentForActor(actor, req.params.id, req.params.lineId, req.params.attachmentId);
    res.setHeader('Content-Type', row.mimeType);
    res.setHeader('Content-Disposition', attachmentDisposition(row.fileName));
    res.send(row.content);
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.delete('/:id/lines/:lineId/attachments/:attachmentId', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await deleteLineAttachmentForActor(actor, req.params.id, req.params.lineId, req.params.attachmentId);
    res.json(result);
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

/** Calculate button: POST /api/inquiries/:id/calculate-cost — loops calculateInquiryLineCost. Express does not hot-reload; restart npm run dev after adding this route. */
inquiriesRouter.post('/:id/calculate-cost', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;

  try {
    assertCanCalculateInquiryCost(actor);
  } catch (err) {
    if (err instanceof DomainError) {
      return res.status(403).json({ error: err.message, code: err.code });
    }
    throw err;
  }

  try {
    // Its answer holds every line's cost breakdown: a Sales representative is refused on a Sales quotation
    // (inside this try, so its 403 and a database failure map to responses).
    await assertMayViewLineCostBreakdown(actor, req.params.id);
    const { inquiry, lines } = await calculateInquiryCost(req.params.id, actor);
    const bomReadable = await canReadBomOfQuotation(actor, req.params.id);
    res.json({
      inquiry: inquiry ? projectInquiryForActor(inquiry, actor) : undefined,
      lines: lines.map((row) => projectCalculateLineForActor({
        ...row,
        blockingReasons: bomReadable ? row.blockingReasons : messagesWithoutMaterials(row.blockingReasons, row.result),
        result: row.result ? projectLineCostingForActor(row.result, actor, bomReadable) : undefined,
      }, actor)),
      message: 'Inquiry costing completed.',
    });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'COSTING_LOCKED') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/lines/:lineId/calculate-cost', async (req, res) => {
  // Costing users have no inquiry permissions: this guard admits them through the costing permission only.
  const actor = await requireCostingInquiryAuth(req, res);
  if (!actor) return;

  try {
    assertCanCalculateInquiryCost(actor);
  } catch (err) {
    if (err instanceof DomainError) {
      return res.status(403).json({ error: err.message, code: err.code });
    }
    throw err;
  }

  const parsed = parseCostingOverrides(req.body);
  if (parsed.ok === false) return res.status(400).json({ error: parsed.error, code: 'VALIDATION_FAILED' });

  let bomReadable = false;
  try {
    // Inside this try, so its 403 and a database failure map to responses.
    await assertMayViewLineCostBreakdown(actor, req.params.id);
    bomReadable = await canReadBomOfQuotation(actor, req.params.id);
    const { result, line } = await calculateInquiryLineCost(req.params.id, req.params.lineId, actor, { overrides: parsed.overrides });
    // The inquiry itself is only returned to users who may manage inquiries (costing users get the costing result only).
    const inquiry = canManageInquiryToo(actor) ? await getInquiryById(req.params.id, inquiryFileViewerOf(actor)) : null;
    res.json({
      result: projectLineCostingForActor(result, actor, bomReadable),
      line: projectInquiryForActor({ lines: [line] }, actor).lines?.[0],
      inquiry: inquiry ? projectInquiryForActor(inquiry, actor) : undefined,
      message: 'Cost calculated successfully.',
    });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'COSTING_LOCKED') return res.status(409).json({ error: err.message, code: err.code });
    if (COSTING_UNPROCESSABLE.has(err.code)) {
      return res.status(422).json({
        error: bomReadable ? err.message : messagesWithoutMaterials([err.message], err.result)[0],
        code: err.code,
        blockingReasons: bomReadable ? err.blockingReasons || [] : messagesWithoutMaterials(err.blockingReasons, err.result),
        result: err.result ? projectLineCostingForActor(err.result, actor, bomReadable) : undefined,
      });
    }
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.get('/:id/lines/:lineId/costing', async (req, res) => {
  const actor = await requireCostingInquiryAuth(req, res);
  if (!actor) return;

  try {
    // The Costing workbench's breakdown: not for a Sales representative on a Sales quotation (the tab list's rule).
    await assertMayViewLineCostBreakdown(actor, req.params.id);
    const costing = await getInquiryLineCosting(req.params.id, req.params.lineId, actor);
    const bomReadable = await canReadBomOfQuotation(actor, req.params.id);
    res.json({
      ...costing,
      breakdown: projectLineCostingForActor(costing.breakdown, actor, bomReadable),
      line: projectInquiryForActor({ lines: [costing.line] }, actor).lines?.[0],
      calculation: costing.calculation ? projectLineCalculationForActor(costing.calculation, actor, bomReadable) : null,
    });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.get('/:id/attachments', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const attachments = await listInquiryAttachments(req.params.id, actor);
    res.json({ attachments });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/attachments', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const attachment = await addInquiryAttachment(req.params.id, req.body || {}, actor);
    res.status(201).json({ attachment });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    if (err.code === 'INVALID_REQUEST_INPUTS') return res.status(400).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.get('/:id/attachments/:attachmentId', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const row = await getInquiryAttachmentContent(req.params.id, req.params.attachmentId, actor);
    res.setHeader('Content-Type', row.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', attachmentDisposition(row.fileName));
    res.send(Buffer.from(row.content));
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.delete('/:id/attachments/:attachmentId', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await deleteInquiryAttachment(req.params.id, req.params.attachmentId, actor);
    res.json(result);
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.get('/:id/activity', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;

  try {
    const events = await activityFor(actor, (await listInquiryActivity(req.params.id, actor)) as ActivityEvent[]);
    res.json({ events: events.map((event) => projectActivityEventForActor(event, actor)) });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/submit', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;

  try {
    const inquiry = await submitInquiry(req.params.id, actor);
    res.json({ inquiry: projectInquiryForActor(inquiry, actor), message: 'Commercial inquiry submitted successfully.' });
  } catch (err: any) {
    if (err.code === 'EMPTY_INQUIRY') return res.status(400).json({ error: err.message });
    if (err.code === 'INQUIRY_PROCESS_ACTION_DENIED') {
      return res.status(409).json({
        error: err.message,
        code: 'WRONG_WORKFLOW_FOR_ACTION',
        correctAction: 'CALCULATE',
      });
    }
    if (
      err.code === 'SNAPSHOT_REQUIRED' ||
      err.code === 'CONFIGURATION_REQUIRED' ||
      err.code === 'INVALID_CONFIGURATION'
    ) {
      return res.status(409).json({ error: err.message, code: err.code });
    }
    if (err.code === 'CALCULATION_REQUIRED') {
      return res.status(422).json({ error: err.message, code: err.code, lineNumbers: err.lineNumbers });
    }
    if (err.code === 'TECHNICAL_OFFER_REQUIRED') {
      return res.status(422).json({ error: err.message, code: err.code, lineNumbers: err.lineNumbers });
    }
    if (
      err.code === 'COPPER_PRICE_REQUIRED' ||
      err.code === 'ALUMINIUM_PRICE_REQUIRED' ||
      err.code === 'METAL_PRICE_REQUIRED'
    ) {
      return res.status(422).json({ error: err.message, code: err.code, codes: err.codes });
    }
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/revisions', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    const { createPortalRevision } = await import('./inquiryPortalLifecycleRepository');
    const inquiry = await createPortalRevision(req.params.id, reason, actor);
    res.status(201).json({
      inquiry: projectInquiryForActor(inquiry, actor),
      message: `Revision V${inquiry.versionNo} created.`,
    });
  } catch (err: any) {
    if (respondIfCustomerInactiveForQuoting(err, res)) return;
    if (err instanceof DomainError) return res.status(403).json({ error: err.message, code: err.code });
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'VALIDATION_FAILED') return res.status(400).json({ error: err.message, code: err.code });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/discard-revision', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const { discardPortalRevision } = await import('./inquiryPortalLifecycleRepository');
    const inquiry = await discardPortalRevision(req.params.id, actor);
    res.json({
      inquiry: projectInquiryForActor(inquiry, actor),
      message: 'Revision discarded. The previous approved inquiry is current again.',
    });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/new-version', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
    const inquiry = await createInquiryRevision(req.params.id, actor, reason);
    res.status(201).json({
      inquiry: projectInquiryForActor(inquiry, actor),
      message: `Copied to new version V${inquiry.versionNo}.`,
    });
  } catch (err: any) {
    if (respondIfCustomerInactiveForQuoting(err, res)) return;
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/cancel', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const body = (req.body || {}) as { reason?: unknown };
    const inquiry = await cancelInquiry(req.params.id, actor, { reason: body.reason });
    const requested = inquiry?.status !== 'CANCELLED' && isCancelRequestPending(inquiry?.commercialMetadata);
    res.json({
      inquiry: projectInquiryForActor(inquiry, actor),
      cancelRequested: requested,
      message: requested ? 'Cancel requested. Sales must confirm it because the sales order already exists.' : 'Inquiry cancelled successfully.',
    });
  } catch (err: any) {
    if (err instanceof DomainError) return res.status(403).json({ error: err.message, code: err.code });
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'VALIDATION_FAILED') return res.status(400).json({ error: err.message, code: err.code });
    if (err.code === 'INVALID_STATE') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'UNAUTHORIZED' || err.code === 'FORBIDDEN') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/copy', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const { copyInquiryAsNew } = await import('./inquiryPortalLifecycleRepository');
    const inquiry = await copyInquiryAsNew(req.params.id, actor);
    res.status(201).json({
      inquiry: projectInquiryForActor(inquiry, actor),
      message: 'Inquiry copied as a new Open inquiry.',
    });
  } catch (err: any) {
    if (respondIfCustomerInactiveForQuoting(err, res)) return;
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/send-to-sales', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await sendInquiryToSales(req.params.id, req.body || {}, actor);
    res.json({
      inquiry: projectChangedInquiryForActor(result.inquiry, actor),
      alreadySent: result.alreadySent,
      message: result.alreadySent ? 'Inquiry was already sent to Sales.' : 'Inquiry sent to Sales.',
    });
  } catch (err: any) {
    if (err instanceof DomainError) return res.status(403).json({ error: err.message, code: err.code });
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message, code: err.code });
    if (err.code === 'INVALID_STATE' || err.code === 'BUSINESS_RULE_REQUIRED') return res.status(409).json({ error: err.message, code: err.code });
    if (['EMPTY_INQUIRY', 'CALCULATION_REQUIRED', 'TECHNICAL_OFFER_REQUIRED', 'INVALID_CONFIGURATION', 'VALIDATION_FAILED'].includes(err.code)) {
      return res.status(422).json({ error: err.message, code: err.code, lineNumbers: err.lineNumbers });
    }
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

inquiriesRouter.post('/:id/approve', async (req, res) => {
  const actor = await requireInquiryAuth(req, res);
  if (!actor) return;
  try {
    const body = (req.body || {}) as { fulfillmentType?: string };
    if (body.fulfillmentType != null && body.fulfillmentType !== 'DIRECT_ORDER' && body.fulfillmentType !== 'SALES_AGREEMENT') {
      return res.status(400).json({
        error: 'fulfillmentType must be DIRECT_ORDER or SALES_AGREEMENT.',
        code: 'VALIDATION_FAILED',
      });
    }
    const fulfillmentType = body.fulfillmentType === 'SALES_AGREEMENT' ? 'SALES_AGREEMENT' : 'DIRECT_ORDER';
    const { acceptPortalInquiry } = await import('./inquiryPortalLifecycleRepository');
    const inquiry = await acceptPortalInquiry(req.params.id, actor, fulfillmentType);
    if (actor.id) {
      try {
        const { createUserNotification } = await import('./userNotificationService');
        await createUserNotification({
          userAccountId: actor.id,
          title: `Inquiry ${inquiry.inquiryNumber} accepted`,
          message: `The inquiry was approved as a ${fulfillmentType === 'SALES_AGREEMENT' ? 'Sales Agreement' : 'Direct Sales Order'}.`,
          eventCode: 'INQUIRY_ACCEPTED',
          entityType: 'CommercialInquiry',
          entityId: inquiry.id,
        });
      } catch {
        // Approval already succeeded.
      }
    }
    res.json({
      inquiry: projectInquiryForActor(inquiry, actor),
      message: 'Inquiry accepted.',
    });
  } catch (err: any) {
    if (err instanceof DomainError || err?.code) {
      if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message, code: err.code });
      if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
      if (err.code === 'VALIDATION_FAILED') return res.status(400).json({ error: err.message, code: err.code });
      if (err.code === 'INVALID_STATE' || err.code === 'CONFLICT' || err.code === 'BUSINESS_RULE_REQUIRED') {
        return res.status(409).json({ error: err.message, code: err.code });
      }
    }
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

/**
 * The offer fields a client may send when it creates a quotation (offer). The offer number is never taken
 * from the client: the server numbers it (a Sales quotation's own number, held by its lock, or the QUO counter).
 */
function offerInputFromBody(body: unknown): Partial<CreateQuotationInput> {
  const { quotationNumber: _clientNumber, ...rest } = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  return rest as Partial<CreateQuotationInput>;
}

inquiriesRouter.post('/:id/quotation', async (req, res) => {
  const actor = await requireQuotationAuth(req, res);
  if (!actor) return;
  try {
    const quotation = await createQuotationFromInquiry({ ...offerInputFromBody(req.body), inquiryId: req.params.id }, actor);
    res.status(201).json({ quotation: commercialRecordFor(actor, quotation), message: 'Quotation generated from inquiry successfully.' });
  } catch (err: any) {
    if (respondIfCustomerInactiveForQuoting(err, res)) return;
    if (err.code === 'EMPTY_INQUIRY') return res.status(400).json({ error: err.message });
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    // B3: FORBIDDEN, a Sales quotation's offer made by someone who is not its Sales owner or a Sales manager.
    if (err.code === 'UNAUTHORIZED' || err.code === 'FORBIDDEN') return res.status(403).json({ error: err.message, code: err.code });
    if (
      err.code === 'CONFIGURATION_REQUIRED' ||
      err.code === 'INVALID_CONFIGURATION' ||
      err.code === 'INVALID_STATE' ||
      err.code === 'CONFLICT'
    ) {
      return res.status(409).json({ error: err.message, code: err.code });
    }
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

// ==========================================
// QUOTATION ROUTES (/api/quotations)
// ==========================================

async function requireQuotationListActor(
  req: { headers: { authorization?: string } },
  res: { status(code: number): { json(body: unknown): unknown } }
) {
  const actor = await actorFromRequest(req);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  try {
    assertCustomerBusinessScope(actor);
  } catch (err) {
    if (err instanceof DomainError) {
      await auditAmbiguousCustomerScope(actor);
      res.status(403).json({ error: err.message, code: err.code });
      return null;
    }
    throw err;
  }
  return actor;
}

async function loadScopedQuotations(
  actor: NonNullable<Awaited<ReturnType<typeof requireQuotationListActor>>>,
  req: { query: Record<string, unknown> }
) {
  const text = (key: string) => (typeof req.query[key] === 'string' ? (req.query[key] as string) : undefined);
  const filter = {
    status: text('status'),
    portalStatus: text('portalStatus'),
    isCurrent: req.query.isCurrent !== undefined ? req.query.isCurrent === 'true' : undefined,
    q: text('q'),
    dateFrom: text('dateFrom'),
    dateTo: text('dateTo'),
  };
  if (actor.userType === 'customer') {
    const scope = await resolveCustomerScope(actor);
    return listQuotations({ customerIds: scope.matchKeys, customerMasterIds: scope.masterIds, ...filter });
  }
  return listQuotations({ customerId: text('customerId'), salesScope: await salesRecordWhere(actor), ...filter });
}

quotationsRouter.get('/', async (req, res) => {
  const actor = await requireQuotationListActor(req, res);
  if (!actor) return;
  try {
    await assertCustomerPortalPermission(actor, 'CUSTOMER_PORTAL:QUOTATION:VIEW');
    const bucket = parseBucketParam(req.query.bucket, isQuotationKpiBucket);
    if (bucket === null) {
      return res.status(400).json({ error: 'Unknown quotation status bucket.', code: 'VALIDATION_FAILED' });
    }
    const loaded = await loadScopedQuotations(actor, req);
    const quotations = bucket ? filterQuotationsByBucket(loaded, bucket, new Date()) : loaded;
    // A VIP offer also charges its sea freight: the list shows the issued offer's total, never the cables alone.
    // Worked out as the sales order's total is, so the list, the inquiry page and the order cannot differ.
    const totals = await salesOrderTotals(
      quotations
        .filter((q) => q.sellingPrice != null && !isOrdinaryQuotation(q.inquiry))
        .map((q) => ({ id: q.id, inquiryId: q.inquiryId, quotationId: q.id, currency: q.currency, customerReference: null, requestedDeliveryDate: null, lines: [{ lineAmount: q.sellingPrice }] }))
    );
    res.json({
      quotations: projectQuotationListForActor(quotations, actor).map((quotation) => {
        const shown = offerWithCustomerNumber(actor, quotation);
        const offerTotal = totals.get(quotation.id);
        // Only for a reader who is shown the quotation's price: the total never goes where the price does not.
        return offerTotal != null && (shown as { sellingPrice?: unknown }).sellingPrice != null ? { ...shown, offerTotal: String(offerTotal) } : shown;
      }),
    });
  } catch (err: any) {
    if (err instanceof DomainError && (err.code === 'FORBIDDEN' || err.code === 'UNAUTHORIZED')) {
      return res.status(403).json({ error: err.message, code: err.code });
    }
    res.status(500).json({ error: err.message });
  }
});

quotationsRouter.get('/kpis', async (req, res) => {
  const actor = await requireQuotationListActor(req, res);
  if (!actor) return;
  try {
    await assertCustomerPortalPermission(actor, 'CUSTOMER_PORTAL:QUOTATION:VIEW');
    res.json(getQuotationKpis(await loadScopedQuotations(actor, req), new Date()));
  } catch (err: any) {
    if (err instanceof DomainError && (err.code === 'FORBIDDEN' || err.code === 'UNAUTHORIZED')) {
      return res.status(403).json({ error: err.message, code: err.code });
    }
    res.status(500).json({ error: err.message });
  }
});

quotationsRouter.get('/:id', async (req, res) => {
  const actor = await actorFromRequest(req);
  if (!actor.id && !actor.email && !actor.name) {
    return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
  }
  try {
    assertCustomerBusinessScope(actor);
  } catch (err) {
    if (err instanceof DomainError) {
      await auditAmbiguousCustomerScope(actor);
      return res.status(403).json({ error: err.message, code: err.code });
    }
    throw err;
  }

  try {
    await assertCustomerPortalPermission(actor, 'CUSTOMER_PORTAL:QUOTATION:VIEW');
    const versionRaw = req.query.versionNo;
    const parsedVersion = typeof versionRaw === 'string' && versionRaw.trim() !== '' ? Number(versionRaw) : undefined;
    const quotation = await getQuotationById(
      req.params.id,
      parsedVersion != null && Number.isFinite(parsedVersion) ? { versionNo: parsedVersion } : undefined
    );
    if (!quotation) return res.status(404).json({ error: 'Quotation not found.' });

    if (!isInternalActor(actor)) {
      // An actor whose type is not known is held to the customer's rule: their own records only.
      const refused = inquiryOwnershipRefusal({ ...actor, userType: 'customer' }, quotation.customerId, quotation.customerMasterId);
      if (refused) return res.status(403).json({ error: refused.message, code: refused.code });
    }

    res.json({ quotation: offerWithCustomerNumber(actor, projectQuotationForActor(quotation, actor)) });
  } catch (err: any) {
    if (err instanceof DomainError && (err.code === 'FORBIDDEN' || err.code === 'UNAUTHORIZED')) {
      return res.status(403).json({ error: err.message, code: err.code });
    }
    res.status(500).json({ error: err.message });
  }
});

quotationsRouter.post('/', async (req, res) => {
  const actor = await requireQuotationAuth(req, res);
  if (!actor) return;

  const body = offerInputFromBody(req.body);
  if (!body.inquiryId) {
    return res.status(400).json({ error: 'inquiryId is required to create a quotation.' });
  }

  try {
    const quotation = await createQuotationFromInquiry(body as CreateQuotationInput, actor);
    res.status(201).json({ quotation: commercialRecordFor(actor, quotation), message: 'Commercial quotation Version 1 created successfully.' });
  } catch (err: any) {
    if (respondIfCustomerInactiveForQuoting(err, res)) return;
    if (err.code === 'EMPTY_INQUIRY') return res.status(400).json({ error: err.message });
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    // B3: FORBIDDEN, as POST /inquiries/:id/quotation.
    if (err.code === 'UNAUTHORIZED' || err.code === 'FORBIDDEN') return res.status(403).json({ error: err.message, code: err.code });
    if (err.code === 'INVALID_STATE' || err.code === 'CONFLICT') return res.status(409).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});

quotationsRouter.post('/:id/versions', async (req, res) => {
  const actor = await requireQuotationAuth(req, res);
  if (!actor) return;

  try {
    const revised = await createQuotationRevision(req.params.id, req.body || {}, actor);
    res.status(201).json({ quotation: commercialRecordFor(actor, revised), message: `Quotation Version ${revised.versionNo} created (previous version preserved as immutable).` });
  } catch (err: any) {
    if (respondIfCustomerInactiveForQuoting(err, res)) return;
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    // B3: FORBIDDEN (not the quotation's Sales owner), as POST /inquiries/:id/quotation.
    if (err.code === 'UNAUTHORIZED' || err.code === 'FORBIDDEN') return res.status(403).json({ error: err.message, code: err.code });
    if (err.code === 'INVALID_STATE' || err.code === 'CONFLICT') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'METAL_OVERRIDE_VIP_ONLY') return res.status(422).json({ error: err.message, code: err.code });
    res.status(500).json({ error: err.message, code: err.code });
  }
});

quotationsRouter.get('/:id/costing', async (req, res) => {
  const actor = await requireQuotationAuth(req, res);
  if (!actor) return;

  try {
    const costing = await getQuotationCosting(req.params.id, actor);
    res.json({ costing: quotationCostingFor(actor, costing) });
  } catch (err: any) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message });
    if (err.code === 'UNAUTHORIZED') return res.status(403).json({ error: err.message, code: err.code });
    res.status(failureStatus(err)).json({ error: err.message, code: err.code });
  }
});
