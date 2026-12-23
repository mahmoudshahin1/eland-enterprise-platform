import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMBINED_OFFER_MAX_BYTES,
  NOT_URGENT,
  NO_REGION_MANAGER_MESSAGE,
  decisionOf,
  defaultPageRanges,
  isPdf,
  pdfPageCount,
  pendingNote,
  rangeViolation,
  releaseWithoutTdsViolation,
  requestViolation,
  type UrgentDecisionFacts,
  type UrgentRequestFacts,
} from './urgentRequest';

const request = (over: Partial<UrgentRequestFacts> = {}): UrgentRequestFacts => ({
  isSalesQuotation: true,
  isVip: false,
  actorIsOwner: true,
  versionOpen: true,
  hasActiveRequest: false,
  reason: 'Customer needs the offer today',
  ...over,
});

test('Sales owner asks for Urgent with a reason on an open Sales quotation', () => {
  assert.equal(requestViolation(request()), null);
});

test('Urgent is refused without a reason, with a blank one, or one that is too long', () => {
  assert.match(requestViolation(request({ reason: '' })) ?? '', /why/i);
  assert.match(requestViolation(request({ reason: '   ' })) ?? '', /why/i);
  assert.match(requestViolation(request({ reason: 'x'.repeat(1001) })) ?? '', /too long/i);
  assert.equal(requestViolation(request({ reason: 'x'.repeat(1000) })), null);
});

test('a VIP request cannot ask for Urgent; a non-Sales quotation cannot either', () => {
  assert.match(requestViolation(request({ isVip: true })) ?? '', /VIP/);
  assert.match(requestViolation(request({ isSalesQuotation: false })) ?? '', /Sales quotations only/);
});

test('only the Sales owner asks, only on the open current version, and only once', () => {
  assert.match(requestViolation(request({ actorIsOwner: false })) ?? '', /Sales owner/);
  assert.match(requestViolation(request({ versionOpen: false })) ?? '', /current version/);
  assert.match(requestViolation(request({ hasActiveRequest: true })) ?? '', /already/);
});

const decide = (over: Partial<UrgentDecisionFacts> = {}): UrgentDecisionFacts => ({
  status: 'PENDING',
  actorIsRequester: false,
  actorIsAdmin: false,
  actorManagesRegion: true,
  regionHasManager: true,
  hasRegion: true,
  approve: true,
  rejectionReason: '',
  ...over,
});

test('the Sales Manager of the region approves, and rejects with a reason', () => {
  assert.deepEqual(decisionOf(decide()), { ok: true, basis: 'REGION_MANAGER' });
  assert.deepEqual(decisionOf(decide({ approve: false, rejectionReason: 'Capacity' })), { ok: true, basis: 'REGION_MANAGER' });
});

test('a rejection without a reason is refused', () => {
  const out = decisionOf(decide({ approve: false, rejectionReason: '  ' }));
  assert.equal(out.ok, false);
  assert.match(out.ok ? '' : out.message, /why/i);
});

test('nobody decides their own request, even a manager of the region', () => {
  const out = decisionOf(decide({ actorIsRequester: true }));
  assert.equal(out.ok, false);
  assert.match(out.ok ? '' : out.message, /own/);
});

test('a decided request cannot be decided again', () => {
  for (const status of ['APPROVED', 'REJECTED'] as const) {
    const out = decisionOf(decide({ status }));
    assert.equal(out.ok, false);
    assert.match(out.ok ? '' : out.message, /already/);
  }
});

test('Admin is refused where the region has an active Sales Manager', () => {
  const out = decisionOf(decide({ actorIsAdmin: true, actorManagesRegion: false, regionHasManager: true }));
  assert.equal(out.ok, false);
  assert.match(out.ok ? '' : out.message, /Sales Manager of this region/);
});

test('Admin approves only where the region has no Sales Manager, and it is recorded as that', () => {
  assert.deepEqual(decisionOf(decide({ actorIsAdmin: true, actorManagesRegion: false, regionHasManager: false })), { ok: true, basis: 'ADMIN_REGION_WITHOUT_MANAGER' });
});

test('Admin cannot decide a quotation with no region; the request stays waiting', () => {
  const out = decisionOf(decide({ actorIsAdmin: true, actorManagesRegion: false, hasRegion: false, regionHasManager: false }));
  assert.equal(out.ok, false);
  assert.match(out.ok ? '' : out.message, /no region/i);
});

test('a manager of another region, a rep and the Head of Sales flag alone decide nothing', () => {
  const out = decisionOf(decide({ actorManagesRegion: false }));
  assert.equal(out.ok, false);
});

