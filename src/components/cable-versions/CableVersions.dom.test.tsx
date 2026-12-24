/**
 * R13-10A, pressed in a real DOM (jsdom): the cable version history in Master Data (list and Compare) and the line's cable version on the
 * Technical Office quotation (the version shown, "Use latest" with the difference first, then the confirmation).
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import type { CableVersionDto, LineCableVersionDto } from '../../services/cableVersionApiService';
import type { TechnicalLine } from '../../services/quotationFlowApiService';
import { CableVersionsPanel } from '../internal/CableVersionsPanel';
import { LineCableVersion } from './LineCableVersion';

const engineer: TestUser = { id: 'e1', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE_ENGINEER'], permissions: { technicalOffice: true } };

const snap = (weight: number, extra: Record<string, string | number | null> = {}) => ({ description: '4x240 Cu XLPE', weight, diameter: 50, ...extra });
const version = (n: number, weight: number, over: Partial<CableVersionDto> = {}): CableVersionDto => ({
  id: `v${n}`, materialNumber: 'MAT-1', versionNo: n, status: n === 2 ? 'CURRENT' : 'SUPERSEDED', validFrom: n === 2 ? '2026-12-20T00:00:00Z' : '2026-01-01T00:00:00Z', validTo: n === 2 ? null : '2026-12-20T00:00:00Z',
  reason: n === 2 ? 'Cable import c2.xlsx approved: weight' : 'Cable created', createdBy: n === 2 ? 'Mona Manager' : null, sourceBatch: n === 2 ? 'CABLE_IMPORT:b1' : null, bomVersionNo: n, snapshot: snap(weight) as never, usedByInquiryLines: n === 1 ? 3 : 0, usedByQuotationLines: n === 1 ? 2 : 0, ...over,
});

describe('R13-10A cable versions in the browser', { skip }, () => {
  let dom: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    dom?.restore();
    ui = dom = null;
  });
  const calls = () => dom!.calls;

  describe('Master Data: the versions of a cable', () => {
    const open = async () => {
      dom = installDom(engineer, (call: FetchCall) => {
        if (call.method === 'GET' && call.url.endsWith('/api/cable-versions/MAT-1')) return { body: { materialNumber: 'MAT-1', versions: [version(2, 9500), version(1, 9000)] } };
        if (call.method === 'GET' && call.url.includes('/api/cable-versions/MAT-1/compare')) {
          return { body: { materialNumber: 'MAT-1', from: version(1, 9000), to: version(2, 9500), differences: [{ key: 'weight', label: 'Weight (kg/km)', from: 9000, to: 9500 }], bomChanged: true } };
        }
        return undefined;
      });
      ui = await mount(<CableVersionsPanel materialNumber="MAT-1" jwtToken="t" onClose={() => undefined} />, '/internal/master-data?tab=cables');
      await ui.waitFor(() => Boolean(ui!.byTestId('cable-versions-table')), 'the version list');
    };

    it('lists every version newest first with who, why, valid from and to, the BOM and how many lines use it', async () => {
      await open();
      const two = ui!.byTestId('cable-version-row-2').textContent ?? '';
      const one = ui!.byTestId('cable-version-row-1').textContent ?? '';
      assert.match(two, /Version 2.*2026-12-20.*Current.*9500.*BOM 2.*Mona Manager.*Cable import c2\.xlsx approved: weight.*CABLE_IMPORT:b1/);
      assert.match(one, /Version 1.*2026-01-01.*2026-12-20.*Superseded.*9000.*BOM 1.*Cable created.*5/);
    });

    it('Compare asks the server for the two chosen versions and shows what differs, and that the BOM is another version', async () => {
      await open();
      await ui!.click(ui!.button('Compare'));
      assert.ok(calls().some((c) => c.method === 'GET' && c.url.includes('/compare?from=1&to=2')));
      assert.match(ui!.byTestId('cable-version-diff-weight').textContent ?? '', /Weight \(kg\/km\).*9000.*9500/);
      assert.match(ui!.byTestId('cable-version-bom-changed').textContent ?? '', /BOM is a different version/);
    });

    it('there is no button to edit or delete a version', async () => {
      await open();
      const labels = [...ui!.host.querySelectorAll('button')].map((b) => (b.textContent ?? '') + (b.getAttribute('aria-label') ?? ''));
      assert.equal(labels.some((l) => /delete|remove|edit|save/i.test(l)), false, labels.join(' | '));
    });
  });

  describe('the Technical Office quotation line', () => {
    const line = (info: TechnicalLine['cableVersion'], over: Partial<TechnicalLine> = {}) => ({ id: 'L1', lineNumber: 2, materialNumber: 'MAT-1', cableVersion: info, ...over }) as unknown as TechnicalLine;
    const older = { versionNo: 1, latestVersionNo: 2, isLatest: false, validFrom: '2026-01-01T00:00:00Z', validTo: '2026-12-20T00:00:00Z' };
    const preview: LineCableVersionDto = {
      lineId: 'L1', materialNumber: 'MAT-1', pinned: version(1, 9000), latest: version(2, 9500), isLatest: false,
      differences: [{ key: 'weight', label: 'Weight (kg/km)', from: 9000, to: 9500 }], bomChanged: true,
    };
    const open = async (l: TechnicalLine, canChange: boolean, changed: string[] = []) => {
      dom = installDom(engineer, (call: FetchCall) => {
        if (call.method === 'GET' && call.url.endsWith('/quotations/INQ-1/lines/L1/cable-version')) return { body: preview };
        if (call.method === 'POST' && call.url.endsWith('/quotations/INQ-1/lines/L1/cable-version/use-latest')) return { body: { id: 'INQ-1', lines: [] } };
        return undefined;
      });
      ui = await mount(<LineCableVersion token="t" inquiryId="INQ-1" line={l} canChange={canChange} onChanged={(_next, message) => changed.push(message)} />, '/internal/technical-office/quotation/INQ-1');
      return changed;
    };

    it('shows the version the line is made with and that a newer one is available', async () => {
      await open(line(older), true);
      assert.match(ui!.byTestId('line-cable-version-label').textContent ?? '', /Cable version 1/);
      assert.match(ui!.byTestId('line-cable-version-newer').textContent ?? '', /Version 2 is available/);
    });

    it('Use latest first shows the difference; Keep version 1 changes nothing', async () => {
      await open(line(older), true);
      await ui!.click(ui!.byTestId('line-cable-version-use-latest'));
      assert.match(ui!.byTestId('cable-version-differences').textContent ?? '', /Weight \(kg\/km\).*9000.*9500/);
      assert.equal(calls().some((c) => c.method === 'POST'), false, 'nothing is changed by looking');
      await ui!.click(ui!.byTestId('line-cable-version-cancel'));
      assert.equal(ui!.host.querySelector('[data-testid="line-cable-version-preview"]'), null);
      assert.equal(calls().some((c) => c.method === 'POST'), false);
    });

    it('confirming sends the latest version the engineer saw and says that costing is out of date', async () => {
      const messages = await open(line(older), true);
      await ui!.click(ui!.byTestId('line-cable-version-use-latest'));
      await ui!.click(ui!.byTestId('line-cable-version-confirm'));
      const sent = calls().find((c) => c.method === 'POST')!;
      assert.deepEqual(sent.body, { expectedLatestVersionNo: 2 });
      assert.match(messages[0], /now uses version 2 of MAT-1.*Costing is out of date/);
    });

    it('a viewer who may not change the line sees the version but no Use latest button; a line on the latest version has none either', async () => {
      await open(line(older), false);
      assert.match(ui!.byTestId('line-cable-version-label').textContent ?? '', /Cable version 1/);
      assert.equal(ui!.host.querySelector('[data-testid="line-cable-version-use-latest"]'), null);
      await ui!.unmount();
      dom?.restore();
      await open(line({ ...older, versionNo: 2, isLatest: true, validTo: null }), true);
      assert.match(ui!.byTestId('line-cable-version-latest').textContent ?? '', /latest version/);
      assert.equal(ui!.host.querySelector('[data-testid="line-cable-version-use-latest"]'), null);
    });

    it('a line without a Cable Master cable shows nothing', async () => {
      await open(line(null, { materialNumber: null }), true);
      assert.equal(ui!.host.querySelector('[data-testid="line-cable-version"]'), null);
    });

    it('the server refusing (a newer version appeared) is shown and the line stays', async () => {
      dom = installDom(engineer, (call: FetchCall) => {
        if (call.method === 'GET') return { body: preview };
        if (call.method === 'POST') return { status: 409, body: { error: 'A newer version of the cable appeared after you looked. Reload and check the difference again.', code: 'CONFLICT' } };
        return undefined;
      });
      const messages: string[] = [];
      ui = await mount(<LineCableVersion token="t" inquiryId="INQ-1" line={line(older)} canChange onChanged={(_n, m) => messages.push(m)} />, '/internal/technical-office/quotation/INQ-1');
      await ui.click(ui.byTestId('line-cable-version-use-latest'));
      await ui.click(ui.byTestId('line-cable-version-confirm'));
      assert.match(ui.host.querySelector('[role="alert"]')?.textContent ?? '', /newer version of the cable appeared/);
      assert.equal(messages.length, 0);
    });
  });
});
