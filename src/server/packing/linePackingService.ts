import type { Prisma } from '@prisma/client';
import { cableAsOfVersion, lineCableVersionInfo } from '../cableVersions/cableVersionService';
import { isCoilType, isPackingKind, type CoilType, type PackingKind } from '../../domain/packing/packingTypes';
import type { ManualPackingRowInput } from '../../domain/packing/packingDistribution';
import type { RequestActor } from '../auth';
import { requireContentViewer, requireEngineer, loadWritableInquiry, recordTechnicalActivity } from '../quotationFlowTechnicalRepository';
import { QuotationFlowError } from '../quotationFlowService';
import { requirePrisma } from './packingAuth';
import { loadPackingCatalog } from './packingCatalogRepository';
import { CABLE_PACKING_SELECT, packingCableForLine, planForLine, viewFromPlan, PACKING_OFF, type LinePackingView } from './linePackingResolve';

/**
 * R13-7A: the Packing button of a cable line on the Technical Office page.
 * Off (the start): the line's drums behave exactly as before. On: the packing is distributed by the packing rules, or
 * chosen by hand from the list of drums and packings (a line may mix them). Only the Technical Office engineer who holds
 * the quotation (or a manager) changes it; everyone who may open the technical page reads it. No price is involved.
 */

const fail = (message: string): never => {
  throw new QuotationFlowError(message, 'VALIDATION_FAILED');
};

async function loadLine(inquiryId: string, lineId: string) {
  const prisma = requirePrisma();
  const line = await prisma.commercialInquiryLine.findFirst({
    where: { id: lineId, inquiry: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] } },
    select: { id: true, inquiryId: true, lineNumber: true, materialNumber: true, cableVersionId: true, configurationPayload: true, packingEnabled: true, packingPlan: true, requestedLengthMeters: true, cuttingLengthMeters: true },
  });
  if (!line) throw new QuotationFlowError('That cable line is not on this quotation.', 'NOT_FOUND');
  return line;
}

/** Checks the rows the engineer chose: every reel must exist, a coil must have its coil type, a count is a whole number. */
async function checkedManualRows(raw: unknown): Promise<ManualPackingRowInput[]> {
  if (!Array.isArray(raw)) return fail('Packing rows must be a list.');
  const prisma = requirePrisma();
  const rows: ManualPackingRowInput[] = [];
  const several = raw.length > 1;
  for (const [i, r] of raw.entries()) {
    const at = `Packing row ${i + 1}`;
    const row = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    if (!isPackingKind(row.packingKind)) return fail(`${at}: the packing type must be DRUM or COIL.`);
    const kind = row.packingKind as PackingKind;
    const code = typeof row.code === 'string' ? row.code.trim() : '';
    if (!code) return fail(`${at}: choose a ${kind === 'DRUM' ? 'drum' : 'spool or coil'}.`);
    const pieces = row.pieces === undefined || row.pieces === null || row.pieces === '' ? null : Number(row.pieces);
    if (pieces !== null && (!Number.isInteger(pieces) || pieces <= 0)) return fail(`${at}: the number of pieces must be a whole number above zero.`);
    // One coil row may take the whole ordered length; with several rows each coil row says how many pieces it holds (the length is never counted twice).
    if (several && kind === 'COIL' && pieces === null) return fail(`${at}: when the packing has more than one row, say how many pieces this spool or coil row holds.`);
    const pieceLength = row.pieceLengthM === undefined || row.pieceLengthM === null || row.pieceLengthM === '' ? null : Number(row.pieceLengthM);
    if (pieceLength !== null && !(Number.isFinite(pieceLength) && pieceLength > 0)) return fail(`${at}: the piece length must be a number above zero.`);
    if (kind === 'DRUM') {
      const drum = await prisma.drumMaster.findUnique({ where: { drumCode: code }, select: { drumCode: true, drumType: true } });
      if (!drum) return fail(`${at}: the drum ${code} is not in the Drum Master.`);
      rows.push({ packingKind: 'DRUM', coilType: null, code, label: `Drum ${code}`, pieceLengthM: pieceLength, pieces });
      continue;
    }
    const item = await prisma.packingItem.findUnique({ where: { code } });
    if (!item || (item.validTo && item.validTo.getTime() <= Date.now())) return fail(`${at}: the spool or coil ${code} is not in the packing list.`);
    const given = typeof row.coilType === 'string' && row.coilType ? row.coilType : null;
    if (given !== null && !isCoilType(given)) return fail(`${at}: unknown coil type ${given}.`);
    if (given !== null && given !== item.itemType) return fail(`${at}: ${code} is a ${item.itemType.toLowerCase().replace(/_/g, ' ')}, not a ${given.toLowerCase().replace(/_/g, ' ')}.`);
    rows.push({ packingKind: 'COIL', coilType: item.itemType as CoilType, code, label: item.label, pieceLengthM: pieceLength, pieces });
  }
  return rows;
}

