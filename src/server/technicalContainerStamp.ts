/**
 * The Technical Office container study stamp, kept in the inquiry's metadata. The study is built in the
 * browser (the Eland way, with the fixed container sizes); the stamp records when the engineer looked at
 * it, what the drums were then (the fingerprint) and the plan they saw: the container type and how many.
 */

import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { cableAsOfVersion, lineCableVersionInfo } from './cableVersions/cableVersionService';
import { parseInquiryDrumSchedule } from '../domain/inquiryDrumSchedule';
import { technicalLineEngineering } from '../domain/technicalOfficeLine';
import { resolveLineLagging, type QuotationLagging } from '../domain/lagging/laggingChoice';
import { readLineLaggingState, readQuotationLaggingMode } from '../domain/lagging/laggingStorage';
import type { CertifiedContainerResult } from '../domain/energyaCertifiedContainerStudyEngine';
import { parseContainerPlanRecord, type ContainerPlanRecord } from '../domain/containerStudy/containerPlanRecord';

/** Where the Technical Office keeps the container study stamp in the inquiry's metadata. */
export const CONTAINER_STUDY_STAMP_KEY = 'technicalOfficeContainerStudy';

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** One cable line as the container study sees it: the cable, its length, its drums, its diameter and weight. */
export interface FingerprintLine {
  id: string;
  materialNumber: string | null;
  requestedLengthMeters: unknown;
  drumSchedule: unknown;
  /** Diameter and weight as technicalLineEngineering gives them (the Cable Master's, the line's own, or the estimate). */
  diameterMm: number | null;
  weightKgPerKm: number | null;
  /** R13-7B: the drum rows that are lagged now (a lagged drum weighs and measures more, so the study must be redone when this changes). */
  laggedRowKeys?: string;
}

/**
 * What the container study depends on: each cable, its length, its drums, and the cable's diameter and
 * weight (a custom cable's specs can change while the cable stays the same). When this changes after the
 * containers were calculated, the result is out of date. Line numbers are left out on purpose: moving a
 * cable up or down the list does not change what goes in the containers.
 */
export function technicalDrumFingerprint(lines: FingerprintLine[]): string {
  const parts = [...lines]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((l) => {
      const schedule = parseInquiryDrumSchedule(l.drumSchedule);
      const rows = (schedule?.rows ?? []).map((r) => `${r.drumCode}x${Number(r.noOfDrums)}@${Number(r.cuttingLengthM)}`).join(',');
      // No lagged row adds nothing, so a quotation without lagging keeps the fingerprint it always had.
      return `${l.id}|${l.materialNumber ?? ''}|${num(l.requestedLengthMeters) ?? ''}|d${num(l.diameterMm) ?? ''}|w${num(l.weightKgPerKm) ?? ''}|${rows}${l.laggedRowKeys ? `|g${l.laggedRowKeys}` : ''}`;
    });
  return createHash('sha1').update(parts.join(';')).digest('hex');
}

/** A stored line with the cable's figures (as the line sees the cable), turned into what the fingerprint reads. */
export function fingerprintLine(
  line: { id: string; materialNumber: string | null; requestedLengthMeters: unknown; drumSchedule: unknown; configurationPayload?: unknown; cableDescription?: string | null },
  master: { diameter?: unknown; weight?: unknown } | null | undefined,
  quotationLagging: QuotationLagging = 'OFF'
): FingerprintLine {
  const engineering = technicalLineEngineering({
    masterDiameterMm: master?.diameter,
    masterWeightKgPerKm: master?.weight,
    configurationPayload: line.configurationPayload,
    description: line.cableDescription ?? null,
  });
  return {
    id: line.id,
    materialNumber: line.materialNumber,
    requestedLengthMeters: line.requestedLengthMeters,
    drumSchedule: line.drumSchedule,
    diameterMm: engineering.diameterMm,
    weightKgPerKm: engineering.weightKgPerKm,
    laggedRowKeys: laggedRowKeysOf(line, quotationLagging),
  };
}

function laggedRowKeysOf(line: { drumSchedule: unknown; configurationPayload?: unknown }, quotation: QuotationLagging): string {
  const rows = (parseInquiryDrumSchedule(line.drumSchedule)?.rows ?? []).map((r) => ({ drumCode: r.drumCode, cuttingLengthM: Number(r.cuttingLengthM) }));
  if (!rows.length) return '';
  const state = readLineLaggingState(line.configurationPayload);
  return resolveLineLagging({ quotation, lineChoice: state.choice, drumChoices: state.drumChoices, rows })
    .rows.filter((r) => r.lagged)
    .map((r) => r.key)
    .join(',');
}

