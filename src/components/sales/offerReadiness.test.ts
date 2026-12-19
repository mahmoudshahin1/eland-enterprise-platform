/**
 * R5 review round 3: the Sales drawer's offer readiness reads the drum facts the server sends on a line whose cost
 * breakdown it withholds (Sales representative on a Sales quotation), so "Drum plan confirmed" and "Drum prices"
 * never show a false done there; on every other line they are read from the breakdown as before.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { offerReadiness } from './SalesDrawerSections';
import { drumFlagsFromCosting } from '../../domain/costing/drumReadiness';
import type { SalesDetailDto, SalesLineDto } from '../../services/salesWorkbenchApiService';

const UNPRICED = 'No drum price for EWD800-9, EWD1000-2; packing was treated as 0.';

function line(n: number, costing: SalesLineDto['costing']): SalesLineDto {
  return { id: `l${n}`, lineNumber: n, materialNumber: `M-${n}`, description: 'NYY 4x16', quantity: 1, uom: 'KM', lengthMeters: 1000, tcr: null, costing, bom: { total: 0, rows: [] } };
}

function detail(lines: SalesLineDto[]): SalesDetailDto {
  return {
    inquiry: { incoterms: 'FOB', deliveryTerms: 'Alexandria', requestedDeliveryDate: '2027-01-10', paymentTerms: '30 days' },
    lines,
  } as unknown as SalesDetailDto;
}

const opts = { issued: false, accepted: false, soStatus: null, soApproved: false };
const item = (d: SalesDetailDto, key: string) => offerReadiness(d, opts).find((i) => i.key === key)!;

describe('drumFlagsFromCosting', () => {
  it('reads the assumed drum plan and the unpriced drum codes from a costing result', () => {
    assert.deepEqual(drumFlagsFromCosting({ costSheet: { assumedDrumPlan: true, warnings: [UNPRICED] }, calculationWarnings: [UNPRICED] }), {
      assumedDrumPlan: true,
      unpricedDrums: ['EWD800-9', 'EWD1000-2'],
    });
    assert.deepEqual(drumFlagsFromCosting({ assumedDrumPlan: true }), { assumedDrumPlan: true, unpricedDrums: [] });
    assert.deepEqual(drumFlagsFromCosting({ costSheet: { assumedDrumPlan: false, warnings: ['Freight included.'] } }), { assumedDrumPlan: false, unpricedDrums: [] });
    assert.deepEqual(drumFlagsFromCosting(null), { assumedDrumPlan: false, unpricedDrums: [] });
  });
});

describe('offerReadiness drum items', () => {
  it('a withheld line with the server flags shows the drum plan to check and the drum prices to do (no false done)', () => {
    const d = detail([line(1, { label: 'Costing Approved', preview: null, breakdownWithheld: true, assumedDrumPlan: true, unpricedDrums: ['EWD800-9'] })]);
    const drums = item(d, 'drums');
    assert.equal(drums.state, 'warn');
    assert.match(drums.detail, /^L1: no confirmed drums/);
    const prices = item(d, 'drum-prices');
    assert.equal(prices.state, 'todo');
    assert.match(prices.detail, /No unit price for EWD800-9/);
    assert.equal(item(d, 'costing').state, 'done');
  });

  it('a withheld line whose drums are confirmed and priced shows both done', () => {
    const d = detail([line(1, { label: 'Costing Approved', preview: null, breakdownWithheld: true, assumedDrumPlan: false, unpricedDrums: [] })]);
    assert.equal(item(d, 'drums').state, 'done');
    assert.equal(item(d, 'drum-prices').state, 'done');
  });

  it('withheld and breakdown lines together: each line read its own way, drum codes listed once', () => {
    const d = detail([
      line(1, { label: 'Costing Approved', preview: null, breakdownWithheld: true, assumedDrumPlan: false, unpricedDrums: ['EWD800-9'] }),
      line(2, { label: 'Costing Approved', preview: { costSheet: { assumedDrumPlan: true, warnings: [UNPRICED] } } }),
    ]);
    const drums = item(d, 'drums');
    assert.equal(drums.state, 'warn');
    assert.match(drums.detail, /^L2: no confirmed drums/);
    assert.match(item(d, 'drum-prices').detail, /No unit price for EWD800-9, EWD1000-2 —/);
  });

  it('a line with the breakdown and no drum warnings shows both done', () => {
    const d = detail([line(1, { label: 'Costing Approved', preview: { costSheet: { assumedDrumPlan: false, warnings: [] } } })]);
    assert.equal(item(d, 'drums').state, 'done');
    assert.equal(item(d, 'drum-prices').state, 'done');
  });
});
