import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RequestActor } from './auth';
import { BOM_ALSO_FOR_NOW, MATERIAL_DATA_NOT_READY, canReadBom, canReadMaterialPrices, commercialRecordFor, costingForCustomer, costingTotalsOnly, costsClosedTo, materialPricesFor, mayOpenCableFile, messagesWithoutMaterials, rawMaterialsFor } from './bomAccess';

const internal = (role: string): RequestActor => ({ id: 'u', name: 'U', userType: 'internal', role, roles: [role] }) as RequestActor;
const customer = { id: 'c', name: 'C', userType: 'customer', role: 'CUSTOMER_USER', roles: ['CUSTOMER_USER'], permissions: { salesQuotations: true } } as unknown as RequestActor;

const RESULT = {
  status: 'NOT_READY',
  errorCode: 'DRUM_CONFIGURATION_REQUIRED',
  persisted: false,
  calculationId: 'calc-1',
  blockingReasons: ['Gate 4 Failed: RM-77 has no price.', 'No drum price for DR18; packing was treated as 0.'],
  calculationWarnings: ['Copper tape is not priced.', 'No margin is configured; the indicative selling price equals cost.', 'XL-9: No raw material price is approved (PRICE_NOT_CONFIGURED).'],
  materialBreakdown: [{ rawMaterialCode: 'RM-77', rawMaterialDesc: 'Copper tape', totalConsumption: 777.7, lineCost: 12 }],
  layers: [{ code: 'CONDUCTOR' }],
  gates: [{ message: 'RM-77' }],
  totals: { materialCost: '900', manufacturingTotal: '990', lineTotal: '1100', layerTotals: { CONDUCTOR: '800' } },
  costSheet: {
    assumedDrumPlan: true,
    warnings: ['RM-77 has two prices.', 'Freight is included.'],
    errors: [{ code: 'E1', message: 'RM-77 has no price', materialCode: 'RM-77' }],
    input: { drums: [{ count: 1, size: 'DR18', len: 1000, price: 260 }], rules: { screen_wire: { v: 0.03 } }, tiers: [{ min: 1000, adj: 0.02 }], lme: { CU: 9000 }, materials: [{ code: 'RM-77', description: 'Copper tape' }], bom: [{ materialCode: 'RM-77', kgPerKm: 777.7 }] },
    result: { tier: { min: 1000, adj: 0.02 }, tierAdj: 0.02, totalCost: 990, margin: 0.2, drumCostPerKm: 5, priceAlarms: [{ code: 'MISSING_PRICE', message: 'Missing price: RM-77.', materialCode: 'RM-77' }], lines: [{ materialCode: 'RM-77', kgPerKm: 777.7 }] },
  },
};
const MATERIAL = /RM-77|Copper tape|777\.7|CONDUCTOR|XL-9/;

