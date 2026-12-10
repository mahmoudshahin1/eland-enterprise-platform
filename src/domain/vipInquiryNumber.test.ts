import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  cairoYearMonth,
  isVipInquiryNumber,
  isVipInquirySequenceCode,
  VIP_INQUIRY_NUMBER_FORMAT,
  VIP_INQUIRY_NUMBER_PREFIX,
  vipInquiryCalendarDate,
  vipInquiryPeriod,
} from './vipInquiryNumber';
import { formatSequenceValue, resolveUniqueSequenceValue } from '../server/numberSequenceService';
import { displayInquiryNumber } from './inquiryPortalLifecycle';

/** Same path as allocateVipInquiryNumber: format with the Cairo calendar date. */
const vip = (serial: number, instant: Date) =>
  formatSequenceValue(VIP_INQUIRY_NUMBER_FORMAT, VIP_INQUIRY_NUMBER_PREFIX, serial, vipInquiryCalendarDate(instant));

/** All instants are absolute UTC so results do not depend on the machine's time zone. */
const utc = (iso: string) => new Date(iso);

describe('VIP inquiry number INQ-YY-MM-000001 (Cairo time)', () => {
  it('1. first inquiry of a month is 000001', () => {
    assert.equal(vip(1, utc('2026-11-01T08:00:00Z')), 'INQ-26-11-000001');
  });

  it('2. several inquiries in the same month increment the serial', () => {
    const nov = utc('2026-11-22T10:00:00Z');
    assert.deepEqual([1, 2, 3].map((s) => vip(s, nov)), [
      'INQ-26-11-000001',
      'INQ-26-11-000002',
      'INQ-26-11-000003',
    ]);
    assert.equal(vip(123456, nov), 'INQ-26-11-123456');
  });

  it('3. month boundary follows Cairo midnight, not UTC (winter, UTC+2)', () => {
    // 23:59 Cairo on 30 Nov = 21:59 UTC -> still November
    assert.equal(vipInquiryPeriod(utc('2026-11-30T21:59:59Z')).sequenceCode, 'INQ_VIP_2611');
    // 00:30 Cairo on 1 Dec = 22:30 UTC on 30 Nov -> December in Cairo
    assert.equal(vipInquiryPeriod(utc('2026-11-30T22:30:00Z')).sequenceCode, 'INQ_VIP_2612');
    assert.equal(vip(1, utc('2026-11-30T22:30:00Z')), 'INQ-26-12-000001');
  });

  it('4. year boundary follows Cairo midnight', () => {
    assert.equal(vipInquiryPeriod(utc('2026-12-31T21:59:59Z')).sequenceCode, 'INQ_VIP_2612');
    // 00:30 Cairo on 1 Jan 2027 = 22:30 UTC on 31 Dec 2026
    assert.equal(vipInquiryPeriod(utc('2026-12-31T22:30:00Z')).sequenceCode, 'INQ_VIP_2701');
    assert.equal(vip(1, utc('2026-12-31T22:30:00Z')), 'INQ-27-01-000001');
  });

  it('summer time (UTC+3) is respected at the month boundary', () => {
    // 00:30 Cairo on 1 Jul 2026 = 21:30 UTC on 30 Jun (Egypt DST)
    assert.deepEqual(cairoYearMonth(utc('2026-06-30T21:30:00Z')), { year: 2026, month: 7 });
    // 23:30 Cairo on 30 Jun = 20:30 UTC
    assert.deepEqual(cairoYearMonth(utc('2026-06-30T20:30:00Z')), { year: 2026, month: 6 });
  });

  it('text and sequence row code always agree', () => {
    for (const iso of ['2026-01-31T22:30:00Z', '2026-03-15T12:00:00Z', '2026-11-30T22:30:00Z', '2027-02-28T23:30:00Z']) {
      const { yy, mm } = vipInquiryPeriod(utc(iso));
      assert.equal(vip(1, utc(iso)), `INQ-${yy}-${mm}-000001`, iso);
    }
  });

  it('every month 01..12 is zero-padded', () => {
    for (let m = 1; m <= 12; m++) {
      const value = vip(1, utc(`2026-${String(m).padStart(2, '0')}-15T12:00:00Z`));
      assert.equal(value, `INQ-26-${String(m).padStart(2, '0')}-000001`);
      assert.equal(isVipInquiryNumber(value), true);
    }
  });

  it('8. skips a value that already exists instead of duplicating it', async () => {
    const result = await resolveUniqueSequenceValue(
      { format: VIP_INQUIRY_NUMBER_FORMAT, prefix: VIP_INQUIRY_NUMBER_PREFIX, nextSerial: 4 },
      async (candidate) => candidate === 'INQ-26-11-000004' || candidate === 'INQ-26-11-000005',
      vipInquiryCalendarDate(utc('2026-11-22T10:00:00Z'))
    );
    assert.deepEqual(result, { value: 'INQ-26-11-000006', serial: 6 });
  });

  it('only VIP monthly codes are treated as VIP sequences', () => {
    assert.equal(isVipInquirySequenceCode('INQ_VIP_2611'), true);
    assert.equal(isVipInquirySequenceCode('INQ_PORTAL'), false);
    assert.equal(isVipInquirySequenceCode('INQ_COMMERCIAL'), false);
    assert.equal(isVipInquirySequenceCode('QUO_COMMERCIAL'), false);
  });

  it('7. old and new numbers both display unchanged', () => {
    assert.equal(displayInquiryNumber({ inquiryNumber: 'INQ-26-027' }), 'INQ-26-027');
    assert.equal(displayInquiryNumber({ inquiryNumber: 'INQ-20261019-INM4' }), 'INQ-20261019-INM4');
    assert.equal(displayInquiryNumber({ inquiryNumber: 'INQ-26-11-000001' }), 'INQ-26-11-000001');
    assert.equal(
      displayInquiryNumber({ inquiryNumber: 'INQ-20261122-AB12', commercialMetadata: { displayInquiryNumber: 'INQ-26-11-000001' } }),
      'INQ-26-11-000001'
    );
    assert.equal(isVipInquiryNumber('INQ-26-027'), false);
    assert.equal(isVipInquiryNumber('INQ-26-13-000001'), false);
  });
});

describe('Standard and Quotation numbering are unchanged', () => {
  const nov = new Date(2026, 10, 22, 12);
  it('Standard portal inquiry keeps INQ-YY-###', () => {
    assert.equal(formatSequenceValue('{PREFIX}{YY}-{###}', 'INQ-', 27, nov), 'INQ-26-027');
  });
  it('Quotation keeps QU0YY-#####', () => {
    assert.equal(formatSequenceValue('{PREFIX}{YY}-{#####}', 'QU0', 52, nov), 'QU026-00052');
  });
  it('Sales order keeps SO-YY-####', () => {
    assert.equal(formatSequenceValue('{PREFIX}{YY}-{####}', 'SO-', 1, nov), 'SO-26-0001');
  });
});
