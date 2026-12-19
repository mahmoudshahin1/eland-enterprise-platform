import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import type { RequestActor } from './auth';
import { DomainError } from '../platform/errors/domainError';
import { mapErrorToHttp } from './httpErrorMapper';
import {
  activeLinkCountDenial,
  customerOwnershipKeys,
  isCustomerScopeForbidden,
  requireSingleCustomerScope,
} from './customerScopeGuard';
import { resolveCustomerScope } from './customerScope';
import { inquiryListWhere } from './commercialRepository';
import { createTdsRouter } from './tds/tdsRoutes';
import { prismaTdsServiceDeps } from './tds/tdsServiceDeps';
import type { TdsCableRow, TdsServiceDeps } from './tds/tdsService';

/**
 * P4: the second guard. A customer actor gets exactly one company or a FORBIDDEN error (HTTP 403); an empty scope is
 * never turned into an unfiltered query. Staff keep their behaviour. Runs without a database (DATABASE_URL unset).
 */

const ambiguous: RequestActor = { id: 'u-multi', email: 'multi@test.local', userType: 'customer', customerScopeStatus: 'ambiguous', customerMasterIds: [], customerScopeKeys: [] };
const unassigned: RequestActor = { id: 'u-none', email: 'none@test.local', userType: 'customer', customerScopeStatus: 'none', customerMasterIds: [], customerScopeKeys: [] };
const single: RequestActor = { id: 'u-one', email: 'one@test.local', userType: 'customer', customerScopeStatus: 'resolved', customerId: 'm-a', customerCode: 'C-A', customerMasterIds: ['m-a'], customerScopeKeys: ['u-one', 'one@test.local', 'm-a', 'C-A'] };
const staff: RequestActor = { id: 'u-staff', email: 'staff@test.local', userType: 'internal', customerScopeStatus: 'internal', role: 'SALES_MANAGER', customerMasterIds: [], customerScopeKeys: [] };

function assertForbidden(err: unknown, reason: 'none' | 'ambiguous'): true {
  assert.ok(err instanceof DomainError, 'a DomainError');
  assert.equal(err.code, 'FORBIDDEN');
  assert.equal(err.details?.customerScopeStatus, reason);
  assert.equal(isCustomerScopeForbidden(err), true);
  assert.equal(mapErrorToHttp(err).status, 403, 'mapped to HTTP 403');
  return true;
}

describe('customer scope guard (pure)', () => {
  it('an ambiguous (2+ companies) customer is denied with 403', () => {
    assert.throws(() => requireSingleCustomerScope(ambiguous, { matchKeys: ['u-multi'], masterIds: [] }), (e) => assertForbidden(e, 'ambiguous'));
  });

  it('a customer with no company is denied with 403', () => {
    assert.throws(() => requireSingleCustomerScope(unassigned, { matchKeys: ['u-none'], masterIds: [] }), (e) => assertForbidden(e, 'none'));
  });

  it('a customer whose resolved scope names two companies is denied, even without a status', () => {
    const jwtOnly: RequestActor = { id: 'u-jwt', userType: 'customer' };
    assert.throws(() => requireSingleCustomerScope(jwtOnly, { matchKeys: ['u-jwt'], masterIds: ['m-a', 'm-b'] }), (e) => assertForbidden(e, 'ambiguous'));
  });

  it('a customer with an empty resolved scope is denied, never left unfiltered', () => {
    const jwtOnly: RequestActor = { userType: 'customer' };
    assert.throws(() => requireSingleCustomerScope(jwtOnly, { matchKeys: [], masterIds: [] }), (e) => assertForbidden(e, 'none'));
  });

  it('active link counts: 0 (including inactive-only links) and 2+ are denied, exactly 1 is allowed', () => {
    const links = [{ status: 'INACTIVE' }, { status: 'INACTIVE' }];
    assert.equal(activeLinkCountDenial(links.filter((l) => l.status === 'ACTIVE').length), 'none', 'inactive-only links');
    assert.equal(activeLinkCountDenial(0), 'none');
    assert.equal(activeLinkCountDenial(2), 'ambiguous');
    assert.equal(activeLinkCountDenial(3), 'ambiguous');
    assert.equal(activeLinkCountDenial(1), null);
  });

  it('a single-company customer keeps its scope unchanged', () => {
    const scope = { matchKeys: ['u-one', 'm-a', 'C-A'], masterIds: ['m-a'], primaryMasterId: 'm-a' };
    assert.equal(requireSingleCustomerScope(single, scope), scope);
  });

  it('staff are unchanged: no customer scope is required', () => {
    const empty = { matchKeys: [], masterIds: [] };
    assert.equal(requireSingleCustomerScope(staff, empty), empty);
    const many = { matchKeys: ['a'], masterIds: ['m-a', 'm-b'] };
    assert.equal(requireSingleCustomerScope(staff, many), many);
  });

  it('where-builder keys: no customer filter asked for gives null; asked for but empty is denied', () => {
    assert.equal(customerOwnershipKeys(undefined), null);
    assert.equal(customerOwnershipKeys({}), null);
    assert.throws(() => customerOwnershipKeys({ customerIds: [], customerMasterIds: [] }), (e) => assertForbidden(e, 'none'));
    assert.throws(() => customerOwnershipKeys({ customerIds: [''] }), (e) => assertForbidden(e, 'none'));
    assert.throws(() => customerOwnershipKeys({}, { customerActor: true }), (e) => assertForbidden(e, 'none'));
    assert.deepEqual(customerOwnershipKeys({ customerIds: ['k'], customerMasterIds: ['m-a'] }), { customerIds: ['k'], customerMasterIds: ['m-a'] });
  });
});

