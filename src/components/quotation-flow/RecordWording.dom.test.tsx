/**
 * Item 6, in a real DOM (jsdom): the Technical Office chat and the earlier-versions table name the record
 * by its type, "Quotation" for a quotation Sales created and "Inquiry" for a customer's (VIP) inquiry.
 * The server is a mocked fetch.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall } from '../cable-build/jsdomHarness';
import { TechQuoteChat } from './TechQuotePanels';
import { InquiryVersionRows } from '../inquiry-quotation/InquiryVersionRows';

const sales = { inquiryProcessSource: 'CREATED_BY_SALES' };
const vip = { inquiryProcessSource: 'CUSTOMER_OVERRIDE', inquiryProcessCode: 'VIP_FAST_TRACK' };

function family(prefix: string, metadata: Record<string, unknown>) {
  return [1, 2].map((n) => ({
    id: `${prefix}-v${n}`,
    inquiryNumber: n === 1 ? `${prefix}26-00019` : `${prefix}26-00019-V${n}`,
    versionNo: n,
    isCurrent: n === 2,
    status: n === 2 ? 'DRAFT' : 'QUOTED',
    createdAt: new Date(2026, 11, n).toISOString(),
    commercialMetadata: { ...metadata, displayInquiryNumber: `${prefix}26-00019` },
    lines: [],
  }));
}

function route(call: FetchCall) {
  if (call.method === 'GET' && /\/quotations\/[^/]+\/chat$/.test(call.url)) return { body: { messages: [], available: true, reason: null } };
  if (call.method === 'GET' && call.url.endsWith('/api/inquiries/QUO-v2/versions')) return { body: { versions: family('QUO', sales) } };
  if (call.method === 'GET' && call.url.endsWith('/api/inquiries/INQ-v2/versions')) return { body: { versions: family('INQ', vip) } };
  return undefined;
}

describe('record wording by type (item 6)', { skip }, () => {
  let restore: () => void = () => undefined;
  before(() => {
    restore = installDom(route).restore;
  });
  after(() => restore());

  it('the Technical Office chat is titled by the record it belongs to', async () => {
    const quotation = await mount(<TechQuoteChat token="tok" inquiryId="q-1" title="Quotation chat" />);
    assert.deepEqual(quotation.all('h3').map((h) => h.textContent), ['Quotation chat']);
    await quotation.unmount();
    const inquiry = await mount(<TechQuoteChat token="tok" inquiryId="i-1" title="Inquiry chat" />);
    assert.deepEqual(inquiry.all('h3').map((h) => h.textContent), ['Inquiry chat']);
    await inquiry.unmount();
    const fallback = await mount(<TechQuoteChat token="tok" inquiryId="q-2" />);
    assert.deepEqual(fallback.all('h3').map((h) => h.textContent), ['Quotation chat']);
    await fallback.unmount();
  });

  it('earlier versions of a Sales quotation show "Quotation No.", of a VIP inquiry "Inquiry No."', async () => {
    const quotation = await mount(<InquiryVersionRows token="tok" inquiryId="QUO-v2" onOpen={() => undefined} />);
    const qHeaders = quotation.all('th').map((th) => th.textContent);
    assert.ok(qHeaders.includes('Quotation No.'), qHeaders.join(' | '));
    assert.ok(quotation.all('td').some((td) => td.textContent === 'QUO26-00019'));
    await quotation.unmount();

    const inquiry = await mount(<InquiryVersionRows token="tok" inquiryId="INQ-v2" onOpen={() => undefined} />);
    const iHeaders = inquiry.all('th').map((th) => th.textContent);
    assert.ok(iHeaders.includes('Inquiry No.'), iHeaders.join(' | '));
    await inquiry.unmount();
  });
});
