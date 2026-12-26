/**
 * Option 3 (T18): Single-ticket cable upload reusing Import Center stages
 * (fileIntake -> discovery -> sheetTypeDetector -> columnMatcher -> validation -> DesignBom promotion).
 *
 * Per decision D-B, bypasses Import Center's maker-checker batch approval gate (`submitBatch` / `approveBatch`);
 * the Technical Office Manager's existing cable-approval action is the sole approval gate.
 * Promoted DesignBom rows carry `sourceInquiryLineId` and status `'PENDING_APPROVAL'` (turning `'REJECTED'`
 * if the TO-Manager rejects the request, excluding them from Option 1's candidate pool).
 */
import { readUploadedWorkbook } from './safeWorkbook';
import crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import type { Readable } from 'node:stream';
import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { issue } from '../platform/errors/domainError';
import { assertCanProcessTechnicalOffice } from './rbac';
import { appendServerAudit } from './serverAudit';
import { resolveActorVisibility } from './orgStructureRepository';
import { assertRequestInScope } from './technicalOfficeVisibilityWhere';
import { inspectUpload, persistSourceFile, receiveUpload, safeStoragePath } from './importCenter/fileIntake';
import {
  classifyExclusion,
  detectHeaderRow,
  discoverWorkbook,
  profileColumnsAtHeaderRow,
  type SheetDiscovery,
  type WorkbookDiscovery,
} from './importCenter/discovery';
import { detectSheetType } from './importCenter/sheetTypeDetector';
import { proposeMapping, type ProposedColumn } from './importCenter/columnMatcher';
import { FIELD_CATALOG, type ImportDataType } from './importCenter/fieldCatalog';
import { normalizeBoolean, normalizeCode, normalizeDate, normalizeDecimal, type CellValue } from './importCenter/normalize';
import { mapRecordStatus, validateRow } from './importCenter/validation';
import { readRows, type WorkbookFile, type WorkbookRow } from './importCenter/workbookReader';
import {
  buildCableSpecFromDesignBom,
  buildCableSpecFromInquiryLine,
  buildMatchedFieldsBreakdown,
  designBomToCustomCablePrefill,
} from '../domain/designBomCableMatch';
import type { ComparedAttribute } from '../domain/nearestCable';
import type { RequestCableMatchDto } from './inquiryCableMatchRepository';

const TICKET_SUPPORTED_TYPES: ReadonlySet<ImportDataType> = new Set(['c2_cable', 'c2_dbom', 'c2_dbom_item']);

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

function cellToString(v: CellValue): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

function normalizeForField(valueType: string, raw: CellValue): unknown {
  switch (valueType) {
    case 'code':
      return normalizeCode(raw);
    case 'decimal':
    case 'integer':
      return normalizeDecimal(raw);
    case 'date':
      return normalizeDate(raw).value;
    case 'boolean':
      return normalizeBoolean(raw);
    default:
      return cellToString(raw);
  }
}

export interface StagedTicketSheet {
  sheet: SheetDiscovery;
  dataType: ImportDataType;
  detectionConfidence: number;
  proposals: ProposedColumn[];
  rows: Array<{
    rowNumber: number;
    rawJson: Record<string, unknown>;
    normalized: Record<string, unknown>;
    status: 'VALID' | 'WARNING' | 'ERROR';
    issues: ReturnType<typeof validateRow>;
  }>;
}

interface LoadedWorkbook {
  discovery: WorkbookDiscovery;
  readSheetRows: (sheetIndex: number, fromRow: number) => AsyncIterable<WorkbookRow>;
}

/** The Import Center readers (ExcelJS streaming reader for .xlsx). */
async function loadWorkbookWithImportCenter(file: WorkbookFile): Promise<LoadedWorkbook> {
  return {
    discovery: await discoverWorkbook(file),
    readSheetRows: (sheetIndex, fromRow) => readRows(file, sheetIndex, { fromRow }),
  };
}

