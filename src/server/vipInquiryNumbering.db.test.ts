/**
 * PostgreSQL proof for VIP inquiry numbering (concurrency, month and year rollover).
 * Runs only when DATABASE_URL is set. Uses far-future periods (2099/2100) so it never
 * touches a real month, and deletes the sequence rows and their audit rows afterwards.
 * It creates NO inquiries and does not touch CableMaster or quotations.
 */
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { allocateVipInquiryNumber } from './numberSequenceService';
import { vipInquiryPeriod } from '../domain/vipInquiryNumber';
import { disconnectPrisma, getPrisma } from './db';

const hasDb = Boolean(process.env.DATABASE_URL);

describe('VIP inquiry numbering on PostgreSQL', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  // Absolute UTC instants; months resolve in Cairo time (UTC+2 in winter).
  const periods = [
    new Date('2099-01-15T10:00:00Z'), // Jan 2099
    new Date('2099-01-31T22:30:00Z'), // 00:30 Cairo, 1 Feb 2099
    new Date('2099-12-31T21:00:00Z'), // 23:00 Cairo, 31 Dec 2099
    new Date('2099-12-31T22:30:00Z'), // 00:30 Cairo, 1 Jan 2100
  ];
  const codes = periods.map((d) => vipInquiryPeriod(d).sequenceCode);

  async function cleanup() {
    const prisma = getPrisma();
    if (!prisma) return;
    await prisma.auditEvent.deleteMany({ where: { entity: 'NumberSequence', entityId: { in: codes } } });
    await prisma.numberSequence.deleteMany({ where: { code: { in: codes } } });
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
    assert.equal(sorted[0], 'INQ-99-01-000001');
    assert.equal(sorted[count - 1], `INQ-99-01-${String(count).padStart(6, '0')}`);
  });

  it('3. next month starts again at 000001', async () => {
    assert.equal(await allocateVipInquiryNumber(undefined, periods[1]), 'INQ-99-02-000001');
    assert.equal(await allocateVipInquiryNumber(undefined, periods[1]), 'INQ-99-02-000002');
  });

  it('4. year rollover starts again at 000001', async () => {
    assert.equal(await allocateVipInquiryNumber(undefined, periods[2]), 'INQ-99-12-000001');
    assert.equal(await allocateVipInquiryNumber(undefined, periods[3]), 'INQ-00-01-000001');
  });
});
