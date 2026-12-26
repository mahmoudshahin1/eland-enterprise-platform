import React from 'react';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { act } from 'react';
import { installDom, mount, skip } from '../cable-build/jsdomHarness';
import { BusinessRulesPanel, type BusinessRuleRow } from './BusinessRulesPanel';

const WAITS: BusinessRuleRow = { key: 'cables.quotationWaitsForMaster', valueJson: false, rule: { label: 'A quotation waits', help: 'Off: it goes on.' } };
const TOLERANCE: BusinessRuleRow = { key: 'cables.bomWeightTolerancePercent', valueJson: 3, rule: { label: 'Allowed difference', help: 'Bigger is checked.', unit: '%', min: 0, max: 20 } };

describe('business rules on the Administration page', { skip }, () => {
  let dom: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    dom?.restore();
    ui = dom = null;
  });

  const open = async (refuse?: string) => {
    const sent: Array<[string, unknown]> = [];
    const api = async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        sent.push([url.replace('/api/admin/platform', ''), JSON.parse(String(init.body))]);
        if (refuse) throw new Error(refuse);
        return {};
      }
      return { materials: [{ code: 'WS03', description: 'Tape', kgPerM2: null, cables: 222 }, { code: 'WN03', description: 'Tape 2', kgPerM2: 0.1, cables: 3 }] };
    };
    dom = installDom(() => undefined);
    ui = await mount(<BusinessRulesPanel api={api} rules={[WAITS, TOLERANCE]} onRulesChanged={async () => undefined} />);
    await ui.waitFor(() => /WS03/.test(ui!.text()), 'the materials');
    return sent;
  };
  const type = async (testId: string, value: string) => {
    const input = ui!.byTestId(testId) as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('a switch and a figure are saved to the server; a figure out of its limits is refused here', async () => {
    const sent = await open();
    await ui!.click(ui!.byTestId('rule-cables.quotationWaitsForMaster'));
    const save = () => ui!.byTestId('rule-cables.bomWeightTolerancePercent-save') as HTMLButtonElement;
    assert.equal(save().disabled, true, 'nothing changed yet');
    await type('rule-cables.bomWeightTolerancePercent', '50');
    await ui!.click(save());
    assert.match(ui!.byTestId('business-rules-error').textContent ?? '', /from 0 to 20/);
    await type('rule-cables.bomWeightTolerancePercent', '5');
    await ui!.click(save());
    assert.deepEqual(sent, [['/settings/cables.quotationWaitsForMaster', { value: true }], ['/settings/cables.bomWeightTolerancePercent', { value: 5 }]]);
  });

  it('the tapes without a weight are counted; a weight is saved by its code; a refusal is shown in the server\'s words', async () => {
    const sent = await open();
    assert.match(ui!.text(), /1 of 2 has no weight yet/);
    await type('m2-WS03', '0.12');
    await ui!.click(ui!.byTestId('m2-WS03-save'));
    assert.deepEqual(sent, [['/square-metre-materials/WS03', { kgPerM2: '0.12' }]]);
    await ui!.unmount();
    dom!.restore();
    await open('120 kg for one m2 of WS03 is too much. Enter kg, not grams.');
    await type('m2-WS03', '120');
    await ui!.click(ui!.byTestId('m2-WS03-save'));
    assert.match(ui!.byTestId('business-rules-error').textContent ?? '', /not grams/);
  });
});