/**
 * ExcelJS's streaming WorkbookReader fails at random on .xlsx files written by SheetJS ("Cannot read
 * properties of undefined (reading 'sheets')"): it handles the ZIP entries as they stream in, and whether
 * the workbook part was read before a sheet needs it depends on timing, not on the file. The same file can
 * pass once and fail the next time, in discovery or later while the rows are read.
 */
function isExcelJsStreamingSheetsError(file: WorkbookFile, err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return file.kind === 'xlsx' && msg.includes("reading 'sheets'");
}

/** The same discovery and rows read whole with SheetJS (used when the streaming reader fails, see above). */
async function loadWorkbookWithSheetJs(file: WorkbookFile): Promise<LoadedWorkbook> {
  const buffer = await fs.readFile(file.path);
  const wb = readUploadedWorkbook(buffer, { type: 'buffer', cellDates: true });
  const rowsByIndex = new Map<number, WorkbookRow[]>();
  const sheets: SheetDiscovery[] = [];
  const headerHashes: Record<string, string> = {};

  wb.SheetNames.forEach((sheetName, sheetIndex) => {
    const ws = wb.Sheets[sheetName];
    const aoa = XLSX.utils.sheet_to_json<CellValue[]>(ws, { header: 1, defval: null });
    const rows: WorkbookRow[] = [];
    aoa.forEach((cells, idx) => {
      if (!cells.every((c) => c === null || c === undefined || String(c).trim() === '')) {
        rows.push({ rowNumber: idx + 1, cells });
      }
    });
    rowsByIndex.set(sheetIndex, rows);
    const excludedReason = classifyExclusion(sheetName, rows);
    const header = !excludedReason && rows.length > 0 ? detectHeaderRow(rows) : null;
    const profiled = header ? profileColumnsAtHeaderRow(rows, header.rowNumber) : { columns: [], sample: [] };
    if (header) headerHashes[sheetName] = `${sheetName}:${header.rowNumber}`;
    sheets.push({
      sheetIndex,
      sheetName,
      rowCount: rows.length,
      dataRowCount: header ? rows.filter((r) => r.rowNumber > header.rowNumber).length : 0,
      maxColumns: Math.max(0, ...rows.map((r) => r.cells.length)),
      excludedReason,
      header,
      columns: profiled.columns,
      sample: profiled.sample,
    });
  });

  return {
    discovery: { sheets, fingerprint: { sheetNames: wb.SheetNames, headerHashes } },
    readSheetRows: async function* (sheetIndex, fromRow) {
      for (const r of rowsByIndex.get(sheetIndex) ?? []) {
        if (r.rowNumber >= fromRow) yield r;
      }
    },
  };
}

/**
 * Pure Import Center stage pipeline for a single local file (exported for testing T18 end-to-end
 * without mocking the individual Import Center modules).
 */
export async function processTicketWorkbookFile(file: WorkbookFile): Promise<StagedTicketSheet[]> {
  try {
    return await stageTicketWorkbook(await loadWorkbookWithImportCenter(file));
  } catch (err) {
    // The streaming reader's random failure (discovery or a later row read): stage the whole file again
    // from SheetJS, so no sheet is half read by one reader and half by the other.
    if (!isExcelJsStreamingSheetsError(file, err)) throw err;
    return stageTicketWorkbook(await loadWorkbookWithSheetJs(file));
  }
}