/** Turns a line's Packing on or off, with the automatic distribution or the engineer's own rows. Returns the line's packing. */
export async function setTechnicalLinePacking(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor): Promise<LinePackingView> {
  requireEngineer(actor);
  await loadWritableInquiry(inquiryId, actor);
  const line = await loadLine(inquiryId, lineId);
  if (typeof body.enabled !== 'boolean') return fail('Say whether Packing is on or off.');
  const prisma = requirePrisma();

  if (body.enabled === false) {
    await prisma.commercialInquiryLine.update({ where: { id: line.id }, data: { packingEnabled: false, packingType: null, coilType: null, reelCode: null, packingPlan: null as unknown as Prisma.InputJsonValue | undefined } });
    await recordTechnicalActivity(line.inquiryId, actor, 'PACKING_OFF', `Packing turned off for cable ${line.lineNumber}.`);
    return PACKING_OFF;
  }

  const rows = body.rows === undefined || body.rows === null ? [] : await checkedManualRows(body.rows);
  const stored = rows.length ? { source: 'MANUAL' as const, rows } : { source: 'AUTO' as const };
  const [catalog, cableRow] = await Promise.all([
    loadPackingCatalog(prisma),
    line.materialNumber ? prisma.cableMaster.findUnique({ where: { materialNumber: line.materialNumber }, select: CABLE_PACKING_SELECT }) : Promise.resolve(null),
  ]);
  const plan = planForLine({ id: line.id, packingEnabled: true, packingPlan: stored, requestedLengthMeters: line.requestedLengthMeters, cuttingLengthMeters: line.cuttingLengthMeters, cable: packingCableForLine(line, cableAsOfVersion(cableRow ?? undefined, (await lineCableVersionInfo([line], prisma)).get(line.id)) ?? null) }, catalog, new Date());
  // A pallet that would be overloaded is refused; a missing weight, price or rule never is.
  if (plan.refusals.length) throw new QuotationFlowError(plan.refusals.join(' '), 'VALIDATION_FAILED');
  const view = viewFromPlan(plan);
  await prisma.commercialInquiryLine.update({
    where: { id: line.id },
    data: {
      packingEnabled: true,
      packingType: view.packingType,
      coilType: view.coilType,
      reelCode: view.reelCode,
      packingPlan: stored as unknown as Prisma.InputJsonValue,
    },
  });
  await recordTechnicalActivity(
    line.inquiryId,
    actor,
    'PACKING_ON',
    `Packing ${rows.length ? 'chosen by hand' : 'distributed automatically'} for cable ${line.lineNumber}${view.reelCode ? `: ${view.reelCode}` : ''}.`
  );
  return view;
}

/** The list the engineer chooses from by hand: the drums and the packings, grouped. No price. */
export async function listLinePackingChoices(inquiryId: string, lineId: string, actor: RequestActor) {
  await requireContentViewer(actor, inquiryId);
  await loadLine(inquiryId, lineId);
  const prisma = requirePrisma();
  const [drums, items] = await Promise.all([
    prisma.drumMaster.findMany({ select: { drumCode: true, drumType: true, description: true }, orderBy: { drumCode: 'asc' } }),
    prisma.packingItem.findMany({ where: { OR: [{ validTo: null }, { validTo: { gt: new Date() } }] }, orderBy: [{ itemType: 'asc' }, { code: 'asc' }] }),
  ]);
  return {
    drums: drums.map((d) => ({ code: d.drumCode, type: d.drumType, description: d.description })),
    packings: items.map((i) => ({ code: i.code, coilType: i.itemType as CoilType, label: i.label, outerDiameterMm: Number(i.outerDiameterMm), heightMm: Number(i.heightMm) })),
  };
}
