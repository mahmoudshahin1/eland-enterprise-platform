import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { tcrFromApiRow, type TechnicalOfficeRequestRow } from './technicalOfficeApiService';
import { approveAndPublishNewCableToMaster } from '../components/cable-configurator/v2/services/technicalOfficeServiceV2';
import {
  TCR_CABLE_MASTER_PUBLISH_ENABLED,
  TCR_CABLE_MASTER_PUBLISH_DISABLED_MESSAGE,
} from '../domain/tcrCableMasterPublishPolicy';
import { isClosedForApprovalTcrStatus } from '../domain/tcrStatus';

const baseRow: TechnicalOfficeRequestRow = {
  id: 'tor_1',
  requestNumber: 'TCR-2026-000007',
  canonicalStatus: 'SUBMITTED',
  displayStatus: 'Submitted',
  configuration: {
    selections: { selectionMode: 'TECHNICAL', voltage: '6/10 kV', conductorMaterial: 'CU', customerCode: 'N2XS2Y' },
    generatedDescription: 'Cu / XLPE / MDPE 6/10 kV 1X120/16 mm2',
    estimatedDiameterMm: 31.5,
    estimatedWeightKgKm: 1950,
    companyName: 'Test Co',
    assignedEngineer: 'Eng. Test',
  },
  customer: 'N2XS2Y',
  requesterName: 'Requester',
  requesterEmail: 'r@example.com',
  reason: 'Not in master',
  createdAt: '2026-11-22T10:05:00.000Z',
  events: [
    {
      id: 'ev2',
      fromDisplayStatus: 'Submitted',
      toDisplayStatus: 'Under Technical Review',
      changedByUserName: 'Lead',
      notes: 'Looking',
      createdAt: '2026-11-22T11:00:00.000Z',
    },
    { id: 'ev1', toDisplayStatus: 'Submitted', changedByUserName: 'Requester', createdAt: '2026-11-22T10:05:00.000Z' },
  ],
};

describe('TCR API mapping', () => {
  it('maps a configurator row to the UI model', () => {
    const tcr = tcrFromApiRow(baseRow);
    assert.equal(tcr.id, 'tor_1');
    assert.equal(tcr.requestNumber, 'TCR-2026-000007');
    assert.equal(tcr.temporaryTechnicalId, 'TC-2026-000007');
    assert.equal(tcr.status, 'Submitted');
    assert.equal(tcr.companyName, 'Test Co');
    assert.equal(tcr.customerCode, 'N2XS2Y');
    assert.equal(tcr.assignedEngineer, 'Eng. Test');
    assert.equal(tcr.generatedDescription, 'Cu / XLPE / MDPE 6/10 kV 1X120/16 mm2');
    assert.equal(tcr.estimatedDiameterMm, 31.5);
    assert.equal(tcr.selections.voltage, '6/10 kV');
    assert.equal(tcr.auditTrail.length, 2);
    assert.equal(tcr.auditTrail[0].newStatus, 'Under Technical Review');
    assert.equal(tcr.auditTrail[0].oldStatus, 'Submitted');
    assert.equal(tcr.auditTrail[0].comments, 'Looking');
  });

  it('tolerates legacy rows whose configuration is the raw selections object', () => {
    const tcr = tcrFromApiRow({
      ...baseRow,
      requestNumber: 'TCR-1763800000000',
      configuration: { selectionMode: 'TECHNICAL', voltage: '0.6/1 kV' },
      events: undefined,
    });
    assert.equal(tcr.selections.voltage, '0.6/1 kV');
    assert.equal(tcr.temporaryTechnicalId, 'TCR-1763800000000');
    assert.equal(tcr.generatedDescription, 'TCR-1763800000000');
    assert.equal(tcr.estimatedDiameterMm, 0);
    assert.deepEqual(tcr.auditTrail, []);
  });

  it('labels Advanced Search no-match requests', () => {
    const tcr = tcrFromApiRow({
      ...baseRow,
      configuration: { kind: 'ADVANCED_CABLE_SEARCH_NO_MATCH', filters: { voltage: '6/10 kV' } },
    });
    assert.equal(tcr.generatedDescription, 'Cable not found in Cable Master (search request)');
  });
});

describe('TCR Cable Master publish guard (test phase)', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('is disabled by default', () => {
    assert.equal(TCR_CABLE_MASTER_PUBLISH_ENABLED, false);
  });

  it('refuses to publish and makes no network call', async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      throw new Error('fetch must not be called');
    }) as typeof fetch;

    const result = await approveAndPublishNewCableToMaster(tcrFromApiRow(baseRow), '10010999', 'ICO-TEST', 'token');
    assert.deepEqual(result, { ok: false, error: TCR_CABLE_MASTER_PUBLISH_DISABLED_MESSAGE });
    assert.equal(calls, 0);
  });
});

describe('TCR approval state', () => {
  it('blocks approving closed requests only', () => {
    for (const s of ['APPROVED', 'IMPLEMENTED', 'REJECTED', 'CANCELLED']) assert.equal(isClosedForApprovalTcrStatus(s), true);
    for (const s of ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW']) assert.equal(isClosedForApprovalTcrStatus(s), false);
  });
});
