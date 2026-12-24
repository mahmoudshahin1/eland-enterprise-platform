/**
 * R13-14.3: which approved TDS counts for a quotation line. Pure: no database.
 *
 * Only the CURRENT approved TDS of the line's OWN cable version counts, not the cable's newest one. A line with no version uses the
 * cable's current version. When in doubt (no cable, a version of another cable) nothing counts.
 */

export interface TdsCableVersion {
  id: string;
  cableMaterialNumber: string;
  versionNo: number;
  /** Null = the cable's current version. */
  validTo: Date | null;
}

export interface CurrentCableTds {
  cableMaterialNumber: string;
  cableVersionId: string;
}

export interface LineCable {
  materialNumber: string | null;
  cableVersionId: string | null;
}

export interface LineTdsChoice<T> {
  /** The approved TDS that covers the line, or null. */
  tds: T | null;
  /** The version the line uses; null when it cannot be told. */
  lineVersionNo: number | null;
  /** When the line is not covered: the newest other version of its cable that has an approved TDS. */
  otherVersionNo: number | null;
}

/** `current` holds only CURRENT approved TDS rows. */
export function approvedTdsOfLine<T extends CurrentCableTds>(line: LineCable, versions: readonly TdsCableVersion[], current: readonly T[]): LineTdsChoice<T> {
  const none = { tds: null, lineVersionNo: null, otherVersionNo: null };
  if (!line.materialNumber) return none;
  const ofCable = versions.filter((v) => v.cableMaterialNumber === line.materialNumber);
  const used = line.cableVersionId ? ofCable.find((v) => v.id === line.cableVersionId) : ofCable.find((v) => v.validTo === null);
  if (!used) return none;
  const approved = current.filter((t) => t.cableMaterialNumber === line.materialNumber);
  const tds = approved.find((t) => t.cableVersionId === used.id) ?? null;
  if (tds) return { tds, lineVersionNo: used.versionNo, otherVersionNo: null };
  const others = approved.flatMap((t) => ofCable.filter((v) => v.id === t.cableVersionId).map((v) => v.versionNo));
  return { tds: null, lineVersionNo: used.versionNo, otherVersionNo: others.length ? Math.max(...others) : null };
}

/** Why an approved TDS of the cable does not cover the line, or null when there is nothing to say. */
export function approvedTdsOtherVersionNote(choice: { lineVersionNo: number | null; otherVersionNo: number | null }): string | null {
  if (choice.otherVersionNo === null || choice.lineVersionNo === null) return null;
  return `Approved TDS is for version ${choice.otherVersionNo}; this line uses version ${choice.lineVersionNo}`;
}
