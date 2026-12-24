import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { allocateNextNumberTx } from './numberSequenceService';

test('transaction-bound inquiry allocation rolls back its counter on insert failure', { skip: !process.env.DATABASE_URL }, async () => {
  const prisma = new PrismaClient();
  try {
    const before = await prisma.numberSequenceCounter.findUnique({
      where: { sequenceCode_periodKey: { sequenceCode: 'INQ_COMMERCIAL', periodKey: '2026' } },
      select: { nextSerial: true },
    });
    await assert.rejects(
      prisma.$transaction(async (tx) => {
        await allocateNextNumberTx(tx, 'INQ_COMMERCIAL', new Date('2026-12-11T12:00:00Z'));
        throw new Error('ROLLBACK_CHECK');
      }),
      /ROLLBACK_CHECK/,
    );
    const after = await prisma.numberSequenceCounter.findUnique({
      where: { sequenceCode_periodKey: { sequenceCode: 'INQ_COMMERCIAL', periodKey: '2026' } },
      select: { nextSerial: true },
    });
    assert.equal(after?.nextSerial ?? null, before?.nextSerial ?? null);
  } finally {
    await prisma.$disconnect();
  }
});
