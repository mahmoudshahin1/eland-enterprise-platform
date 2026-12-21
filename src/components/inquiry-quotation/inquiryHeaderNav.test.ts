import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { inquiryHeaderNavLinks, inquiryVersionMenuEntries, versionMenuPlacement } from './inquiryHeaderNavModel';
import { resolveInquiryWorkspaceTabs } from './inquiryWorkspaceTabs';

describe('inquiry header navigation (item 7)', () => {
  it('offers Activity, Documents, Container study and the commercial offer from the header for every role', () => {
    for (const input of [
      { isCustomer: true, canViewCosting: false, canViewExtendedInternal: false },
      { isCustomer: false, canViewCosting: false, canViewExtendedInternal: false },
      { isCustomer: false, canViewCosting: true, canViewExtendedInternal: true },
    ]) {
      const allowed = resolveInquiryWorkspaceTabs({ ...input, counts: { lineCount: 0, documentCount: 0, quotationCount: 0 } }).map((t) => t.id);
      assert.deepEqual(
        inquiryHeaderNavLinks(allowed).map((link) => link.tab),
        ['activity', 'documents', 'container_study', 'quotation'],
        JSON.stringify(input)
      );
      assert.ok(allowed.includes('history'), 'versions tab is reachable');
    }
  });

  it('only links tabs the viewer may open', () => {
    assert.deepEqual(inquiryHeaderNavLinks(['overview', 'documents']).map((l) => l.tab), ['documents']);
  });

  it('lists versions newest first, marks the shown one and allows open/compare on the others', () => {
    const family = [1, 3, 2].map((n) => ({
      id: `v${n}`,
      versionNo: n,
      isCurrent: n === 3,
      status: 'DRAFT',
      commercialMetadata: {},
    }));
    const entries = inquiryVersionMenuEntries(family, 'v2');
    assert.deepEqual(entries.map((e) => e.version.versionNo), [3, 2, 1]);
    assert.deepEqual(entries.map((e) => e.shown), [false, true, false]);
    assert.deepEqual(entries.map((e) => e.canOpen), [true, false, true]);
    assert.deepEqual(entries.map((e) => e.canCompare), [true, false, true]);
  });

  it('opens the Versions popover fully on screen: from the trigger at the left, never past the left edge', () => {
    // Trigger at the start of the header row, next to the sidebar (the owner's screenshot).
    const atStart = versionMenuPlacement({ triggerLeft: 355, triggerRight: 465, boundaryLeft: 193, boundaryRight: 1900 });
    assert.equal(atStart.offset, 0, 'aligns with the trigger left edge');
    assert.equal(atStart.width, 352);
    assert.ok(355 + atStart.offset >= 193 + 8);
  });

  it('aligns to the trigger right edge when there is no room on the right, and clamps into the viewport', () => {
    const nearRight = versionMenuPlacement({ triggerLeft: 1700, triggerRight: 1800, boundaryLeft: 0, boundaryRight: 1820 });
    assert.equal(1700 + nearRight.offset + nearRight.width, 1800);
    const clamped = versionMenuPlacement({ triggerLeft: 300, triggerRight: 420, boundaryLeft: 0, boundaryRight: 600 });
    const left = 300 + clamped.offset;
    assert.ok(left >= 8 && left + clamped.width <= 592, `left ${left} width ${clamped.width}`);
  });

  it('shrinks to the visible width on a narrow screen', () => {
    const narrow = versionMenuPlacement({ triggerLeft: 16, triggerRight: 120, boundaryLeft: 0, boundaryRight: 320 });
    assert.equal(narrow.width, 304);
    assert.equal(16 + narrow.offset, 8);
  });
});
