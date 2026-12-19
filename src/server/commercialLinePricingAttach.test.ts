/**
 * No double freight on the Eland (VIP) screens: the inquiry payload says which of the offer's freight is already
 * inside the cable prices, so the screen adds no sea-freight estimate for it. Pure (no database).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommercialPricing } from './commercialLinePricingAttach';
import { freightInProductPricesNotes } from '../domain/financialOfferSnapshotAggregation';
import { resolveInquiryCommercialTotals } from '../domain/inquiryGrandTotal';
import { loadFreightCoverage } from './freightCoverageLoader';

const inquiry = {
  id: 'inq1',
  lines: [{ id: 'L1', requestedQuantity: 1, requestedLengthMeters: 1000, materialNumber: 'CAB-1' }],
};
const offer = (over: Record<string, unknown> = {}) => ({
  productsTotal: '12500',
  shipmentTotal: '0',
  warningsJson: null as unknown,
  productLines: [{ inquiryLineId: 'L1', unitPrice: '12500', lineTotal: '12500', quantity: '1', lengthMeters: '1000', materialNumber: 'CAB-1' }],
  shipmentLines: [{ shipmentGroupId: 'G1', shipmentCostSnapshotId: 'scs1', groupTotal: '2800', typeLines: [{ containerQuantity: 1 }] }],
  ...over,
});

const screenTotals = (attached: ReturnType<typeof applyCommercialPricing>) =>
  resolveInquiryCommercialTotals({
    productsTotal: attached.commercialProductsTotal,
    containerType: '40HQ',
    destination: 'Doncaster',
    containerCount: 1,
    freightCoverage: attached.commercialFreightCoverage,
  });

test('a group costed with its freight into the cable prices: no estimate is added on the screen', () => {
  const attached = applyCommercialPricing(inquiry, null, offer({ warningsJson: freightInProductPricesNotes(['G1']) }));
  assert.equal(attached.commercialProductsTotal, 12500);
  assert.equal(attached.commercialOfferShipmentTotal, 0);
  assert.deepEqual(attached.commercialFreightCoverage, { allGroupsCosted: true, costedContainers: 1, offerShipmentTotal: 0, pricedFreight: 0, estimatedContainers: 0 });
  assert.deepEqual(screenTotals(attached), { productsTotal: 12500, freightTotal: 0, grandTotal: 12500, freightIncludedInPrices: true });
});

test('a group not costed with freight: the estimate is added as before', () => {
  const attached = applyCommercialPricing(inquiry, null, offer({ shipmentTotal: '2800' }));
  assert.equal(attached.commercialFreightCoverage, null);
  assert.equal(attached.commercialOfferShipmentTotal, 2800);
  assert.deepEqual(screenTotals(attached), { productsTotal: 12500, freightTotal: 3300, grandTotal: 15800, freightIncludedInPrices: false });
});

test('without an offer and without coverage read from the prices nothing is said about freight', () => {
  const attached = applyCommercialPricing(inquiry, null, null);
  assert.equal(attached.commercialOfferShipmentTotal, null);
  assert.equal(attached.commercialFreightCoverage, null);
});

/** A stand-in for the three tables loadFreightCoverage reads (no database). */
function fakeDb(rows: {
  calculations?: Array<{ id: string; outputSnapshot: unknown }>;
  groups?: Array<{ id: string; inquiryId: string; deliveryAllocationMode: string; inquiryLineId: string | null; memberLines: Array<{ inquiryLineId: string }> }>;
  studies?: Array<{ shipmentGroupId: string; status: string; containers: number }>;
}) {
  const asked: string[] = [];
  const calculationQueries: Array<{ where: unknown; select: Record<string, boolean> }> = [];
  const db = {
    costingCalculation: {
      // Applies the loader's JSON path filter the way Postgres does, and returns only the selected fields.
      findMany: async (args: {
        where: { id: { in: string[] }; AND?: Array<{ outputSnapshot: { path: string[]; equals: unknown } }> };
        select: Record<string, boolean>;
      }) => {
        asked.push('costingCalculation');
        calculationQueries.push(args);
        return (rows.calculations ?? [])
          .filter((c) => args.where.id.in.includes(c.id))
          .filter((c) =>
            (args.where.AND ?? []).every((f) => {
              const snap = (c.outputSnapshot ?? {}) as Record<string, unknown>;
              return snap[f.outputSnapshot.path[0]] === f.outputSnapshot.equals;
            })
          )
          .map((c) => Object.fromEntries(Object.keys(args.select).map((k) => [k, (c as Record<string, unknown>)[k]])));
      },
    },
    containerShipmentGroup: {
      findMany: async (args: { where: { inquiryId: { in: string[] } } }) => {
        asked.push('containerShipmentGroup');
        return (rows.groups ?? []).filter((g) => args.where.inquiryId.in.includes(g.inquiryId));
      },
    },
    containerStudy: {
      findMany: async (args: { where: { shipmentGroupId: { in: string[] } } }) => {
        asked.push('containerStudy');
        return (rows.studies ?? [])
          .filter((st) => args.where.shipmentGroupId.in.includes(st.shipmentGroupId))
          .map((st) => ({ shipmentGroupId: st.shipmentGroupId, status: st.status, currentResult: { _count: { containers: st.containers } } }));
      },
    },
  };
  return { db: db as unknown as Parameters<typeof loadFreightCoverage>[0], asked, calculationQueries };
}

