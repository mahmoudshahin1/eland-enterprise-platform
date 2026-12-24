/** For database tests: hold an approval at a chosen cable, and act while it is running. */
import assert from 'node:assert/strict';
import { getPrisma } from '../db';

/**
 * Locks the current version row of a cable, starts the approval, waits until it is stopped there, runs `during`, then lets it go on.
 * The approval has then written every cable before this one and nothing of this one.
 */
export async function whileApprovalWaitsOn<T>(materialNumber: string, approval: () => Promise<T>, during: () => Promise<void>): Promise<T> {
  const prisma = getPrisma()!;
  let running: Promise<T> | undefined;
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "CableVersion" WHERE "cableMaterialNumber" = ${materialNumber} AND "validTo" IS NULL FOR UPDATE`;
    running = approval();
    running.catch(() => undefined);
    for (let n = 0; ; n += 1) {
      const [{ waiting }] = await prisma.$queryRaw<Array<{ waiting: number }>>`SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (waiting > 0) break;
      assert.ok(n < 200, 'the approval never waited on the held cable');
      await new Promise((r) => setTimeout(r, 50));
    }
    await during();
  }, { timeout: 60_000 });
  return running!;
}