describe('resolveCustomerScope (second guard, no database)', () => {
  it('rejects an ambiguous customer with FORBIDDEN instead of returning an empty or claims scope', async () => {
    await assert.rejects(resolveCustomerScope(ambiguous), (e) => assertForbidden(e, 'ambiguous'));
  });

  it('rejects a customer with no company with FORBIDDEN', async () => {
    await assert.rejects(resolveCustomerScope(unassigned), (e) => assertForbidden(e, 'none'));
  });

  it('rejects a customer whose claims name two companies', async () => {
    await assert.rejects(resolveCustomerScope({ id: 'u-two', userType: 'customer', customerMasterIds: ['m-a', 'm-b'] }), (e) => assertForbidden(e, 'ambiguous'));
  });

  it('a single-company customer resolves to that company only', async () => {
    const scope = await resolveCustomerScope(single);
    assert.deepEqual(scope.masterIds, ['m-a']);
    assert.equal(scope.primaryMasterId, 'm-a');
    assert.equal(scope.primaryCode, 'C-A');
    assert.ok(scope.matchKeys.includes('m-a'));
    assert.ok(!scope.matchKeys.includes('m-b'));
  });

  it('staff resolve as before', async () => {
    const scope = await resolveCustomerScope(staff);
    assert.deepEqual(scope.masterIds, []);
    assert.ok(scope.matchKeys.includes('u-staff'));
  });
});

describe('inquiryListWhere (where-builder fails closed)', () => {
  it('an empty customer filter is denied instead of listing every customer', () => {
    assert.throws(() => inquiryListWhere({ customerIds: [], customerMasterIds: [] }), (e) => assertForbidden(e, 'none'));
  });

  it('a one-company filter keeps only that company', () => {
    assert.deepEqual(inquiryListWhere({ customerIds: ['C-A'], customerMasterIds: ['m-a'] }), {
      AND: [{ OR: [{ customerId: { in: ['C-A'] } }, { customerMasterId: { in: ['m-a'] } }] }],
    });
  });

  it('staff filters are unchanged', () => {
    assert.deepEqual(inquiryListWhere({ customerId: 'C-A' }), { AND: [{ customerId: 'C-A' }] });
    assert.deepEqual(inquiryListWhere({}), {});
  });
});

describe('TDS route through the real scope resolver', () => {
  const cable: TdsCableRow = {
    materialNumber: '10009487', description: 'Cu / XLPE / PVC 0.6/1 kV 1X16 mm2', family: 'UGC', voltage: '0.6/1 kV',
    conductor: 'Copper', conductorSize: '16', cores: '1', insulation: 'XLPE', screen: null, armour: null, sheath: 'PVC',
    sheathColour: 'Black', standard: 'IEC 60502-1', diameter: 12.4, weight: 310, approvalStatus: 'APPROVED', status: 'ACTIVE',
    visibilityScope: 'GLOBAL', ownerCustomerId: null,
  };
  const service: TdsServiceDeps = {
    findCable: async (m) => (m === cable.materialNumber ? cable : null),
    hasApprovedMapping: async () => false,
    resolveScope: prismaTdsServiceDeps.resolveScope,
    materialOnCustomerInquiry: async () => false,
  };
  const actors: Record<string, RequestActor> = { ambiguous, unassigned, single, staff };
  let server: Server;
  let base = '';

  before(async () => {
    const app = express();
    app.use('/api/cables', createTdsRouter({
      resolveActor: async (authorization) => actors[String(authorization || '').replace('Bearer ', '')] ?? {},
      service,
      renderPdf: async () => ({ buffer: Buffer.from('%PDF-1.3 test'), pageCount: 1 }),
    }));
    await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/cables`;
  });

  after(() => { server.close(); });

  const get = (token: string) => fetch(`${base}/10009487/tds`, { headers: { Authorization: `Bearer ${token}` } });

  it('an ambiguous customer gets 403', async () => {
    const res = await get('ambiguous');
    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { code: string }).code, 'FORBIDDEN');
  });

  it('a customer with no company gets 403', async () => {
    assert.equal((await get('unassigned')).status, 403);
  });

  it('a single-company customer and staff still read the catalog sheet', async () => {
    assert.equal((await get('single')).status, 200);
    assert.equal((await get('staff')).status, 200);
  });
});
