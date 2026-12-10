import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { allocateNextNumber } from './numberSequenceService';

/**
 * Technical Office request numbers come from the NumberSequence table in the legacy OneFlow form
 * TCR-YYYY-NNNNNN (cablereq.js nextNo). Numbers already used by older requests are skipped by the allocator.
 */
export const TCR_SEQUENCE_CODE = 'TCR';
export const TCR_SEQUENCE_FORMAT = '{PREFIX}-{YYYY}-{######}';

export async function allocateTechnicalOfficeRequestNumber(actor?: RequestActor): Promise<string> {
  const prisma = getPrisma();
  if (!prisma) throw Object.assign(new Error('Database is not configured.'), { code: 'DB_UNAVAILABLE' });
  const existing = await prisma.numberSequence.findUnique({ where: { code: TCR_SEQUENCE_CODE } });
  if (!existing) {
    try {
      await prisma.numberSequence.create({
        data: {
          code: TCR_SEQUENCE_CODE,
          name: 'Technical Office cable request',
          prefix: 'TCR',
          format: TCR_SEQUENCE_FORMAT,
          nextSerial: 1,
          active: true,
          description: 'Technical Office cable request numbers such as TCR-2026-000001.',
        },
      });
    } catch (err) {
      if ((err as { code?: string }).code !== 'P2002') throw err;
    }
  }
  return (await allocateNextNumber(TCR_SEQUENCE_CODE, actor)).value;
}