test('a waiting request says "No Sales Manager for this region" when nobody can decide it', () => {
  assert.equal(pendingNote(true, false), NO_REGION_MANAGER_MESSAGE);
  assert.equal(pendingNote(true, true), null);
  assert.match(pendingNote(false, false) ?? '', /no region/i);
});

test('release without the TDS needs an APPROVED request: pending, rejected and none keep the normal rule', () => {
  for (const status of ['PENDING', 'REJECTED', null] as const) {
    assert.equal(releaseWithoutTdsViolation(status, []), NOT_URGENT);
  }
});

test('release without the TDS passes when Urgent is approved and every cable passes the Costing check', () => {
  assert.equal(releaseWithoutTdsViolation('APPROVED', []), null);
});

test('release without the TDS names every cable that fails the Costing check, with the existing text', () => {
  const text = releaseWithoutTdsViolation('APPROVED', [
    { lineNumber: 2, reason: 'No Bill of Materials' },
    { lineNumber: 4, reason: 'No saved drums' },
  ]);
  assert.match(text ?? '', /Line 2: No Bill of Materials\./);
  assert.match(text ?? '', /Line 4: No saved drums\./);
});

test('a quotation with no cables is named without "Line 0"', () => {
  const text = releaseWithoutTdsViolation('APPROVED', [{ lineNumber: 0, reason: 'Nothing to cost' }]);
  assert.equal(text, 'Nothing to cost.');
});

test('default pages: two per cable in line order, the last takes the rest', () => {
  const lines = [3, 1, 2].map((n) => ({ lineId: `l${n}`, lineNumber: n }));
  const ranges = defaultPageRanges(lines, 7);
  assert.deepEqual(
    ranges.map((r) => [r.lineNumber, r.from, r.to]),
    [[1, 1, 2], [2, 3, 4], [3, 5, 7]]
  );
});

test('default pages when the page count cannot be read: still two per cable in line order, no end of file assumed', () => {
  const lines = [2, 1, 3].map((n) => ({ lineId: `l${n}`, lineNumber: n }));
  assert.deepEqual(
    defaultPageRanges(lines, 0).map((r) => [r.lineNumber, r.from, r.to]),
    [[1, 1, 2], [2, 3, 4], [3, 5, 6]]
  );
  assert.deepEqual(defaultPageRanges([], 0), [], 'no cables, no ranges');
  assert.equal(rangeViolation(defaultPageRanges(lines, 0), 0), null, 'the page check is skipped when the count is unknown');
});

test('default pages never run past the PDF', () => {
  const ranges = defaultPageRanges([1, 2, 3].map((n) => ({ lineId: `l${n}`, lineNumber: n })), 3);
  assert.ok(ranges.every((r) => r.from >= 1 && r.to <= 3 && r.to >= r.from));
});

test('a page range outside the PDF, backwards, fractional or repeated is refused; a good one passes', () => {
  const r = (lineId: string, lineNumber: number, from: number, to: number) => ({ lineId, lineNumber, from, to });
  assert.equal(rangeViolation([r('a', 1, 1, 2), r('b', 2, 3, 4)], 4), null);
  assert.match(rangeViolation([r('a', 1, 1, 5)], 4) ?? '', /only 4 pages/);
  assert.match(rangeViolation([r('a', 1, 3, 2)], 4) ?? '', /not valid/);
  assert.match(rangeViolation([r('a', 1, 0, 2)], 4) ?? '', /not valid/);
  assert.match(rangeViolation([r('a', 1, 1.5, 2)], 4) ?? '', /not valid/);
  assert.match(rangeViolation([r('a', 1, 1, 2), r('a', 1, 3, 4)], 4) ?? '', /twice/);
});

test('an unreadable page count (0) does not reject a good range', () => {
  assert.equal(rangeViolation([{ lineId: 'a', lineNumber: 1, from: 1, to: 9 }], 0), null);
});

test('a PDF is recognised by its first bytes, not its name', () => {
  assert.equal(isPdf(Buffer.from('%PDF-1.7\n...')), true);
  assert.equal(isPdf(Buffer.from('<html>%PDF-</html>')), false);
  assert.equal(isPdf(Buffer.from('PK\u0003\u0004zip')), false);
  assert.equal(isPdf(Buffer.alloc(0)), false);
});

test('the page count reads page objects and the page tree count', () => {
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type /Pages /Count 3 /Kids [2 0 R]>>endobj\n2 0 obj<</Type /Page>>endobj\n3 0 obj<</Type /Page>>endobj\n4 0 obj<</Type /Page>>endobj');
  assert.equal(pdfPageCount(pdf), 3);
  assert.equal(pdfPageCount(Buffer.from('%PDF-1.7 compressed')), 0);
});

test('the combined offer limit is 25 MB', () => {
  assert.equal(COMBINED_OFFER_MAX_BYTES, 25 * 1024 * 1024);
});