async function stageTicketWorkbook({ discovery, readSheetRows }: LoadedWorkbook): Promise<StagedTicketSheet[]> {
  const results: StagedTicketSheet[] = [];

  for (const sheet of discovery.sheets) {
    if (sheet.excludedReason || !sheet.header) continue;
    const detection = detectSheetType(sheet.columns);
    let selectedType: ImportDataType | null = null;
    if (detection.type && TICKET_SUPPORTED_TYPES.has(detection.type as ImportDataType)) {
      selectedType = detection.type as ImportDataType;
    } else if (detection.candidates.some((c) => c.type === 'c2_cable' && c.score >= 0.2)) {
      // Option 3 auto-selects c2_cable signature for single-cable ticket sheets (even when Type column is absent).
      selectedType = 'c2_cable';
    } else if (detection.candidates.some((c) => TICKET_SUPPORTED_TYPES.has(c.type as ImportDataType) && c.score >= 0.4)) {
      selectedType = detection.candidates.find((c) => TICKET_SUPPORTED_TYPES.has(c.type as ImportDataType))!.type as ImportDataType;
    }
    if (!selectedType) continue;

    const proposals = proposeMapping(selectedType, sheet.columns);
    const catalogFields = new Map(FIELD_CATALOG[selectedType].fields.map((f) => [f.key, f]));
    const mappedByIndex = new Map<number, string>();
    const headerByIndex = new Map<number, string>();

    for (const col of sheet.columns) headerByIndex.set(col.index, col.header || col.key);
    for (const p of proposals) {
      if (!p.targetField || p.ambiguous) continue;
      const col = sheet.columns.find((c) => c.key === p.sourceColumnKey);
      if (col) mappedByIndex.set(col.index, p.targetField);
    }

    const rows: StagedTicketSheet['rows'] = [];
    for await (const rawRow of readSheetRows(sheet.sheetIndex, sheet.header.rowNumber + 1)) {
      const rawJson: Record<string, unknown> = {};
      const normalized: Record<string, unknown> = {};
      rawRow.cells.forEach((cell, idx) => {
        const header = headerByIndex.get(idx) || `col_${idx + 1}`;
        rawJson[header] = cellToString(cell);
        const target = mappedByIndex.get(idx);
        if (!target) return;
        const spec = catalogFields.get(target);
        normalized[target] = normalizeForField(spec?.valueType || 'text', cell);
      });

      const issues = validateRow(selectedType, normalized, { mode: 'stage' });
      if (selectedType === 'c2_cable' || selectedType === 'c2_dbom') {
        const recStatus = mapRecordStatus(normalized.status, normalized.blocked);
        if (recStatus.issue) issues.push(recStatus.issue);
      }
      const status = issues.some((i) => i.severity === 'ERROR')
        ? 'ERROR'
        : issues.some((i) => i.severity === 'WARNING')
          ? 'WARNING'
          : 'VALID';
      rows.push({ rowNumber: rawRow.rowNumber, rawJson, normalized, status, issues });
    }

    results.push({
      sheet,
      dataType: selectedType,
      detectionConfidence: detection.confidence,
      proposals,
      rows,
    });
  }

  return results;
}

export interface TicketUploadResult {
  batch: { id: string; batchNumber: string; lifecycleStatus: string };
  detectedTypes: ImportDataType[];
  promotedDesignBoms: Array<{ id: string; materialNumber: string; variant: string; designation: string | null; itemCount: number }>;
  linkedMatch: RequestCableMatchDto | null;
  skippedErrorRows: number;
}

/**
 * Uploads one `.xlsx` or `.csv` workbook directly from a Technical Office custom-cable ticket:
 * stages through Import Center discovery/detection/mapping/validation, marks batch COMPLETED directly
 * (no Import Center maker-checker approval gate per D-B), promotes rows into DesignBom tagged with
 * `sourceInquiryLineId`, and links the primary DesignBom as InquiryLineCableMatch.
 */
