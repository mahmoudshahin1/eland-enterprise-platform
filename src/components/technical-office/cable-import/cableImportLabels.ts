/** The words the cable import screen uses for states and fields. */
import type { CableImportBatchView, CableImportDecisionResult, ImportedCablesBatch, QuotationCableWaiting } from '../../../services/cableImportApiService';

export const STATUS_LABEL: Record<string, string> = {
  PENDING_APPROVAL: 'Waiting for approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  APPROVED_APPLIED: 'Approved: applied (new cable or new cable version)',
  APPROVED_NOT_APPLIED: 'Approved: waiting to be applied as a new cable version',
};

export const FIELD_NAMES: Record<string, string> = { description: 'Designation', family: 'Family', voltage: 'Voltage', conductor: 'Conductor', conductorSize: 'Size', cores: 'Cores', insulation: 'Insulation', screen: 'Screen', armour: 'Armour', sheath: 'Sheath', standard: 'Standard', diameter: 'Outer diameter', weight: 'Weight' };

const counted = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);

/** R13-14.6: "3 cables, 5 drums, 2 cable drum lists" (what is zero is left out). */
export const importCounts = (cables: number, drums: number, lists: number): string =>
  [...counted(cables, 'cable', 'cables'), ...counted(drums, 'drum', 'drums'), ...counted(lists, 'cable drum list', 'cable drum lists')].join(', ');

/** What an upload staged, as the first sentence of the notice. */
export function stagedSentence(r: { fileName: string; rows: number; existingMaterials: number; drums?: number; cableDrumLists?: number }): string {
  const drums = r.drums ?? 0;
  const lists = r.cableDrumLists ?? 0;
  const what = drums || lists ? importCounts(r.rows, drums, lists) : `${r.rows} cable${r.rows === 1 ? '' : 's'}`;
  return `${r.fileName}: ${what} staged${r.existingMaterials ? ` (${r.existingMaterials} already in the Cable Master)` : ''}.`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What an approval or a rejection did, as the notice says it. */
export function decidedSentence(decision: 'APPROVE' | 'REJECT', r: CableImportDecisionResult): string {
  const tds = r.tdsFiles ? ` ${r.tdsFiles} TDS file${r.tdsFiles === 1 ? '' : 's'} ${decision === 'APPROVE' ? 'approved' : 'rejected'} with them.` : '';
  if (decision === 'REJECT') return `Rejected ${plural(r.rejected + (r.rejectedDrumRows ?? 0) + (r.rejectedCableDrumLists ?? 0), 'row', 'rows')}.` + tds;
  // A version number of null: the file changed nothing on that cable.
  const versioned = (r.versioned ?? []).filter((v) => v.versionNo != null).length;
  const same = (r.versioned ?? []).length - versioned;
  const created = r.drumsCreated?.length ?? 0;
  const updated = r.drumsUpdated?.length ?? 0;
  const lists = r.cableDrumLists?.length ?? 0;
  const drums = [
    ...(r.drumRows ? [`Drum Master: ${plural(created, 'drum', 'drums')} added, ${updated} changed.`] : []),
    ...(lists ? [`Drum list approved for ${plural(lists, 'cable', 'cables')}.`] : []),
  ].join(' ');
  // A decision on drums alone says nothing about cables.
  const cables = r.approved || !drums ? `Approved: ${plural(r.createdCables.length, 'new cable', 'new cables')} created${versioned ? `, ${plural(versioned, 'existing cable', 'existing cables')} got a new version` : ''}${same ? `, ${plural(same, 'cable was', 'cables were')} already the same in the Cable Master and did not change` : ''}.` : 'Approved.';
  const materials = r.newMaterials?.length ? ` ${plural(r.newMaterials.length, 'new material', 'new materials')} added without a price: ${r.newMaterials.join(', ')}.` : '';
  const corrected = r.corrected?.length ? ` The corrected BOM is the next version of ${r.corrected.map((c) => `${c.materialNumber} (version ${c.versionNo})`).join(', ')}.` : '';
  return `${cables}${corrected}${drums ? ` ${drums}` : ''}${tds}${materials}`;
}

/** What waits in the queue, each cable once: what the reader decides, or everything for who decides none. */
export function queueWords(batches: CableImportBatchView[], built: QuotationCableWaiting[], imported: ImportedCablesBatch[] = []): string {
  const numbers = (mine: boolean) => new Set([
    ...batches.filter((b) => !mine || b.canDecide).flatMap((b) => b.rows.filter((r) => r.status === 'PENDING_APPROVAL').map((r) => r.materialNumber.toUpperCase())),
    ...imported.filter((b) => !mine || b.canDecide).flatMap((b) => b.cables.map((c) => c.materialNumber.toUpperCase())),
    ...built.filter((c) => !mine || c.canDecide).map((c) => c.materialNumber.toUpperCase()),
  ]).size;
  const mine = numbers(true);
  const all = numbers(false);
  return mine ? `${plural(mine, 'cable waits', 'cables wait')} for your decision` : all ? `${plural(all, 'cable waits', 'cables wait')}` : 'Nothing waits';
}

/** The quiet link-like button of the queue. */
export const QUIET_LINK = 'text-brand-500 hover:underline';
