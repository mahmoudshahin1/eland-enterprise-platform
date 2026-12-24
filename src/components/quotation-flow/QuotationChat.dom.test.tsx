/**
 * R13-4 on the screen: directed comments, the Request return button (never for Planning), Accept and Decline for
 * the owning department, the clarification panel and the counters. jsdom with a mocked fetch: the buttons are
 * pressed, and the requests they send are checked.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { installDom, mount, skip, type FetchCall } from '../cable-build/jsdomHarness';
import { TechQuoteChat } from './QuotationChat';
import { ClarificationPanel } from './ClarificationPanel';
import { FlowCountersPanel } from './FlowCounters';

const AT = '2026-12-19T10:30:00.000Z';

const message = (over: Record<string, unknown>) => ({
  id: 'm1',
  authorName: 'Eng One',
  authorRole: 'TECHNICAL_OFFICE_ENGINEER',
  authorDepartment: 'TECHNICAL_OFFICE',
  versionNo: 1,
  content: 'Please check the core size',
  contentHidden: false,
  createdAt: AT,
  mine: false,
  type: 'COMMENT',
  toDepartment: null,
  returnRequest: null,
  ...over,
});
const openRequest = {
  id: 'r1',
  status: 'OPEN',
  toDepartment: 'COSTING',
  requestedByName: 'Eng One',
  requestedByDepartment: 'TECHNICAL_OFFICE',
  reason: 'Core size is wrong',
  resolvedByName: null,
  resolvedAt: null,
  resolutionReason: null,
  linkedAction: null,
  linkedFlowEventId: null,
};

let chat: Record<string, unknown> = {};
let clar: Record<string, unknown> = {};
let calls: FetchCall[] = [];

function route(call: FetchCall) {
  if (call.method === 'GET' && /\/quotations\/[^/]+\/chat$/.test(call.url)) return { body: chat };
  if (call.method === 'POST' && /\/chat$/.test(call.url)) return { body: message({ mine: true }) };
  if (call.method === 'POST' && /\/return-requests\/r1\/(accept|decline)$/.test(call.url)) return { body: { id: 'r1', status: 'ACCEPTED' } };
  if (call.method === 'GET' && /\/clarifications$/.test(call.url)) return { body: clar };
  if (call.method === 'POST' && /\/clarifications$/.test(call.url)) return { body: { id: 't2', kind: 'CUSTOMER', topic: 'x', status: 'OPEN', versionNo: 1, createdAt: AT, updatedAt: AT, waitingForSales: false, messages: [] } };
  if (call.method === 'POST' && /\/clarification-drafts$/.test(call.url)) return { body: { id: 'd2', kind: 'TO_DRAFT', topic: 'TO_QUESTION_FOR_CUSTOMER', status: 'OPEN', versionNo: 1, createdAt: AT, updatedAt: AT, waitingForSales: false, messages: [] } };
  if (call.method === 'GET' && /\/counters/.test(call.url)) {
    return {
      body: {
        audience: 'TECHNICAL_OFFICE',
        counters: [
          { key: 'new', label: 'New inquiries', count: 3, open: { list: 'technical-office', query: { scope: 'box', counter: 'new' } } },
          { key: 'updates', label: 'Updates', count: 1, open: { list: 'technical-office', query: { scope: 'box', counter: 'updates' } } },
          { key: 'clarifications', label: 'Clarifications waiting', count: 0, open: { list: 'technical-office', query: { scope: 'all', counter: 'clarifications' } } },
          { key: 'returnRequests', label: 'Return requests open', count: 2, open: { list: 'technical-office', query: { scope: 'all', counter: 'returnRequests' } } },
        ],
      },
    };
  }
  if (call.method === 'GET' && /\/technical-office\/quotations/.test(call.url)) {
    return { body: { page: 1, pageSize: 50, total: 3, rows: [{ inquiryId: 'q1', inquiryNumber: 'INQ-1', versionNo: 1, customerName: 'Acme', lineCount: 1, marketRegionLabel: 'Local', priority: 'NORMAL', toStatus: 'IN_BOX', toStatusLabel: 'In the box', owner: { department: 'TECHNICAL_OFFICE', label: 'Technical Office' }, counters: {} }] } };
  }
  return undefined;
}

const chatState = (over: Record<string, unknown>) => ({ messages: [], available: true, reason: null, ownerDepartment: 'COSTING', canRequestReturn: false, canResolve: false, ...over });
const sent = (pattern: RegExp, method = 'POST') => calls.filter((c) => c.method === method && pattern.test(c.url));

describe('R13-4 chat on the screen', { skip }, () => {
  let restore: () => void = () => undefined;
  before(() => {
    const dom = installDom(route);
    calls = dom.calls;
    restore = dom.restore;
  });
  after(() => restore());

  it('Planning: a comment box with a department picker, and no Request return button', async () => {
    chat = chatState({ ownerDepartment: 'COSTING', canRequestReturn: false, canResolve: false });
    const page = await mount(<TechQuoteChat token="tok" inquiryId="q-1" />);
    assert.ok(page.byTestId('chat-to-department'));
    assert.equal(page.all('[data-testid="chat-request-return"]').length, 0, 'no Request return for Planning');
    const select = page.byTestId('chat-to-department') as HTMLSelectElement;
    select.value = 'COSTING';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await page.type(page.host.querySelector('textarea')!, 'Costing, what is the lead time?');
    calls.length = 0;
    await page.click(page.byTestId('techquote-chat-send'));
    const posted = sent(/\/chat$/)[0];
    assert.deepEqual(posted.body, { content: 'Costing, what is the lead time?', toDepartment: 'COSTING' });
    await page.unmount();
  });

  it('a department in the flow: Request return needs a reason, then sends a RETURN_REQUEST', async () => {
    chat = chatState({ canRequestReturn: true });
    const page = await mount(<TechQuoteChat token="tok" inquiryId="q-1" />);
    await page.click(page.byTestId('chat-request-return'));
    const send = page.byTestId('chat-request-return-send') as HTMLButtonElement;
    assert.equal(send.disabled, true, 'a reason is required');
    await page.type(page.host.querySelector('[aria-label="Reason for the return request"]') as HTMLElement, 'Core size is wrong');
    assert.equal((page.byTestId('chat-request-return-send') as HTMLButtonElement).disabled, false);
    calls.length = 0;
    await page.click(page.byTestId('chat-request-return-send'));
    assert.deepEqual(sent(/\/chat$/)[0].body, { type: 'RETURN_REQUEST', reason: 'Core size is wrong' });
    await page.unmount();
  });

  it('the owner sees Accept and Decline on an open request; Decline needs a reason; Accept runs the request', async () => {
    chat = chatState({ canResolve: true, messages: [message({ type: 'RETURN_REQUEST', toDepartment: 'COSTING', returnRequest: openRequest })] });
    let changed = 0;
    const page = await mount(<TechQuoteChat token="tok" inquiryId="q-1" onChanged={() => (changed += 1)} />);
    assert.ok(page.byTestId('chat-return-status').textContent?.includes('Costing · Open'));
    await page.click(page.byTestId('chat-return-decline'));
    assert.equal((page.byTestId('chat-return-decline-send') as HTMLButtonElement).disabled, true, 'a reason is required');
    await page.type(page.host.querySelector('[aria-label="Reason for declining"]') as HTMLElement, 'The size is right');
    calls.length = 0;
    await page.click(page.byTestId('chat-return-decline-send'));
    assert.deepEqual(sent(/return-requests\/r1\/decline$/)[0].body, { reason: 'The size is right' });
    await page.click(page.byTestId('chat-return-accept'));
    assert.equal(sent(/return-requests\/r1\/accept$/).length, 1);
    assert.equal(changed, 1, 'the page is told to reload after an accept');
    await page.unmount();
  });

  it('negative: a department that is not the owner sees the request but no Accept or Decline', async () => {
    chat = chatState({ canResolve: false, messages: [message({ type: 'RETURN_REQUEST', toDepartment: 'COSTING', returnRequest: openRequest })] });
    const page = await mount(<TechQuoteChat token="tok" inquiryId="q-1" />);
    assert.ok(page.byTestId('chat-return-status'));
    assert.equal(page.all('[data-testid="chat-return-accept"]').length, 0);
    assert.equal(page.all('[data-testid="chat-return-decline"]').length, 0);
    await page.unmount();
  });

  it("Planning does not see Costing's own text, only that it was said", async () => {
    chat = chatState({ messages: [message({ authorDepartment: 'COSTING', authorRole: 'COSTING_USER', content: null, contentHidden: true })] });
    const page = await mount(<TechQuoteChat token="tok" inquiryId="q-1" />);
    assert.ok(page.text().includes("Costing's message is not shown to Planning."));
    assert.ok(!page.text().includes('Please check the core size'));
    await page.unmount();
  });
});

describe('R13-4 clarification and counters on the screen', { skip }, () => {
  let restore: () => void = () => undefined;
  before(() => {
    const dom = installDom(route);
    calls = dom.calls;
    restore = dom.restore;
  });
  after(() => restore());

  it('Sales: topic and question are required; Send to customer posts them; a draft from the Technical Office is offered', async () => {
    clar = {
      canSend: true,
      canDraft: false,
      threads: [{ id: 'd1', kind: 'TO_DRAFT', topic: 'TO_QUESTION_FOR_CUSTOMER', status: 'OPEN', versionNo: 1, createdAt: AT, updatedAt: AT, waitingForSales: false, messages: [{ id: 'x', authorName: 'Eng One', authorRole: 'TECHNICAL_OFFICE_ENGINEER', content: 'Which colour?', createdAt: AT }] }],
    };
    const page = await mount(<ClarificationPanel token="tok" inquiryId="q-1" mode="sales" />);
    assert.equal((page.byTestId('clarification-send') as HTMLButtonElement).disabled, true);
    await page.click(page.byTestId('clarification-use-draft'));
    assert.equal((page.byTestId('clarification-message') as HTMLTextAreaElement).value, 'Which colour?');
    calls.length = 0;
    await page.click(page.byTestId('clarification-send'));
    assert.deepEqual(sent(/\/clarifications$/)[0].body, { topic: 'Question from the Technical Office', message: 'Which colour?', draftId: 'd1' });
    await page.unmount();
  });

  it('Technical Office: no send-to-customer form, only a draft for Sales', async () => {
    clar = { canSend: false, canDraft: true, threads: [] };
    const page = await mount(<ClarificationPanel token="tok" inquiryId="q-1" mode="technical-office" />);
    assert.equal(page.all('[data-testid="clarification-send"]').length, 0);
    await page.type(page.byTestId('clarification-draft-text'), 'Which colour for the sheath?');
    calls.length = 0;
    await page.click(page.byTestId('clarification-draft-send'));
    assert.deepEqual(sent(/\/clarification-drafts$/)[0].body, { question: 'Which colour for the sheath?' });
    await page.unmount();
  });

  it('the four counters show their numbers, and a click opens the list with the same filter', async () => {
    const page = await mount(
      <MemoryRouter>
        <FlowCountersPanel token="tok" audience="TECHNICAL_OFFICE" />
      </MemoryRouter>
    );
    assert.equal(page.byTestId('flow-counter-new').textContent?.replace(/\s/g, ''), '3Newinquiries');
    assert.ok(page.byTestId('flow-counter-returnRequests').textContent?.includes('2'));
    calls.length = 0;
    await page.click(page.byTestId('flow-counter-returnRequests'));
    const list = calls.find((c) => c.method === 'GET' && /technical-office\/quotations/.test(c.url))!;
    assert.ok(/counter=returnRequests/.test(list.url) && /scope=all/.test(list.url), list.url);
    assert.ok(page.byTestId('flow-counter-list').textContent?.includes('INQ-1'));
    await page.unmount();
  });
});
