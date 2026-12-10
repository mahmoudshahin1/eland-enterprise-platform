import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { allocateNextNumber } from './numberSequenceService';

/** Sales Order numbers come from the NumberSequence table: SO26-00001, SO26-00002, ... */
export const SALES_ORDER_SEQUENCE_CODE = 'SALES_ORDER';

export async function allocateSalesOrderNumber(actor?: RequestActor): Promise<string> {
  const prisma = getPrisma();
  if (!prisma) throw Object.assign(new Error('Database is not configured.'), { code: 'DB_UNAVAILABLE' });
  const existing = await prisma.numberSequence.findUnique({ where: { code: SALES_ORDER_SEQUENCE_CODE } });
  if (!existing) {
    try {
      await prisma.numberSequence.create({
        data: {
          code: SALES_ORDER_SEQUENCE_CODE,
          name: 'Sales order',
          prefix: 'SO',
          format: '{PREFIX}{YY}-{#####}',
          nextSerial: 1,
          active: true,
          description: 'Sales order numbers such as SO26-00001.',
        },
      });
    } catch (err) {
      if ((err as { code?: string }).code !== 'P2002') throw err;
    }
  }
  return (await allocateNextNumber(SALES_ORDER_SEQUENCE_CODE, actor)).value;
}
