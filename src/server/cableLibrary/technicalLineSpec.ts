/**
 * Cable specs on a Technical Office quotation line: what the technical view shows for a custom cable, the
 * diameter and weight the drum suggestion reads, and the write that stores specs on a line just added.
 */
import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { cableVoltageLabel, cleanCableParams, type CableParams } from '../../domain/cableLibrary/cableParameters';
import { readLineCableSpec, writeLineCableSpec, type LineCableSpec, type LineSpecOrigin } from '../../domain/cableLibrary/lineCableSpec';

export interface TechnicalLineSpecView {
  /** The specs kept on the line (custom cables), or null. */
  spec: { params: CableParams; origin: LineSpecOrigin; fileName: string | null } | null;
  voltage?: string;
  conductorMaterial?: string;
  size?: string;
  cores?: string;
  diameterMm?: number;
  weightKgPerKm?: number;
  /** The colour coding set on the line (any cable); it wins over the Cable Master's colours. */
  colorCoding?: string;
}

/**
 * Fields spread over a technical line. A Cable Master cable keeps the Cable Master's values (only a colour
 * coding set on the line replaces its colours); a custom cable shows the specs on its line, which fill the
 * columns that would otherwise stay empty.
 */
export function technicalLineSpecView(
  materialNumber: string | null,
  configurationPayload: unknown,
  master: { diameterMm: number | null; weightKgPerKm: number | null }
): TechnicalLineSpecView {
  const spec = readLineCableSpec(configurationPayload);
  if (!spec) return { spec: null };
  const view: TechnicalLineSpecView = { spec: { params: spec.params, origin: spec.origin, fileName: spec.fileName ?? null } };
  // Colour coding is in no description and in few Cable Master rows: the engineer may set it on any line.
  if (spec.params.colour) view.colorCoding = spec.params.colour;
  if (materialNumber) return view;
  const p = spec.params;
  if (p.voltage) view.voltage = cableVoltageLabel(p.voltage);
  if (p.conductor) view.conductorMaterial = p.conductor === 'CU' ? 'Cu' : p.conductor === 'AL' ? 'Al' : p.conductor;
  if (p.sizeMm2) view.size = `${p.sizeMm2}${p.screenMm2 ? `/${p.screenMm2}` : ''}`;
  if (p.cores) view.cores = String(p.cores);
  if (p.outerDiameterMm && master.diameterMm == null) view.diameterMm = p.outerDiameterMm;
  if (p.approxWeightKgKm && master.weightKgPerKm == null) view.weightKgPerKm = p.approxWeightKgKm;
  return view;
}

/** Diameter and weight of a custom cable for the drum suggestion, when both are on its line. */
export function lineDiameterAndWeight(configurationPayload: unknown): { diameterMm: number; weightKgKm: number } | null {
  const spec = readLineCableSpec(configurationPayload);
  const d = spec?.params.outerDiameterMm;
  const w = spec?.params.approxWeightKgKm;
  return d && w ? { diameterMm: d, weightKgKm: w } : null;
}

function tolerance(value: unknown): number | null | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    throw Object.assign(new Error('The tolerance must be a number from 0 to 100 %.'), { code: 'VALIDATION_FAILED' });
  }
  return n;
}

/** Checks the tolerance before the line is added, so a bad value never leaves a half-added cable. */
export function assertAddedLineSpec(body: Record<string, unknown>): void {
  tolerance(body.tolerancePercent);
}

/**
 * After Add cable: the specs (`body.spec`) and the tolerance (`body.tolerancePercent`) go on the new line.
 * The line was just created by the engineer, so it is written directly (no Technical Office request is opened).
 */
export async function writeAddedLineSpec(lineId: string, body: Record<string, unknown>, actor: RequestActor, fileName: string | null): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  const tol = tolerance(body.tolerancePercent);
  const params = cleanCableParams(body.spec);
  const origin: LineSpecOrigin = body.specOrigin === 'MATCH' ? 'MATCH' : body.source === 'PARAMETERS' ? 'PARAMETERS' : fileName ? 'DESIGN_FILE' : 'MANUAL';
  const data: Prisma.CommercialInquiryLineUpdateInput = {};
  if (tol !== undefined) data.cableTolerancePercent = tol;
  if (Object.keys(params).length > 0) {
    const line = await prisma.commercialInquiryLine.findUnique({ where: { id: lineId }, select: { configurationPayload: true } });
    const matchedFrom = body.matchedFrom && typeof body.matchedFrom === 'object' ? (body.matchedFrom as LineCableSpec['matchedFrom']) : null;
    data.configurationPayload = writeLineCableSpec(line?.configurationPayload, {
      params,
      origin,
      fileName,
      matchedFrom,
      updatedBy: actor.name || actor.email || null,
    }) as Prisma.InputJsonValue;
  }
  if (Object.keys(data).length > 0) await prisma.commercialInquiryLine.update({ where: { id: lineId }, data });
}
