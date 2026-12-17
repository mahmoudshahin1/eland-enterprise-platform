/**
 * The Technical Office container study stamp, kept in the inquiry's metadata. The study is built in the
 * browser (the Eland way, with the fixed container sizes); the stamp records when the engineer looked at
 * it, what the drums were then (the fingerprint) and the plan they saw: the container type and how many.
 */

import { createHash } from 'node:crypto';
import { parseInquiryDrumSchedule } from '../domain/inquiryDrumSchedule';

/** Where the Technical Office keeps the container study stamp in the inquiry's metadata. */
export const CONTAINER_STUDY_STAMP_KEY = 'technicalOfficeContainerStudy';

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * What the container study depends on: each cable, its length and its drums. When this changes after
 * the containers were calculated, the result is out of date. Line numbers are left out on purpose: moving
 * a cable up or down the list does not change what goes in the containers.
 */
export function technicalDrumFingerprint(
  lines: Array<{ id: string; materialNumber: string | null; requestedLengthMeters: unknown; drumSchedule: unknown }>
): string {
  const parts = [...lines]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((l) => {
      const schedule = parseInquiryDrumSchedule(l.drumSchedule);
      const rows = (schedule?.rows ?? []).map((r) => `${r.drumCode}x${Number(r.noOfDrums)}@${Number(r.cuttingLengthM)}`).join(',');
      return `${l.id}|${l.materialNumber ?? ''}|${num(l.requestedLengthMeters) ?? ''}|${rows}`;
    });
  return createHash('sha1').update(parts.join(';')).digest('hex');
}

/** The plan the engineer saw: the container type and how many of it. No freight or prices. */
export interface ContainerStudyPlan {
  containerTypeCode: string;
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
}

/** Checks the plan the page sends with the stamp; anything else is dropped. */
export function parseContainerStudyPlan(raw: unknown): ContainerStudyPlan | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const p = raw as Record<string, unknown>;
  const code = typeof p.containerTypeCode === 'string' ? p.containerTypeCode.trim().slice(0, 20) : '';
  const containers = Number(p.containers);
  if (!code || !Number.isInteger(containers) || containers < 0 || containers > 1000) return null;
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
  };
}
