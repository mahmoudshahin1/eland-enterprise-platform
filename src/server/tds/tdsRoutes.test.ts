import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import type { RequestActor } from '../auth';
import { createTdsRouter } from './tdsRoutes';
import type { TdsCableRow, TdsServiceDeps } from './tdsService';

const catalog: TdsCableRow = {
  materialNumber: '10009487',
  description: 'Cu / XLPE / PVC 0.6/1 kV 1X16 mm2 IEC 60502-1',
  family: 'UGC', voltage: '0.6/1 kV', conductor: 'Copper', conductorSize: '16', cores: '1',
  insulation: 'XLPE', screen: null, armour: null, sheath: 'PVC', sheathColour: 'Black', standard: 'IEC 60502-1',
  diameter: 12.4, weight: 310, approvalStatus: 'APPROVED', status: 'ACTIVE', visibilityScope: 'GLOBAL', ownerCustomerId: null,
};
const foreign: TdsCableRow = { ...catalog, materialNumber: '19009001', visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: 'cust-b', approvalStatus: 'PENDING_TO_APPROVAL' };
const onOwnInquiry = new Set<string>();

const service: TdsServiceDeps = {
  findCable: async (m) => [catalog, foreign].find((c) => c.materialNumber === m) ?? null,
  hasApprovedMapping: async () => false,
  resolveScope: async () => ({ matchKeys: ['cust-a'], masterIds: ['cust-a'] }),
  materialOnCustomerInquiry: async (m) => onOwnInquiry.has(m),
};

const actors: Record<string, RequestActor> = {
  customer: { id: 'u-customer', userType: 'customer', customerMasterIds: ['cust-a'] },
  sales: { id: 'u-sales', userType: 'internal', role: 'SALES_MANAGER' },
};

let server: Server;
let base = '';

before(async () => {
  const app = express();
  app.use(
    '/api/cables',
    createTdsRouter({
      resolveActor: async (authorization) => actors[String(authorization || '').replace('Bearer ', '')] ?? {},
      service,
      renderPdf: async () => ({ buffer: Buffer.from('%PDF-1.3 test'), pageCount: 1 }),
    })
  );
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/cables`;
});

after(() => {
  server.close();
});

const get = (path: string, token?: string) => fetch(`${base}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

describe('TDS routes', () => {
  it('401 without a token, on both the JSON and the PDF route', async () => {
    assert.equal((await get('/10009487/tds')).status, 401);
    assert.equal((await get('/10009487/tds.pdf')).status, 401);
  });

  it('200 + application/pdf for a catalog cable, with a download file name', async () => {
    const res = await get('/10009487/tds.pdf', 'customer');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.match(res.headers.get('content-disposition') || '', /attachment; filename="TDS-10009487\.pdf"/);
    assert.equal((await res.text()).startsWith('%PDF-'), true);
  });

  it('403 for another customer custom cable, 200 for internal users', async () => {
    assert.equal((await get('/19009001/tds', 'customer')).status, 403);
    assert.equal((await get('/19009001/tds.pdf', 'customer')).status, 403);
    assert.equal((await get('/19009001/tds.pdf', 'sales')).status, 200);
  });

  it('a cable on the customer own inquiry is allowed', async () => {
    onOwnInquiry.add('19009001');
    assert.equal((await get('/19009001/tds.pdf', 'customer')).status, 200);
    onOwnInquiry.delete('19009001');
  });

  it('404 for an unknown cable', async () => {
    assert.equal((await get('/99999999/tds', 'customer')).status, 404);
    assert.equal((await get('/99999999/tds.pdf', 'sales')).status, 404);
  });

  it('the JSON payload is product data only: no BOM, cost, price, customer or owner fields', async () => {
    const body = (await (await get('/10009487/tds', 'customer')).json()) as { cable: Record<string, unknown> };
    const keys = Object.keys(body.cable).join(',');
    assert.match(keys, /materialNumber/);
    assert.match(keys, /diameterMm/);
    for (const forbidden of ['bom', 'cost', 'price', 'customer', 'owner', 'visibility', 'raw']) {
      assert.equal(keys.toLowerCase().includes(forbidden), false, forbidden);
    }
    assert.equal(body.cable.diameterMm, 12.4);
    assert.equal(body.cable.weightKgKm, 310);
  });
});