const costedCalc = { id: 'CALC-F', outputSnapshot: { costingEngine: 'COSTSHEET', freightIncluded: true } };

test('without an offer, prices that carry the costed freight: the screen adds no estimate on top', async () => {
  const { db } = fakeDb({
    calculations: [costedCalc],
    groups: [{ id: 'G1', inquiryId: 'inq1', deliveryAllocationMode: 'ENTIRE_INQUIRY', inquiryLineId: null, memberLines: [] }],
    studies: [{ shipmentGroupId: 'G1', status: 'CONFIRMED', containers: 2 }],
  });
  const coverage = await loadFreightCoverage(db, [
    { id: 'inq1', lineIds: ['L1'], pricedLines: [{ inquiryLineId: 'L1', pricedCalculationId: 'CALC-F' }], offer: null },
  ]);
  assert.deepEqual(coverage.get('inq1'), { allGroupsCosted: true, costedContainers: 2, offerShipmentTotal: 0, pricedFreight: 0, estimatedContainers: 0 });
  const quotation = { lines: [{ inquiryLineId: 'L1', quantity: '1', plannedLengthM: '1000', materialNumber: 'CAB-1', pricingSnapshot: { unitSellingPrice: '12500', finalSellingPrice: '12500', v2CostingCalculationId: 'CALC-F' } }] };
  const attached = applyCommercialPricing(inquiry, quotation, null, coverage.get('inq1') ?? null);
  assert.equal(attached.commercialOfferShipmentTotal, null, 'no offer yet');
  const totals = resolveInquiryCommercialTotals({ productsTotal: 12500, containerType: '40HQ', destination: 'Doncaster', containerCount: 2, freightCoverage: attached.commercialFreightCoverage });
  assert.deepEqual(totals, { productsTotal: 12500, freightTotal: 0, grandTotal: 12500, freightIncludedInPrices: true });
});

test('without an offer, prices that recorded no costing (or one without freight): the estimate as before, no group read', async () => {
  const { db, asked } = fakeDb({ calculations: [{ id: 'CALC-N', outputSnapshot: { costingEngine: 'COSTSHEET', freightIncluded: false } }] });
  const none = await loadFreightCoverage(db, [{ id: 'inq1', lineIds: ['L1'], pricedLines: [{ inquiryLineId: 'L1', pricedCalculationId: null }], offer: null }]);
  assert.equal(none.get('inq1'), null);
  assert.deepEqual(asked, [], 'nothing to read');
  const noFreight = await loadFreightCoverage(db, [{ id: 'inq1', lineIds: ['L1'], pricedLines: [{ inquiryLineId: 'L1', pricedCalculationId: 'CALC-N' }], offer: null }]);
  assert.equal(noFreight.get('inq1'), null);
});