describe('who reads a bill of materials', () => {
  it('the Technical Office, Costing, and the "for now" roles; nobody else', () => {
    for (const role of ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER', 'COSTING_USER', 'COSTING_MANAGER', ...BOM_ALSO_FOR_NOW]) assert.equal(canReadBom(internal(role)), true, role);
    for (const role of ['SALES_REPRESENTATIVE', 'SALES_MANAGER', 'PLANNING_USER', 'FINANCE_USER', 'AUDITOR', 'REPORT_VIEWER', '']) assert.equal(canReadBom(internal(role)), false, role);
    assert.equal(canReadBom(customer), false);
    assert.equal(canReadBom({ ...customer, roles: ['COSTING_USER'] } as RequestActor), false, 'a customer never, whatever role code comes with the account');
  });

  it('a customer opens the TDS of a cable and no other kind of file', () => {
    assert.equal(mayOpenCableFile(customer, 'TECHNICAL_OFFER'), true);
    for (const kind of ['COSTING_TECHNICAL_SHEET', 'DRAWING', '']) assert.equal(mayOpenCableFile(customer, kind), false, kind);
  });

  it('the Technical Sheet of a cable: the Technical Office, Costing and the administrator; its TDS every internal user', () => {
    for (const role of ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER', 'COSTING_USER', 'COSTING_MANAGER', 'SYSTEM_ADMINISTRATOR']) assert.equal(mayOpenCableFile(internal(role), 'COSTING_TECHNICAL_SHEET'), true, role);
    for (const role of ['SALES_REPRESENTATIVE', 'SALES_MANAGER', 'PROCUREMENT_MANAGER', 'FINANCE_MANAGER', '']) {
      assert.equal(mayOpenCableFile(internal(role), 'COSTING_TECHNICAL_SHEET'), false, role);
      assert.equal(mayOpenCableFile(internal(role), 'TECHNICAL_OFFER'), true, role);
    }
  });

  it('costs and material prices: Costing and the administrator; Sales keeps the totals, Procurement the prices it gave', () => {
    const prices = [{ createdBy: 'x', source: null }, { createdBy: 'Other', source: 'Given by Procurement for quotation Q' }, { createdBy: 'Other', source: 'Typed in quotation Q' }];
    for (const role of ['COSTING_USER', 'COSTING_MANAGER', 'SYSTEM_ADMINISTRATOR']) {
      assert.deepEqual([canReadMaterialPrices(internal(role)), costsClosedTo(internal(role))], [true, false], role);
      assert.equal(materialPricesFor(internal(role), prices), prices);
    }
    for (const role of ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER', 'PLANNING_USER', 'FINANCE_MANAGER', 'SALES_MANAGER']) {
      assert.deepEqual([canReadMaterialPrices(internal(role)), costsClosedTo(internal(role))], [false, role !== 'SALES_MANAGER'], role);
      assert.throws(() => materialPricesFor(internal(role), prices), /Costs and material prices are for Costing/, role);
      assert.deepEqual(rawMaterialsFor(internal(role), [{ code: 'A', price: 9 }]), [{ code: 'A', price: null, priceHidden: true }], role);
    }
    assert.deepEqual(materialPricesFor({ ...internal('PROCUREMENT_USER'), name: 'x' } as RequestActor, prices), prices.slice(0, 2));
    assert.equal(costsClosedTo(customer), false, 'customers have their own rules');
    // A role an administrator made follows its Costing permission; a department role that carries the flag through another permission does not.
    const flag = (role: string) => ({ ...internal(role), permissions: { costingPricing: true } }) as unknown as RequestActor;
    assert.deepEqual([canReadMaterialPrices(flag('PRICE_ANALYST')), canReadMaterialPrices(flag('PROCUREMENT_USER'))], [true, false]);
    // Such a role beside a department's own opens nothing more to that department.
    const beside = { ...internal('FINANCE_MANAGER'), roles: ['FINANCE_MANAGER', 'PRICE_ANALYST'], permissions: { costingPricing: true } } as unknown as RequestActor;
    assert.deepEqual([canReadMaterialPrices(beside), costsClosedTo(beside)], [false, true]);
  });

  it('a record for a department that reads no costs: no cost, margin or engine result at any depth; ids, states and selling prices stay', () => {
    const record = { id: 'q', materialCostTotal: 5, sellingPrice: 9, salesMarginPercent: 20, lines: [{ id: 'l', materialCost: 4, costingCalculationId: 'c', costingReadinessStatus: 'READY', pricingSnapshot: { materialCost: 4, percentageValue: 20, finalSellingPrice: 9 }, costingCalculation: { id: 'c', outputSnapshot: { totals: 1 } } }] };
    const kept = { id: 'q', sellingPrice: 9, lines: [{ id: 'l', costingCalculationId: 'c', costingReadinessStatus: 'READY', pricingSnapshot: { finalSellingPrice: 9 }, costingCalculation: { id: 'c' } }] };
    for (const role of ['TECHNICAL_OFFICE_MANAGER', 'PROCUREMENT_USER', 'FINANCE_MANAGER']) assert.deepEqual(commercialRecordFor(internal(role), record), kept, role);
    for (const role of ['COSTING_USER', 'SALES_REPRESENTATIVE', 'SYSTEM_ADMINISTRATOR']) assert.deepEqual(commercialRecordFor(internal(role), record), record, role);
  });
});

describe('a costing result without its materials', () => {
  it('totals only: every total and other message stays, nothing names a material', () => {
    const out = costingTotalsOnly(RESULT);
    assert.doesNotMatch(JSON.stringify(out), MATERIAL);
    assert.deepEqual(out.totals, { materialCost: '900', manufacturingTotal: '990', lineTotal: '1100' });
    assert.equal(out.costSheet.result.totalCost, 990);
    assert.deepEqual(out.costSheet.input, { drums: [{ count: 1, size: 'DR18', len: 1000 }] }, 'no scrap rule, price bracket or metal price');
    assert.equal('tier' in out.costSheet.result || 'tierAdj' in out.costSheet.result, false);
    assert.deepEqual(out.blockingReasons, [MATERIAL_DATA_NOT_READY, 'No drum price for DR18; packing was treated as 0.']);
    assert.deepEqual(out.calculationWarnings, [MATERIAL_DATA_NOT_READY, 'No margin is configured; the indicative selling price equals cost.']);
    assert.deepEqual(out.costSheet.warnings, [MATERIAL_DATA_NOT_READY, 'Freight is included.']);
    assert.match(JSON.stringify(RESULT), MATERIAL, 'the stored result itself is not changed');
  });

  it('for a customer: the status and the reason, with no material, cost, margin or internal id', () => {
    const out = costingForCustomer(RESULT);
    assert.deepEqual(Object.keys(out).sort(), ['blockingReasons', 'errorCode', 'persisted', 'status']);
    assert.deepEqual(out.blockingReasons, [MATERIAL_DATA_NOT_READY, 'No drum price for DR18; packing was treated as 0.']);
  });

  it('messages: the real reason stays when it names no material; a material code in front of it goes', () => {
    assert.deepEqual(
      messagesWithoutMaterials(
        ['FX_NOT_CONFIGURED: Missing exchange rate for EUR.', 'ALARM: FX_NOT_CONFIGURED: Missing exchange rate for EUR.', 'RM-55: No exchange rate for GBP (FX_RATE_MISSING).', 'MISSING_LME: Missing LME CU cash price (USD per tonne).', 'SETTINGS_MISSING: No ACTIVE Costing Estimate Setting.', 'DRUM_CONFIGURATION_REQUIRED'],
        RESULT
      ),
      ['FX_NOT_CONFIGURED: Missing exchange rate for EUR.', 'ALARM: FX_NOT_CONFIGURED: Missing exchange rate for EUR.', 'No exchange rate for GBP (FX_RATE_MISSING).', 'MISSING_LME: Missing LME CU cash price (USD per tonne).', 'SETTINGS_MISSING: No ACTIVE Costing Estimate Setting.', 'DRUM_CONFIGURATION_REQUIRED']
    );
    assert.deepEqual(messagesWithoutMaterials(['MISSING_PRICE: Missing price: RM-9', 'RM-9: RM-77 is not kg (PRICE_UOM_INCOMPATIBLE).', 'Rule screen_wire: unknown scrap kind.'], RESULT), [MATERIAL_DATA_NOT_READY]);
  });

  it('messages: not an array, or empty, gives an empty list', () => {
    assert.deepEqual(messagesWithoutMaterials(undefined), []);
    assert.deepEqual(messagesWithoutMaterials([]), []);
  });
});