/**
 * Loads one version's lines ready for the fingerprint. R13-10A: each line is measured with the cable version it was made with (as the
 * Technical Office page shows it), so a later change of the cable does not put a saved study of that line out of date.
 */
export async function loadFingerprintLines(prisma: PrismaClient, inquiryId: string): Promise<FingerprintLine[]> {
  const [lines, header] = await Promise.all([
    prisma.commercialInquiryLine.findMany({
      where: { inquiryId },
      select: { id: true, materialNumber: true, cableVersionId: true, requestedLengthMeters: true, drumSchedule: true, configurationPayload: true, cableDescription: true },
    }),
    prisma.commercialInquiry.findUnique({ where: { id: inquiryId }, select: { commercialMetadata: true } }),
  ]);
  const quotationLagging = readQuotationLaggingMode(header?.commercialMetadata);
  const materials = [...new Set(lines.map((l) => l.materialNumber).filter((v): v is string => Boolean(v)))];
  const cables = materials.length
    ? await prisma.cableMaster.findMany({ where: { materialNumber: { in: materials } }, select: { materialNumber: true, diameter: true, weight: true } })
    : [];
  const byMaterial = new Map(cables.map((c) => [c.materialNumber, c]));
  const versions = await lineCableVersionInfo(lines, prisma);
  return lines.map((l) => fingerprintLine(l, l.materialNumber ? cableAsOfVersion(byMaterial.get(l.materialNumber), versions.get(l.id)) : null, quotationLagging));
}

/** The container types the container engine plans with (its typeCodeKey), the same four the page offers. */
export type ContainerTypeCode = CertifiedContainerResult['typeCodeKey'];
export const CONTAINER_TYPE_CODES: readonly ContainerTypeCode[] = ['20STD', '40STD', '40HQ', '40OT'];

/** The plan the engineer saw: the container type and how many of it. No freight or prices. */
export interface ContainerStudyPlan {
  /** For a plan with several types: the type with the most containers. */
  containerTypeCode: ContainerTypeCode;
  containers: number;
  /** True when the engineer picked the type; false when it is the study's own best type. */
  selected: boolean;
}

export interface ContainerStudyStamp {
  inquiryId: string;
  fingerprint: string;
  calculatedAt: string;
  calculatedBy: string | null;
  plan: ContainerStudyPlan | null;
  /**
   * R13-8A: the verified record of the plan (stamp version 2). Null = a plan saved before this step, shown as
   * "Legacy plan, not verified".
   */
  record?: ContainerPlanRecord | null;
}

/**
 * True when the saved plan is out of date: the drums of the quotation changed (the fingerprint), or the Drum Master values the plan was
 * worked out from changed (the hash saved with a verified plan). A plan saved without the hash is judged by the drums alone.
 */
export function stampIsStale(stamp: Pick<ContainerStudyStamp, 'fingerprint' | 'record'>, fingerprint: string, currentContainerInputsHash: string | null): boolean {
  if (stamp.fingerprint !== fingerprint) return true;
  const saved = stamp.record?.inputsHash;
  return Boolean(saved) && currentContainerInputsHash !== null && saved !== currentContainerInputsHash;
}

/** Checks the plan the page sends with the stamp; anything else is dropped. */
export function parseContainerStudyPlan(raw: unknown): ContainerStudyPlan | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const p = raw as Record<string, unknown>;
  const code = CONTAINER_TYPE_CODES.find((c) => c === p.containerTypeCode);
  const containers = Number(p.containers);
  // A plan always holds at least one container; an empty study records no plan.
  if (!code || typeof p.containers !== 'number' || !Number.isInteger(containers) || containers < 1 || containers > 1000) return null;
  return { containerTypeCode: code, containers, selected: p.selected === true };
}

export function readContainerStudyStamp(metadata: unknown, inquiryId: string): ContainerStudyStamp | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const raw = (metadata as Record<string, unknown>)[CONTAINER_STUDY_STAMP_KEY];
  if (!raw || typeof raw !== 'object') return null;
  const stamp = raw as Partial<ContainerStudyStamp>;
  // A new version copies the metadata; its stamp belongs to the version it was made on.
  if (stamp.inquiryId !== inquiryId || typeof stamp.fingerprint !== 'string' || typeof stamp.calculatedAt !== 'string') return null;
  return {
    inquiryId,
    fingerprint: stamp.fingerprint,
    calculatedAt: stamp.calculatedAt,
    calculatedBy: stamp.calculatedBy ?? null,
    plan: parseContainerStudyPlan(stamp.plan),
    record: parseContainerPlanRecord((raw as Record<string, unknown>).record),
  };
}
