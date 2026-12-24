/**
 * F1 review: the Workflow panel, the quotation chat and the Activity list (internal Technical Office, Costing and
 * Sales screens) show their times in Cairo time, as the tracker and the Sales list, whatever the machine's time zone.
 * 22:30 UTC on 19 December is 00:30 on 20 December in Cairo. The chat and the Activity list run in jsdom (a mocked
 * fetch); the Workflow panel renders on the server.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import React from 'react';
import { renderToString } from 'react-dom/server';
import type { QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { cairoDateTime } from '../../domain/cairoDateTime';
import { installDom, mount, skip, type FetchCall } from '../cable-build/jsdomHarness';
import { TechQuoteActivity, TechQuoteChat } from './TechQuotePanels';
import { WorkflowPanel } from './WorkflowPanel';

const AT = '2026-12-19T22:30:00.000Z';
const CAIRO = cairoDateTime(AT);
const UTC = new Date(AT).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

/** Runs `fn` with the machine's time zone set to UTC, so a browser-zone time would read 19 December. */
function inUtc<T>(fn: () => T): T {
  const saved = process.env.TZ;
  process.env.TZ = 'UTC';
  try {
    return fn();
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
}

describe('Cairo time on the Workflow panel', () => {
  it('the "Came from" time is the Cairo time, not the machine time', () => {
    assert.notEqual(CAIRO, UTC);
    const flow = {
      inquiryId: 'q1',
      inquiryNumber: 'QUO-26-0042',
      versionNo: 1,
      isCurrent: true,
      stage: 'SALES',
      stageLabel: 'Sales',
      toStatus: 'NOT_SENT',
      whereNow: 'Sales',
      stageEnteredAt: AT,
      counters: {
        totalWorkingDays: 0,
        technicalOfficeWorkingDays: 0,
        technicalOfficeDueDays: 3,
        technicalOfficeTone: 'NONE',
        departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 0, PROCUREMENT: 0, COSTING: 0 },
        holdWorkingDays: 0,
      },
      availableActions: [],
      created: { at: AT, byName: 'Sara Sales', byEmail: 'sara@energya.test' },
      versions: [],
      events: [],
    } as unknown as QuotationFlowDetail;
    const html = inUtc(() => renderToString(<WorkflowPanel flow={flow} now={new Date('2026-12-20T08:00:00.000Z')} />));
    assert.ok(html.includes(CAIRO), `expected ${CAIRO}`);
    assert.ok(!html.includes(UTC), `did not expect the UTC time ${UTC}`);
  });
});

function route(call: FetchCall) {
  if (call.method === 'GET' && /\/quotations\/[^/]+\/chat$/.test(call.url)) {
    return {
      body: {
        messages: [{ id: 'm1', authorName: 'Eng One', authorRole: 'TECHNICAL_OFFICE_ENGINEER', versionNo: 1, content: 'Checked.', createdAt: AT, mine: false }],
        available: true,
        reason: null,
      },
    };
  }
  if (call.method === 'GET' && /\/technical\/activity$/.test(call.url)) {
    return { body: { items: [{ id: 'a1', at: AT, versionNo: 1, actorName: 'Eng One', action: 'line_note', message: 'Note' }] } };
  }
  return undefined;
}

describe('Cairo time on the quotation chat and the Activity list', { skip }, () => {
  let restore: () => void = () => undefined;
  before(() => {
    process.env.TZ = 'UTC';
    restore = installDom(route).restore;
  });
  after(() => {
    restore();
    delete process.env.TZ;
  });

  it('a chat message shows when it was sent in Cairo time', async () => {
    const chat = await mount(<TechQuoteChat token="tok" inquiryId="q-1" />);
    const text = chat.byTestId('techquote-chat').textContent ?? '';
    assert.ok(text.includes(CAIRO), text);
    assert.ok(!text.includes(UTC), text);
    await chat.unmount();
  });

  it('an Activity row shows its time in Cairo time', async () => {
    const activity = await mount(<TechQuoteActivity token="tok" inquiryId="q-1" events={[]} />);
    const cells = activity.all('td.tabular-nums').map((td) => td.textContent);
    assert.deepEqual(cells, [CAIRO]);
    await activity.unmount();
  });
});
