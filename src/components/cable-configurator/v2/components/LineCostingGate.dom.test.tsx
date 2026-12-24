/**
 * R5 review, in a real DOM (jsdom) with a mocked server: the configurator's line costing section (CostingSectionV2,
 * as CableConfiguratorV2 mounts it) mirrors the server's line costing rule. A Sales representative on a quotation
 * Sales made gets no costing section and no silent costing-runs/current call; a Sales manager, a Costing user and the
 * representative on a record Sales did not make keep the section and its call.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../../dashboard/domTestHarness';
import { CostingSectionV2 } from './CostingSectionV2';
import { LineCostingGate } from './LineCostingGate';

const rep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const manager: TestUser = { id: 's2', fullName: 'Sami Manager', roles: ['SALES_MANAGER'], permissions: { salesQuotations: true } };
const costingUser: TestUser = { id: 'c1', fullName: 'Cora Costing', roles: ['COSTING_USER'], permissions: { costingPricing: true } };
// A representative who also holds the Costing permission is not "representative only".
const repWithCosting: TestUser = { id: 's3', fullName: 'Rami Rep', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true, costingPricing: true } };

const SALES_QUOTATION = { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES' };
const CUSTOMER_INQUIRY = { inquiryProcessCode: 'STANDARD_WORKFLOW' };

const CURRENT = '/api/v2/inquiries/inq1/lines/l1/costing-runs/current';
const server = (call: FetchCall) => (call.url.split('?')[0] === CURRENT ? { body: { run: null } } : undefined);
const currentCalls = (calls: FetchCall[]) => calls.filter((c) => c.url.split('?')[0] === CURRENT).length;

describe('Configurator line costing section follows the line costing rule (R5 review)', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = null;
    env = null;
  });

  const open = async (who: TestUser, commercialMetadata: unknown) => {
    await ui?.unmount();
    env?.restore();
    env = installDom(who, server);
    ui = await mount(
      <div data-testid="host">
        <LineCostingGate commercialMetadata={commercialMetadata}>
          <div data-testid="line-costing">
            <CostingSectionV2 inquiryId="inq1" lineId="l1" jwtToken="tok" drumPlanConfirmed />
          </div>
        </LineCostingGate>
      </div>,
      '/internal/quotations'
    );
    await ui.waitFor(() => Boolean(ui!.host.querySelector('[data-testid="host"]')), 'the host');
    return { ui, calls: env.calls };
  };

  it('a Sales representative on a Sales quotation: no costing section and no costing runs call', async () => {
    const { ui, calls } = await open(rep, SALES_QUOTATION);
    // Let the signed-in session load and any effect run.
    await ui.waitFor(() => calls.some((c) => c.url === '/api/auth/me'), 'the session');
    let ticks = 0;
    await ui.waitFor(() => ++ticks > 8, 'a few renders');
    assert.equal(ui.host.querySelector('[data-testid="line-costing"]'), null);
    assert.equal(currentCalls(calls), 0);
  });

  it('the Sales manager, a Costing user and a representative with the Costing permission keep the section on a Sales quotation', async () => {
    for (const who of [manager, costingUser, repWithCosting]) {
      const { ui, calls } = await open(who, SALES_QUOTATION);
      await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="line-costing"]')) && currentCalls(calls) > 0, `${who.id}: the costing section`);
      assert.equal(currentCalls(calls), 1, who.id);
    }
  });

  it('the representative keeps the section on a record Sales did not make', async () => {
    const { ui, calls } = await open(rep, CUSTOMER_INQUIRY);
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="line-costing"]')) && currentCalls(calls) > 0, 'the costing section');
    assert.equal(currentCalls(calls), 1);
  });
});
