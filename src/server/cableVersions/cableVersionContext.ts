/**
 * R13-10A: who changed a cable and why, handed to the database for the version it opens.
 *
 * The database (trigger `r13_cable_version_on_update` and the insert trigger) opens a new cable version whenever a cable's design or weight
 * changes, whichever code made the change. The trigger reads these transaction settings for the new version's author, reason and source
 * batch. Settings last until the end of the transaction, so a write that changes a cable calls this first inside its transaction.
 */
import type { Prisma } from '@prisma/client';

export interface CableVersionContext {
  by?: string | null;
  reason?: string | null;
  /** The import batch or other source the change came from. */
  batch?: string | null;
  /** The BomVersion the new cable version uses (otherwise the previous version's). */
  bomVersionId?: string | null;
}

export async function setCableVersionContext(tx: Prisma.TransactionClient, ctx: CableVersionContext): Promise<void> {
  const settings: Array<[string, string]> = [
    ['app.cable_version_by', ctx.by?.trim() ?? ''],
    ['app.cable_version_reason', ctx.reason?.trim().slice(0, 500) ?? ''],
    ['app.cable_version_batch', ctx.batch?.trim() ?? ''],
    ['app.cable_version_bom', ctx.bomVersionId?.trim() ?? ''],
  ];
  for (const [name, value] of settings) {
    await tx.$queryRaw`SELECT set_config(${name}, ${value}, true)`;
  }
}

/** Runs a cable write in a transaction that carries the context. A caller already inside a transaction calls setCableVersionContext itself. */
export async function withCableVersionContext<T>(
  prisma: { $transaction: <R>(fn: (tx: Prisma.TransactionClient) => Promise<R>) => Promise<R> },
  ctx: CableVersionContext,
  work: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await setCableVersionContext(tx, ctx);
    return work(tx);
  });
}
