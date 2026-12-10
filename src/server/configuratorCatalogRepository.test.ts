import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findConfiguratorCatalogMatches, listConfiguratorCatalogForCustomer, type CustomerCatalogReader } from './configuratorCatalogRepository';

describe('customer configurator catalog', () => {
  it('customerCatalog_notCappedAt50 (437 visible cables → 437 returned, with the total)', async () => {
    const queries: unknown[] = [];
    const reader: CustomerCatalogReader = {
      cableMaster: {
        findMany: async (args) => {
          queries.push(args);
          return Array.from({ length: 437 }, (_, i) => ({
            id: `c${i}`,
            materialNumber: `1000${String(i).padStart(4, '0')}`,
            itemCode: `I${i}`,
            customerCode: 'GLOBAL',
            elandItemNumber: null,
            description: `Cable ${i}`,
            family: 'MV',
            voltage: '6/10 kV',
            conductor: 'Copper',
            cores: '1',
            conductorSize: '120',
            diameter: 30,
            weight: 1500,
            status: 'ACTIVE',
            sourceBatch: null,
          }));
        },
      },
    };
    const result = await listConfiguratorCatalogForCustomer(['cust-1'], reader);
    assert.equal(result.total, 437);
    assert.equal(result.cables.length, 437);
    const where = JSON.stringify(queries[0]);
    assert.doesNotMatch(where, /"take"|"skip"/);
    assert.match(where, /"visibilityScope":"GLOBAL"/);
    assert.match(where, /"ownerCustomerId":\{"in":\["cust-1"\]\}/);
    assert.match(where, /04B9-/);
  });
});

describe('configurator catalog matching', () => {
  const row = (materialNumber: string, over: Record<string, string | null> = {}) => ({
    id: materialNumber, materialNumber, itemCode: `I-${materialNumber}`, customerCode: 'N2XS(F)2Y', description: `Cable ${materialNumber}`,
    status: 'ACTIVE', weight: 1200, diameter: 32.5, family: 'MV', voltage: '12/20 kV', conductor: 'Copper', conductorSize: '185', cores: '1',
    insulation: 'XLPE', screen: 'CWS', armour: 'unarmoured', sheath: 'MDPE', ...over,
  });
  const filter = { conductor: 'Copper', conductorSize: '185', cores: '1', voltage: '12/20 kV', insulation: 'XLPE', screen: 'CWS', armour: 'unarmoured', sheath: 'MDPE' };
  const empty = { family: null, voltage: null, conductor: null, conductorSize: null, cores: null, insulation: null, screen: null, armour: null, sheath: null };

  it('an approved mapping with empty fields does not erase the Cable Master values (live staging case 10009642)', async () => {
    const matches = await findConfiguratorCatalogMatches(filter, { customerMasterIds: ['cust-1'] }, {
      cableMaster: { findMany: async () => [row('10009642'), row('10009701'), row('10010426', { voltage: '6/10 kV' })] },
      cableEngineeringMapping: { findMany: async () => [{ materialNumber: '10009642', ...empty }, { materialNumber: '10009701', ...empty }] },
    });
    assert.deepEqual(matches.map((m) => m.materialNumber), ['10009642', '10009701']);
    assert.deepEqual(matches[0], { materialNumber: '10009642', description: 'Cable 10009642', weightKgKm: 1200, outerDiameterMm: 32.5 });
  });

  it('a value set on the approved mapping still wins over the master', async () => {
    const matches = await findConfiguratorCatalogMatches(filter, { customerMasterIds: null }, {
      cableMaster: { findMany: async () => [row('10009642')] },
      cableEngineeringMapping: { findMany: async () => [{ materialNumber: '10009642', ...empty, conductor: 'Aluminium' }] },
    });
    assert.equal(matches.length, 0);
  });
});
