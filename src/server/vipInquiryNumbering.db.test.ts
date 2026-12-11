/**
 * PostgreSQL proof that VIP uses the same canonical yearly sequence as every inquiry.
 */
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { allocateVipInquiryNumber } from './numberSequenceService';
import { disconnectPrisma, getPrisma } from './db';

const hasDb = Boolean(process.env.DATABASE_URL);

describe('VIP inquiry numbering on PostgreSQL', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  // Absolute UTC instants; months resolve in Cairo time (UTC+2 in winter).
  const periods = [new Date('2099-01-15T10:00:00Z'), new Date('2100-01-01T00:30:00Z')];
  const codes = ['INQ_COMMERCIAL'];

  async function cleanup() {
    const prisma = getPrisma();
    if (!prisma) return;
    await prisma.auditEvent.deleteMany({ where: { entity: 'NumberSequence', entityId: { in: codes } } });
    await prisma.numberSequenceCounter.deleteMany({ where: { sequenceCode: 'INQ_COMMERCIAL', periodKey: { in: ['2099', '2100'] } } });
  }

  after(async () => {
    await cleanup();
    await disconnectPrisma();
  });

  it('5 + 8. concurrent creates get unique, gap-free numbers', async () => {
    await cleanup();
    const now = periods[0];
    const count = 10;
    const results = await Promise.all(Array.from({ length: count }, () => allocateVipInquiryNumber(undefined, now)));
    assert.equal(new Set(results).size, count, 'duplicate number allocated');
    const sorted = [...results].sort();
    assert.equal(sorted[0], 'INQ99-00001');
    assert.equal(sorted[count - 1], `INQ99-${String(count).padStart(5, '0')}`);
  });

  it('year rollover starts a new yearly period', async () => {
    await cleanup();
    assert.equal(await allocateVipInquiryNumber(undefined, periods[1]), 'INQ00-00001');
  });
});