test('with an offer: a group without a shipment cost is estimated from its own container study', async () => {
  const { db } = fakeDb({ studies: [{ shipmentGroupId: 'G3', status: 'SUPERSEDED', containers: 9 }, { shipmentGroupId: 'G3', status: 'CONFIRMED', containers: 2 }] });
  const withOffer = offer({
    shipmentTotal: '1800',
    warningsJson: freightInProductPricesNotes(['G1']),
    shipmentLines: [
      { shipmentGroupId: 'G1', shipmentCostSnapshotId: 'scs1', groupTotal: '2800', typeLines: [{ containerQuantity: 1 }] },
      { shipmentGroupId: 'G2', shipmentCostSnapshotId: 'scs2', groupTotal: '1800', typeLines: [{ containerQuantity: 1 }] },
      { shipmentGroupId: 'G3', shipmentCostSnapshotId: null, groupTotal: '0', typeLines: [] },
    ],
  });
  const coverage = await loadFreightCoverage(db, [{ id: 'inq1', lineIds: ['L1'], pricedLines: [], offer: withOffer }]);
  assert.deepEqual(coverage.get('inq1'), { allGroupsCosted: false, costedContainers: 1, offerShipmentTotal: 1800, pricedFreight: 1800, estimatedContainers: 2 });
  const totals = resolveInquiryCommercialTotals({ productsTotal: 12500, containerType: '40HQ', destination: 'Doncaster', containerCount: 1, freightCoverage: coverage.get('inq1') });
  assert.equal(totals.freightTotal, 1800 + 2 * 3300, "G2's real freight plus G3's two estimated containers");
});

test('the calculations are filtered in the database and only their ids are read; results as before', async () => {
  const { db, calculationQueries } = fakeDb({
    calculations: [
      costedCalc,
      { id: 'CALC-N', outputSnapshot: { costingEngine: 'COSTSHEET', freightIncluded: false } },
      { id: 'CALC-L', outputSnapshot: { costingEngine: 'LEGACY', freightIncluded: true } },
    ],
    groups: [{ id: 'G1', inquiryId: 'inq1', deliveryAllocationMode: 'ENTIRE_INQUIRY', inquiryLineId: null, memberLines: [] }],
  });
  const coverage = await loadFreightCoverage(db, [
    { id: 'inq1', lineIds: ['L1'], pricedLines: [{ inquiryLineId: 'L1', pricedCalculationId: 'CALC-F' }], offer: null },
    { id: 'inq2', lineIds: ['L2'], pricedLines: [{ inquiryLineId: 'L2', pricedCalculationId: 'CALC-N' }], offer: null },
    { id: 'inq3', lineIds: ['L3'], pricedLines: [{ inquiryLineId: 'L3', pricedCalculationId: 'CALC-L' }], offer: null },
  ]);
  assert.equal(calculationQueries.length, 1, 'one query for the page');
  assert.deepEqual(calculationQueries[0].select, { id: true }, 'no outputSnapshot read');
  assert.deepEqual((calculationQueries[0].where as { AND: unknown }).AND, [
    { outputSnapshot: { path: ['costingEngine'], equals: 'COSTSHEET' } },
    { outputSnapshot: { path: ['freightIncluded'], equals: true } },
  ]);
  assert.deepEqual(coverage.get('inq1'), { allGroupsCosted: true, costedContainers: 0, offerShipmentTotal: 0, pricedFreight: 0, estimatedContainers: 0 });
  assert.equal(coverage.get('inq2'), null, 'a COSTSHEET calculation without freight');
  assert.equal(coverage.get('inq3'), null, 'another engine is not the costed freight');
});
