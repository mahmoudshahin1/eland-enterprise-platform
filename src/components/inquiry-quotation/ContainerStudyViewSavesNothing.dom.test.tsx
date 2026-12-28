/**
 * Looking at the Container Study must not change the request. The planner chooses the best container by itself,
 * and saving that choice on a calculated request dropped the calculated price (the server reads a new container
 * as a change and asks for Calculate again). Real screen in jsdom with a mocked server.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { CommercialInquiryDetail } from './CommercialInquiryDetail';

const buyer: TestUser = { id: 'c1', fullName: 'Buyer', roles: ['CUSTOMER_ADMIN'], permissions: {}, userType: 'customer' };

const inquiry = (metadata: Record<string, unknown>) => ({
  id: 'inq-1', inquiryNumber: 'INQ26-00902', customerId: 'c1', customerName: 'Company', inquiryDate: '2026-12-01', currency: 'USD', status: 'DRAFT', incoterms: 'CIF', versionNo: 1, isCurrent: true,
  commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', destinationPortCode: 'ROTTERDAM', ...metadata },
  commercialProductsTotal: 12500, commercialValueState: 'PRICED', quotations: [],
  lines: [{
    id: 'l-1', lineNumber: 1, materialNumber: 'MAT-01', cableDescription: 'Cable', requestedQuantity: 1, requestedLengthMeters: 1000, cuttingLengthMeters: 1000, commercialLineTotal: 12500,
    drumSchedule: { rows: [{ drumCode: 'D16', noOfDrums: 1, cuttingLengthM: 1000 }] },
  }],
});

const writes = (calls: FetchCall[]) => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.url}`);

describe('Container study of a VIP customer: opening it (jsdom)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const open = async (metadata: Record<string, unknown>) => {
    const dom = installDom(buyer, (call: FetchCall) => {
      const path = call.url.split('?')[0];
      if (path === '/api/inquiries/inq-1') return { body: { inquiry: inquiry(metadata) } };
      return undefined;
    });
    restore = dom.restore;
    const ui = await mount(<CommercialInquiryDetail inquiryId="inq-1" initialTab="container_study" onBack={() => undefined} portalMode="customer" />, '/');
    await ui.waitFor(() => /Containers Needed:/.test(ui.text()), 'the container types');
    // The automatic choice runs once the cable weights and drum sizes have been asked for.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const shown = ui.text();
    await ui.unmount();
    return { shown, calls: dom.calls };
  };

  it('with a calculated price and no container saved yet: nothing is written', async () => {
    const { calls } = await open({ portalLifecycle: 'NOT_SUBMITTED' });
    assert.deepEqual(writes(calls), []);
  });

  it('with a calculated price: the totals under the page name the container the study shows', async () => {
    const { shown } = await open({ portalLifecycle: 'NOT_SUBMITTED' });
    const studied = /Shipping Plan: [^(]*\((\w+)\)/.exec(shown)?.[1];
    assert.ok(studied, 'the study names its container');
    assert.match(shown, new RegExp(`Sea Freight \\(${studied}\\)`));
    assert.doesNotMatch(shown, new RegExp(`Sea Freight \\((?!${studied}\\))\\w+\\)`));
  });

  it('with a calculated price and a saved container whose count is out of date: nothing is written', async () => {
    const { calls } = await open({ portalLifecycle: 'NOT_SUBMITTED', preferredContainerType: '20STD', preferredContainerCount: 7 });
    assert.deepEqual(writes(calls), []);
  });

  it('with a calculated price and no container saved: the total does not move, and the study shows the container the total uses', async () => {
    const { shown, calls } = await open({ portalLifecycle: 'NOT_SUBMITTED', deliveryDestination: 'Rotterdam' });
    assert.deepEqual(writes(calls), []);
    // 12,500 of cables and the 2,000 of a 40 ft container: not the 1,800 of the 20 ft one that would also hold the drum.
    assert.match(shown, /Grand Total \(CIF\)\s*14,500\.00/);
    assert.doesNotMatch(shown, /14,300/);
    assert.match(shown, /Shipping Plan: [^(]*\(40HQ\)/);
    assert.match(shown, /Estimated Sea Freight:\s*\$2,000 USD/);
  });

  it('before Calculate: nothing is written either', async () => {
    const { calls } = await open({ portalLifecycle: 'OPEN', deliveryDestination: 'Rotterdam' });
    assert.deepEqual(writes(calls), []);
  });

  it('the tab opened before Calculate, or never opened: the same total', async () => {
    const total = async (tabFirst: boolean) => {
      // The server's copy of the request: what a screen saves stays on it, and Calculate prices what is there.
      let metadata: Record<string, unknown> = { portalLifecycle: 'OPEN', deliveryDestination: 'Rotterdam' };
      const screen = async (tab: 'container_study' | 'lines') => {
        const dom = installDom(buyer, (call: FetchCall) => {
          if (call.url.split('?')[0] !== '/api/inquiries/inq-1') return undefined;
          if (call.method === 'PATCH') metadata = { ...metadata, ...(call.body as { commercialMetadata?: Record<string, unknown> }).commercialMetadata };
          return { body: { inquiry: inquiry(metadata) } };
        });
        restore = dom.restore;
        const ui = await mount(<CommercialInquiryDetail inquiryId="inq-1" initialTab={tab} onBack={() => undefined} portalMode="customer" />, '/');
        await ui.waitFor(() => /Grand Total \(CIF\)/.test(ui.text()), 'the totals under the page');
        if (tab === 'container_study') await new Promise((resolve) => setTimeout(resolve, 300));
        const shown = ui.text();
        await ui.unmount();
        dom.restore();
        restore = null;
        return shown;
      };
      if (tabFirst) await screen('container_study');
      metadata = { ...metadata, portalLifecycle: 'NOT_SUBMITTED' };
      return /Grand Total \(CIF\)\s*([\d,.]+)/.exec(await screen('lines'))?.[1];
    };
    const opened = await total(true);
    assert.equal(opened, await total(false));
    assert.equal(opened, '14,500.00');
  });

  it('what Calculate has to say about the container shows under the header, on the lines tab too', async () => {
    const note = 'No container price is set for this destination, so no container was picked.';
    const dom = installDom(buyer, (call: FetchCall) => (call.url.split('?')[0] === '/api/inquiries/inq-1' ? { body: { inquiry: inquiry({ portalLifecycle: 'NOT_SUBMITTED', containerNotice: note }) } } : undefined));
    restore = dom.restore;
    const ui = await mount(<CommercialInquiryDetail inquiryId="inq-1" initialTab="lines" onBack={() => undefined} portalMode="customer" />, '/');
    await ui.waitFor(() => ui.text().includes(note), 'the container notice');
    await ui.unmount();
  });

  it('drums that need more containers than the total counts: the study says so, and saves only on a click', async () => {
    const many = { ...inquiry({ portalLifecycle: 'OPEN' }) };
    many.lines = [{ ...many.lines[0], requestedQuantity: 60, requestedLengthMeters: 60000, drumSchedule: { rows: [{ drumCode: 'D16', noOfDrums: 60, cuttingLengthM: 1000 }] } }];
    const dom = installDom(buyer, (call: FetchCall) => (call.url.split('?')[0] === '/api/inquiries/inq-1' ? { body: { inquiry: many } } : undefined));
    restore = dom.restore;
    const ui = await mount(<CommercialInquiryDetail inquiryId="inq-1" initialTab="container_study" onBack={() => undefined} portalMode="customer" />, '/');
    await ui.waitFor(() => /These drums need \d+ × 40HQ, and the total counts 1\./.test(ui.text()), 'the note about the count');
    assert.deepEqual(writes(dom.calls), []);
    await ui.click(ui.button(/40' High Cube/));
    const saved = dom.calls.find((c) => c.method === 'PATCH');
    assert.ok(saved);
    assert.ok((saved.body as { commercialMetadata: { preferredContainerCount: number } }).commercialMetadata.preferredContainerCount > 1);
    await ui.unmount();
  });

  it('a type that cannot take a drum says why, shows no number of containers and cannot be picked', async () => {
    const tall: any = { ...inquiry({ portalLifecycle: 'OPEN' }) };
    tall.lines = [{ ...tall.lines[0], drumSchedule: { cableTolerancePercent: 0, rows: [{ drumCode: 'D25', noOfDrums: 1, cuttingLengthM: 1000, drumTolerancePercent: 0 }] } }];
    const dom = installDom(buyer, (call: FetchCall) => {
      const path = call.url.split('?')[0];
      if (path === '/api/inquiries/inq-1') return { body: { inquiry: tall } };
      if (path === '/api/master/drums') return { body: { drums: [{ drumCode: 'D25', flange: 2500, barrel: 1200, innerWidth: 1000, outerWidth: 1200, emptyDrumNetWeightKg: 400 }] } };
      return undefined;
    });
    restore = dom.restore;
    const ui = await mount(<CommercialInquiryDetail inquiryId="inq-1" initialTab="container_study" onBack={() => undefined} portalMode="customer" />, '/');
    await ui.waitFor(() => /does not pass the door/.test(ui.text()), 'the reason on the card');
    const small = ui.button(/20' Standard Box/) as HTMLButtonElement;
    assert.equal(small.disabled, true);
    assert.doesNotMatch(small.textContent || '', /Containers Needed/);
    assert.match(small.textContent || '', /2,500 mm/);
    assert.equal((ui.button(/40' High Cube/) as HTMLButtonElement).disabled, false);
    await ui.unmount();
  });
});