export async function uploadSingleTicketWorkbook(
  requestId: string,
  body: Readable,
  fileName: string,
  actor: RequestActor
): Promise<TicketUploadResult> {
  assertCanProcessTechnicalOffice(actor);
  const prisma = requirePrisma();
  const request = await prisma.technicalOfficeRequest.findFirst({
    where: { OR: [{ id: requestId }, { requestNumber: requestId }] },
    include: {
      inquiryLine: {
        select: {
          id: true,
          inquiryId: true,
          lineNumber: true,
          cableDescription: true,
          configurationPayload: true,
        },
      },
      inquiry: { select: { id: true, inquiryNumber: true, customerName: true } },
    },
  });
  if (!request) throw issue('NOT_FOUND', `Technical Office request ${requestId} not found.`);
  assertRequestInScope(await resolveActorVisibility(actor), request);
  // A request without an inquiry line (raised from a ticket or an import) is still built: its uploaded design
  // is kept as a DesignBom linked to the request through the request's event, not through a line match.
  const lineId = request.inquiryLineId && request.inquiryLine ? request.inquiryLineId : null;
  const requestDescription = request.inquiryLine?.cableDescription || request.freeTextSpecification || request.reason || null;
  if (['APPROVED', 'IMPLEMENTED', 'REJECTED', 'CUSTOMER_CANCELLED'].includes(String(request.customCableState || ''))) {
    throw issue('CONFLICT', `Cannot upload a cable file when request state is ${request.customCableState}.`);
  }

  const { tempPath } = await receiveUpload(body);
  try {
    const inspected = await inspectUpload(tempPath, fileName);
    const { storedFileId, storageKey } = await persistSourceFile(tempPath, inspected, fileName, actor);
    const stagedSheets = await processTicketWorkbookFile({
      path: safeStoragePath(storageKey),
      kind: inspected.kind,
    });

    const usableRows = stagedSheets.flatMap((s) =>
      s.rows.filter((r) => r.status !== 'ERROR' && typeof r.normalized.materialNumber === 'string' && r.normalized.materialNumber.trim())
    );
    const errorRowsCount = stagedSheets.reduce((acc, s) => acc + s.rows.filter((r) => r.status === 'ERROR').length, 0);
    if (usableRows.length === 0) {
      throw issue(
        'VALIDATION_FAILED',
        'No valid cable or DBOM rows were detected in the uploaded workbook (check that a Material No. / DBOM Material No. column is present).'
      );
    }

    const batchNumber = `TU-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}`;
    const actorName = actor.name || actor.email || 'unknown';
    const now = new Date();

    const dbOutcome = await prisma.$transaction(async (tx) => {
      // Scoped ticket-upload ImportBatch goes directly to COMPLETED (no submitBatch / approveBatch maker-checker per D-B).
      const batch = await tx.importBatch.create({
        data: {
          batchNumber,
          sourceFile: fileName,
          importedBy: actor.id || actorName,
          dataType: 'staged_workbook',
          rowCount: stagedSheets.reduce((acc, s) => acc + s.rows.length, 0),
          successCount: usableRows.length,
          errorCount: errorRowsCount,
          warningCount: stagedSheets.reduce((acc, s) => acc + s.rows.filter((r) => r.status === 'WARNING').length, 0),
          skippedCount: errorRowsCount,
          status: 'COMMITTED',
          lifecycleStatus: 'COMPLETED',
          executedAt: now,
          completedAt: now,
          stageLabel: 'DONE',
          progressPercent: 100,
          errorsJson: {},
          warningsJson: {},
          metricsJson: {
            mode: 'SINGLE_TICKET_UPLOAD',
            sourceInquiryLineId: request.inquiryLineId,
            requestId: request.id,
            bypassedImportMakerChecker: true,
          } as Prisma.InputJsonValue,
        },
      });

      const sourceFile = await tx.importSourceFile.create({
        data: {
          batchId: batch.id,
          storedFileId,
          fileName,
          sizeBytes: inspected.sizeBytes,
          sha256: inspected.sha256,
          fingerprintJson: {
            sheetNames: stagedSheets.map((s) => s.sheet.sheetName),
            rowCounts: Object.fromEntries(stagedSheets.map((s) => [s.sheet.sheetName, s.sheet.rowCount])),
            headerHashes: {},
          } as Prisma.InputJsonValue,
        },
      });

      for (const s of stagedSheets) {
        const dbSheet = await tx.importSourceSheet.create({
          data: {
            fileId: sourceFile.id,
            batchId: batch.id,
            sheetName: s.sheet.sheetName,
            sheetIndex: s.sheet.sheetIndex,
            rowCount: s.sheet.rowCount,
            maxColumns: s.sheet.maxColumns,
            detectedDataType: s.dataType,
            detectionConfidence: s.detectionConfidence,
            headerRowNumber: s.sheet.header?.rowNumber ?? 1,
            headerConfidence: s.sheet.header?.confidence ?? 1,
            selectedDataType: s.dataType,
            action: 'IMPORT',
            columnsJson: s.sheet.columns as unknown as Prisma.InputJsonValue,
            sampleJson: s.sheet.sample as unknown as Prisma.InputJsonValue,
          },
        });
        for (const p of s.proposals) {
          if (!p.targetField || p.ambiguous) continue;
          const col = s.sheet.columns.find((c) => c.key === p.sourceColumnKey);
          await tx.sourceColumnMapping.create({
            data: {
              batchId: batch.id,
              sheetId: dbSheet.id,
              sourceColumnKey: p.sourceColumnKey,
              sourceHeader: p.sourceHeader,
              sourceIndex: col?.index ?? 0,
              targetField: p.targetField,
              confidence: p.confidence,
              matchReason: p.matchReason,
              status: 'CONFIRMED',
            },
          });
        }
        for (const r of s.rows) {
          await tx.importSourceRow.create({
            data: {
              sheetId: dbSheet.id,
              batchId: batch.id,
              rowNumber: r.rowNumber,
              primaryKey: typeof r.normalized.materialNumber === 'string' ? r.normalized.materialNumber : null,
              status: r.status,
              issueCount: r.issues.length,
              rawJson: r.rawJson as Prisma.InputJsonValue,
              normalizedJson: r.normalized as Prisma.InputJsonValue,
              promotionOutcome: r.status === 'ERROR' ? 'HELD_ROW_ERROR' : 'PROMOTED_TICKET_UPLOAD',
            },
          });
        }
      }

      // Collect DBOM headers (preferring c2_dbom, or deriving header rows from c2_cable) and c2_dbom_item rows.
      const dbomSheets = stagedSheets.filter((s) => s.dataType === 'c2_dbom');
      const cableSheets = stagedSheets.filter((s) => s.dataType === 'c2_cable');
      const itemSheets = stagedSheets.filter((s) => s.dataType === 'c2_dbom_item');

      const headerSeeds = new Map<
        string,
        {
          materialNumber: string;
          variant: string;
          sourceAltNo: string | null;
          designation: string | null;
          type: string | null;
          diameterMm: number | null;
          weightKgKm: number | null;
          attributeOverrides: Partial<Record<ComparedAttribute, string | null>>;
        }
      >();

      for (const s of [...dbomSheets, ...cableSheets]) {
        for (const r of s.rows) {
          if (r.status === 'ERROR') continue;
          const mat = String(r.normalized.materialNumber || '').trim();
          if (!mat) continue;
          const variant = String(r.normalized.variant || '0').trim() || '0';
          const key = `${mat}|${variant}`;
          const prev = headerSeeds.get(key);
          const attrOverrides: Partial<Record<ComparedAttribute, string | null>> = { ...(prev?.attributeOverrides ?? {}) };
          if (r.normalized.family) attrOverrides.conductor = attrOverrides.conductor ?? null;
          if (r.normalized.cores != null) attrOverrides.cores = String(r.normalized.cores);
          const diameter = Number(r.normalized.diameter);
          const weight = Number(r.normalized.weight);

          headerSeeds.set(key, {
            materialNumber: mat,
            variant,
            sourceAltNo: (r.normalized.sourceAltNo as string | null) ?? prev?.sourceAltNo ?? null,
            designation:
              (r.normalized.designation as string | null) ??
              (r.normalized.description as string | null) ??
              prev?.designation ??
              requestDescription,
            type: (r.normalized.type as string | null) ?? prev?.type ?? 'CABLE',
            diameterMm: Number.isFinite(diameter) && diameter > 0 ? diameter : prev?.diameterMm ?? null,
            weightKgKm: Number.isFinite(weight) && weight > 0 ? weight : prev?.weightKgKm ?? null,
            attributeOverrides: attrOverrides,
          });
        }
      }

      const promoted: Array<{
        id: string;
        materialNumber: string;
        variant: string;
        designation: string | null;
        items: Array<{
          position: string;
          rawMaterialCode: string | null;
          componentNo: string | null;
          componentDesignation: string | null;
          componentType: string | null;
          layerPart: string | null;
          elementCount: unknown;
        }>;
        seed: (typeof headerSeeds extends Map<string, infer V> ? V : never);
      }> = [];

      const rawCodesPool = await tx.rawMaterial.findMany({ select: { code: true } });
      const rawCodesSet = new Set(rawCodesPool.map((x) => x.code));

      for (const seed of headerSeeds.values()) {
        const matchingItems = itemSheets
          .flatMap((s) => s.rows)
          .filter(
            (r) =>
              r.status !== 'ERROR' &&
              String(r.normalized.materialNumber || '').trim() === seed.materialNumber &&
              (String(r.normalized.variant || '0').trim() || '0') === seed.variant
          );

        const bom = await tx.designBom.create({
          data: {
            importBatchId: batch.id,
            materialNumber: seed.materialNumber,
            sourceAltNo: seed.sourceAltNo,
            variant: seed.variant,
            designation: seed.designation,
            type: seed.type,
            status: 'PENDING_APPROVAL',
            itemCount: matchingItems.length,
            sourceInquiryLineId: lineId,
          },
        });

        const createdItems: typeof promoted[number]['items'] = [];
        if (matchingItems.length > 0) {
          for (const it of matchingItems) {
            const compNo = it.normalized.componentNo ? String(it.normalized.componentNo).trim() : null;
            const elem = it.normalized.elementCount != null ? new Prisma.Decimal(String(it.normalized.elementCount)) : null;
            const spool = it.normalized.drumSpoolCount != null ? new Prisma.Decimal(String(it.normalized.drumSpoolCount)) : null;
            const saved = await tx.designBomItem.create({
              data: {
                designBomId: bom.id,
                importBatchId: batch.id,
                position: String(it.normalized.position || createdItems.length + 1),
                componentNo: compNo,
                componentDesignation: (it.normalized.componentDesignation as string | null) ?? null,
                componentType: (it.normalized.componentType as string | null) ?? null,
                layerPart: (it.normalized.layerPart as string | null) ?? null,
                elementCount: elem,
                drumSpoolCount: spool,
                materialType: (it.normalized.materialType as string | null) ?? null,
                rawMaterialCode: compNo && rawCodesSet.has(compNo) ? compNo : null,
              },
            });
            createdItems.push({
              position: saved.position,
              rawMaterialCode: saved.rawMaterialCode,
              componentNo: saved.componentNo,
              componentDesignation: saved.componentDesignation,
              componentType: saved.componentType,
              layerPart: saved.layerPart,
              elementCount: saved.elementCount,
            });
          }
        }

        promoted.push({
          id: bom.id,
          materialNumber: bom.materialNumber,
          variant: bom.variant,
          designation: bom.designation,
          items: createdItems,
          seed,
        });
      }

      // Link the primary promoted DesignBom back to the inquiry line with a real similarity score + breakdown.
      const primary = promoted[0] ?? null;
      let linkedMatch: RequestCableMatchDto | null = null;
      if (primary) {
        const targetSpec = buildCableSpecFromInquiryLine({
          cableDescription: request.inquiryLine?.cableDescription ?? requestDescription ?? '',
          configurationPayload: request.inquiryLine?.configurationPayload ?? null,
          requestConfiguration: request.configuration,
        });
        const candidateSpec = buildCableSpecFromDesignBom({
          id: primary.id,
          materialNumber: primary.materialNumber,
          designation: primary.designation,
          variant: primary.variant,
          status: 'PENDING_APPROVAL',
          sourceInquiryLineId: lineId,
          items: primary.items,
          attributeOverrides: primary.seed.attributeOverrides,
          diameterMm: primary.seed.diameterMm,
          weightKgKm: primary.seed.weightKgKm,
        });
        const breakdown = buildMatchedFieldsBreakdown(targetSpec, candidateSpec);
        // A request without an inquiry line has no match row: the request's event below is the link, and no
        // match is returned (a made-up id would let the screen try to link or unlink a row that does not exist).
        const matchRow = lineId
          ? await (async () => {
              await tx.inquiryLineCableMatch.updateMany({
                where: { inquiryLineId: lineId, status: 'LINKED' },
                data: { status: 'SUGGESTED', linkedByUserId: null, linkedAt: null },
              });
              return tx.inquiryLineCableMatch.create({
                data: {
                  inquiryLineId: lineId,
                  source: 'DESIGN_BOM_IMPORT',
                  designBomId: primary.id,
                  cableMasterMaterialNumber: primary.materialNumber,
                  matchScore: breakdown.score,
                  matchedFields: breakdown as unknown as Prisma.InputJsonValue,
                  status: 'LINKED',
                  linkedByUserId: actor.id,
                  linkedAt: now,
                },
              });
            })()
          : null;
        await tx.technicalOfficeRequestEvent.create({
          data: {
            requestId: request.id,
            fromCanonicalStatus: request.canonicalStatus,
            toCanonicalStatus: request.canonicalStatus,
            fromDisplayStatus: request.displayStatus,
            toDisplayStatus: request.displayStatus,
            changedByUserId: actor.id,
            changedByUserName: actorName,
            notes: `Uploaded single-ticket workbook ${fileName} -> DesignBom ${primary.materialNumber}`,
            metadata: {
              action: 'ticket_upload',
              importBatchId: batch.id,
              designBomId: primary.id,
              materialNumber: primary.materialNumber,
              matchId: matchRow?.id ?? null,
              linkedToRequestOnly: !lineId,
            },
          },
        });
        if (matchRow) linkedMatch = {
          id: matchRow.id,
          inquiryLineId: matchRow.inquiryLineId,
          source: matchRow.source,
          designBomId: matchRow.designBomId,
          cableMasterMaterialNumber: matchRow.cableMasterMaterialNumber,
          materialNumber: primary.materialNumber,
          designation: primary.designation,
          variant: primary.variant,
          designBomStatus: 'PENDING_APPROVAL',
          matchScore: breakdown.score,
          matchPercent: breakdown.matchPercent,
          matchedFields: breakdown,
          status: matchRow.status,
          linkedByUserId: matchRow.linkedByUserId,
          linkedAt: matchRow.linkedAt ? matchRow.linkedAt.toISOString() : null,
          bomItemCount: primary.items.length,
          prefill: designBomToCustomCablePrefill({
            id: primary.id,
            materialNumber: primary.materialNumber,
            designation: primary.designation,
            variant: primary.variant,
            items: primary.items,
            attributeOverrides: primary.seed.attributeOverrides,
            diameterMm: primary.seed.diameterMm,
            weightKgKm: primary.seed.weightKgKm,
          }),
        };
      }

      return { batch, promoted, linkedMatch };
    });

    await appendServerAudit({
      actorId: actor.id,
      actorName,
      entity: 'DesignBom',
      entityId: dbOutcome.batch.batchNumber,
      action: 'SINGLE_TICKET_CABLE_UPLOADED',
      newValue: {
        requestNumber: request.requestNumber,
        inquiryLineId: lineId,
        designBomCount: dbOutcome.promoted.length,
        bypassedImportMakerChecker: true,
      },
      message: `Single-ticket upload ${fileName} promoted ${dbOutcome.promoted.length} DesignBom row(s) for ${request.requestNumber}`,
    });

    return {
      batch: {
        id: dbOutcome.batch.id,
        batchNumber: dbOutcome.batch.batchNumber,
        lifecycleStatus: dbOutcome.batch.lifecycleStatus || 'COMPLETED',
      },
      detectedTypes: [...new Set(stagedSheets.map((s) => s.dataType))],
      promotedDesignBoms: dbOutcome.promoted.map((p) => ({
        id: p.id,
        materialNumber: p.materialNumber,
        variant: p.variant,
        designation: p.designation,
        itemCount: p.items.length,
      })),
      linkedMatch: dbOutcome.linkedMatch,
      skippedErrorRows: errorRowsCount,
    };
  } finally {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
  }
}
