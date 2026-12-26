/** In a real DOM (jsdom): a Sales representative is not offered what the server refuses (CRM settings and targets, a direct order with its own price). */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip } from '../dashboard/domTestHarness';
import { CommercialFulfillmentWorkspace } from '../fulfillment/CommercialFulfillmentWorkspace';
import type { CrmNav } from './module/CrmPage';
import { CrmSettingsView } from './module/CrmSettingsView';

const settings = { lossReasons: ['Price'], competitors: ['X'], automation: {}, stages: Object.fromEntries(['QUALIFYING', 'TECHNICAL_REVIEW', 'QUOTING', 'NEGOTIATION'].map((k) => [k, { probability: 10, idleDays: 7 }])) };

const nav = { go: () => undefined, sections: [] } as unknown as CrmNav;

describe('What only a Sales manager changes', { skip }, () => {
  let dom: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    dom?.restore();
    ui = dom = null;
  });
  const open = async (role: string, screen: React.ReactElement, url: string) => {
    dom = installDom({ id: 's', fullName: 'Sara Sales', roles: [role], permissions: { salesQuotations: true } }, (call) => {
      if (call.url === '/api/crm/settings') return { body: { settings, automationRules: [] } };
      if (call.url.startsWith('/api/crm/quotas')) return { body: { quotas: [] } };
      return { body: { orders: [], salesOrders: [], agreements: [], salesAgreements: [] } };
    });
    ui = await mount(screen, url);
    return ui.host.textContent ?? '';
  };
  const tabs = () => ui!.all('button, [role="tab"]').map((el) => el.textContent?.trim());

  it('CRM settings and quotas', async () => {
    const rep = await open('SALES_REPRESENTATIVE', <CrmSettingsView nav={nav} />, '/internal/crm');
    assert.match(rep, /Lost reasons/i);
    assert.doesNotMatch(rep, /Save settings|Save quotas/);
    await ui?.unmount();
    dom?.restore();
    assert.match(await open('SALES_MANAGER', <CrmSettingsView nav={nav} />, '/internal/crm'), /Save settings.*Save quotas/s);
  });

  it('Direct MTS', async () => {
    await open('SALES_REPRESENTATIVE', <CommercialFulfillmentWorkspace />, '/internal/fulfillment?view=direct-mts');
    assert.ok(tabs().includes('Agreements'));
    assert.equal(tabs().includes('Direct MTS'), false);
    await ui?.unmount();
    dom?.restore();
    await open('SALES_MANAGER', <CommercialFulfillmentWorkspace />, '/internal/fulfillment');
    assert.ok(tabs().includes('Direct MTS'));
  });
});
