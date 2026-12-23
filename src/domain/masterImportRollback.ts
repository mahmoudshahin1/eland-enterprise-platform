/** What a rollback of a master data import did not undo, and what the Master Data screen says about it. */

export interface KeptBomVersion {
  materialNumber: string;
  bomVersionNo: number;
}

/**
 * The message after a rollback, or null when it undid everything. A legacy BOM import gives a cable that already has a BOM the next BOM
 * version (never an edit in place), which a rollback does not take back: those cables are listed.
 */
export function rollbackNotice(outcome: { conflicts: readonly unknown[]; keptBomVersions?: readonly KeptBomVersion[] }): string | null {
  const protectedEdits = outcome.conflicts.length;
  const kept = outcome.keptBomVersions ?? [];
  if (!protectedEdits && !kept.length) return null;
  const done = protectedEdits ? `Rollback completed with ${protectedEdits} protected later edit(s).` : 'Rollback completed.';
  if (!kept.length) return done;
  const cables = kept.map((k) => `${k.materialNumber} (BOM version ${k.bomVersionNo})`).join(', ');
  return `${done} These cables already had a BOM, so they stay on the imported BOM version: ${cables}.`;
}
