/**
 * R13-14.6: what an approval does with the drum rows and the cable drum lists of a cable import, inside the decision's transaction, after
 * the cables. Drums are written by the Drum Master's own rules (writeDrumExcelRowTx); a list replaces the cable's approved list, which is
 * kept as superseded. No price is read or written.
 */
import { Prisma, type CableImportCableDrumRow, type CableImportDrumRow } from '@prisma/client';
import { issue } from '../../platform/errors/domainError';
import { classifyImportDrums, groupByCable } from '../../domain/cableLibrary/importDrumSheets';
import { cableNotYetMessage, drumNotYetMessage, drumRowBlockers } from '../../domain/cableLibrary/importDrumReview';
import { writeDrumExcelRowTx } from '../drumMasterWriteRepository';
import { IMPORT_BATCH_PREFIX } from './cableImportApply';
import { drumLiveState, drumMasterOf, listDependencyRefusals, type DrumBatchRows } from './cableImportDrumState';
import { masterNumbersOf, stagedValuesOf } from './cableImportLive';

type Tx = Prisma.TransactionClient;

export interface DrumApprover {
  id: string | null;
  name: string | null;
}

/** The drums these rows touch are locked, always in the same order, so nobody changes them until the decision is done. */
export async function lockDrums(tx: Tx, codes: readonly string[]): Promise<void> {
  const wanted = [...new Set(codes.map((c) => c.toUpperCase()))];
  if (wanted.length === 0) return;
  await tx.$queryRaw`SELECT "drumCode" FROM "DrumMaster" WHERE upper("drumCode") IN (${Prisma.join(wanted)}) ORDER BY "drumCode" FOR NO KEY UPDATE`;
}

/**
 * Why these waiting rows cannot be approved together, in the review's words, before anything is written. `cableRows` are the material
 * numbers of the cable rows approved in the same decision: a list may name a cable or a drum that the decision itself brings, or rest on
 * a change the decision itself approves. `batch` is the whole import.
 */
export async function drumApprovalRefusals(tx: Tx, batch: DrumBatchRows, drumRows: readonly CableImportDrumRow[], listRows: CableImportCableDrumRow[], cableRows: readonly string[]): Promise<string[]> {
  if (drumRows.length === 0 && listRows.length === 0) return [];
  const live = await drumLiveState(tx, [batch]);
  const master = live.master;
  const refused = drumRows.flatMap((r) =>
    drumRowBlockers({ drumCode: r.drumCode, existingDrum: r.existingDrum, values: stagedValuesOf(r.params) }, master.get(r.drumCode)).map((why) => `Drum row ${r.sheetRow} (${r.drumCode}) cannot be approved: ${why}`)
  );
  const cables = await masterNumbersOf(tx, [...new Set(listRows.map((r) => r.materialNumber))]);
  const brought = new Set(cableRows.map((m) => m.toUpperCase()));
  const drums = new Set(drumRows.map((r) => r.drumCode.toUpperCase()));
  for (const rows of groupByCable(listRows).values()) {
    const material = rows[0].materialNumber;
    const why = [
      ...(cables.has(material.toUpperCase()) || brought.has(material.toUpperCase()) ? [] : [cableNotYetMessage(material)]),
      ...[...new Set(rows.map((r) => r.drumCode))].filter((code) => !master.get(code) && !drums.has(code.toUpperCase())).map(drumNotYetMessage),
    ];
    refused.push(...why.map((w) => `The drum list of ${material} cannot be approved: ${w}`));
  }
  return [...refused, ...listDependencyRefusals(batch, live, listRows, cableRows, drumRows.map((r) => r.drumCode))];
}

/** Writes the new and changed drums of the approved rows. An unchanged one writes nothing. Returns the codes written. */
export async function approveDrumRows(tx: Tx, rows: readonly CableImportDrumRow[], batch: { id: string; fileName: string }, approver: DrumApprover) {
  const out = { created: [] as string[], updated: [] as string[], records: [] as Array<{ action: 'CREATE' | 'UPDATE'; drum: unknown; drumCode: string }> };
  if (rows.length === 0) return out;
  const before = await tx.drumMaster.findMany();
  const master = await drumMasterOf(tx);
  for (const staged of [...rows].sort((a, b) => a.sheetRow - b.sheetRow)) {
    // Against the drum this code means, as the review compared it.
    const current = master.get(staged.drumCode);
    const [row] = classifyImportDrums([{ sheetRow: staged.sheetRow, values: stagedValuesOf(staged.params) }], current ? [current] : [], `${IMPORT_BATCH_PREFIX}${batch.id}`);
    if (row.status === 'ERROR') throw issue('CONFLICT', `Nothing was approved. Drum row ${row.rowNumber} (${row.drumCode}) cannot be approved: ${row.errors.map((e) => e.message).join(' ')}`);
    if (row.status === 'UNCHANGED') continue;
    const written = await writeDrumExcelRowTx(tx, row, before.find((d) => d.drumCode === row.uploaded!.drumCode), approver, `from the cable import ${batch.fileName}, approved by ${approver.name ?? 'a Technical Office manager'}`);
    (row.status === 'NEW' ? out.created : out.updated).push(written.drumCode);
    out.records.push({ action: row.status === 'NEW' ? 'CREATE' : 'UPDATE', drum: written, drumCode: written.drumCode });
  }
  return out;
}

/**
 * Each cable's rows replace its approved drum list; the earlier list is kept, superseded. Runs after the cables and drums of the same
 * decision are written. Returns the cables whose list was written.
 */
export async function approveCableDrumLists(tx: Tx, rows: readonly CableImportCableDrumRow[], batch: { id: string; uploadedByUserId: string; uploadedByName: string | null }, approver: DrumApprover, at: Date): Promise<string[]> {
  if (rows.length === 0) return [];
  const cables = await masterNumbersOf(tx, [...new Set(rows.map((r) => r.materialNumber))]);
  const master = await drumMasterOf(tx);
  const lists = [...groupByCable([...rows].sort((a, b) => a.sheetRow - b.sheetRow)).values()].map((list) => {
    const materialNumber = cables.get(list[0].materialNumber.toUpperCase());
    if (!materialNumber) throw issue('CONFLICT', `Nothing was approved. ${cableNotYetMessage(list[0].materialNumber)}`);
    return { materialNumber, list };
  });
  await tx.cableDrum.updateMany({ where: { materialNumber: { in: lists.map((l) => l.materialNumber) }, status: 'CURRENT' }, data: { status: 'SUPERSEDED', supersededAt: at } });
  await tx.cableDrum.createMany({
    data: lists.flatMap(({ materialNumber, list }) =>
      list.map((r) => {
        const drum = master.get(r.drumCode);
        if (!drum) throw issue('CONFLICT', `Nothing was approved. ${drumNotYetMessage(r.drumCode)}`);
        return {
          materialNumber, drumCode: drum.drumCode, lengthM: r.lengthM, isDefault: r.isDefault,
          uploadedByUserId: batch.uploadedByUserId, uploadedByName: batch.uploadedByName, approvedById: approver.id, approvedByName: approver.name, approvedAt: at, sourceBatchId: batch.id,
        };
      })
    ),
  });
  return lists.map((l) => l.materialNumber);
}
