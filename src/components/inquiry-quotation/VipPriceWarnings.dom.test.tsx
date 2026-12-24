/**
 * Owner decision 24 Dec, in a real DOM (jsdom) with a mocked server: the VIP (Eland) customer reads the missing-data
 * warning where the calculated price shows, after Calculate and on the offer view, open and in words. Once on a screen,
 * gone when nothing is missing, and nothing else on the screen changes.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { CommercialInquiryDetail } from './CommercialInquiryDetail';
import { VipCommercialOfferDocumentViewer } from './VipCommercialOfferDocumentViewer';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';

const eland: TestUser = { id: 'c1', fullName: 'Eland Buyer', roles: ['CUSTOMER_ADMIN'], permissions: {}, userType: 'customer' };
const pathOf = (url: string) => url.split('?')[0];

const WORDS = [
  'No approved pricing rule: this price is the cost, with no margin.',
  'No exchange rate for EUR: amounts were converted at 1. Check before using this price.',
];

const inquiry = (over: Record<string, unknown> = {}) => ({
  id: 'inq-1',
  inquiryNumber: 'INQ26-00901',
  customerId: 'c1',
  customerName: 'Eland',
  inquiryDate: '2026-12-01',
  currency: 'EUR',
  status: 'DRAFT',
  incoterms: 'FOB',
  versionNo: 1,
  isCurrent: true,
  commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK', workflowChannel: 'V2_CONFIGURATION', portalLifecycle: 'NOT_SUBMITTED' },
  lines: [{ id: 'l-1', lineNumber: 1, materialNumber: 'MAT-01', cableDescription: 'Cable', requestedQuantity: 1, requestedLengthMeters: 1000, cuttingLengthMeters: 1000, commercialLineTotal: 12500 }],
  quotations: [],
  ...over,
});

const quotation = (priceWarnings?: string[]) => ({
  id: 'q-1',
  quotationNumber: 'Draft',
  versionNo: 1,
  status: 'DRAFT',
  issuedAt: null,
  sellingPrice: 12500,
  currency: 'EUR',
  lines: [{ id: 'ql-1', lineNumber: 1, itemDescription: 'Cable', plannedLengthM: 1000, sellingPrice: 12500 }],
  ...(priceWarnings ? { priceWarnings } : {}),
});

/** The server: `before` is on the stored quotation, `after` is what Calculate leaves on it. */
const route = (warned: { before?: string[]; after?: string[]; quotationRefused?: boolean }) => {
  let calculated = false;
  return (call: FetchCall) => {
    const p = pathOf(call.url);
    if (p === '/api/inquiries/inq-1' && call.method === 'GET') return { body: { inquiry: inquiry() } };
    if (p === '/api/v2/inquiries/inq-1/quotation' && call.method === 'GET') {
      if (warned.quotationRefused) return { status: 403, body: { error: 'Not allowed.' } };
      return { body: { quotation: quotation(calculated ? warned.after : warned.before) } };
    }
    if (p === '/api/v2/inquiries/inq-1/calculate' && call.method === 'POST') {
      calculated = true;
      return {
        body: {
          result: {
            status: 'COMPLETED', inquiryId: 'inq-1', inquiryNumber: 'INQ26-00901', gates: [], blockingReasons: [], optionalComponents: [], optionalWarnings: [], lines: [],
            quotation: { id: 'q-1', quotationNumber: 'Draft', versionNo: 1, status: 'DRAFT', created: true }, financialOffer: { id: 'o-1', inquiryTotal: '12500', created: true },
            decision5Status: 'SIGNED', idempotent: false, ...(warned.after ? { priceWarnings: warned.after } : {}),
          },
        },
      };
    }
    return undefined;
  };
};

type Ui = Awaited<ReturnType<typeof mount>>;
const boxes = (ui: Ui) => ui.all('[data-testid="price-missing-data-warning"]');
const sentences = (box: HTMLElement) => Array.from(box.querySelectorAll('li')).map((li) => li.textContent);
const isOpen = (box: HTMLElement) => box.closest('details, [hidden], [aria-hidden="true"], [inert]') === null;
const openOffer = async (ui: Ui) => {
  await ui.click(ui.button('Commercial offer'));
  await ui.waitFor(() => Boolean(ui.host.querySelector('.vip-commercial-offer-panel')), 'the offer view');
};
const calculate = async (ui: Ui, dom: ReturnType<typeof installDom>) => {
  await ui.click(ui.all('[data-action="inquiry-calculate"]')[0]);
  await ui.waitFor(() => dom.calls.some((c) => c.method === 'POST' && pathOf(c.url).endsWith('/calculate')), 'Calculate');
};

describe('VIP offer view: price worked out with missing data', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const view = async (priceWarnings?: string[]) => {
    const dom = installDom(eland, () => undefined);
    restore = dom.restore;
    return mount(<VipCommercialOfferDocumentViewer inquiry={inquiry() as unknown as CommercialInquiryDto} quotation={quotation(priceWarnings) as never} jwtToken={null} />, '/');
  };

  it('says Warning and both sentences above the offer, with the offer still closed', async () => {
    const ui = await view(WORDS);
    const [box] = boxes(ui);
    assert.equal(boxes(ui).length, 1);
    assert.equal(box.getAttribute('role'), 'alert');
    assert.match(box.textContent || '', /^Warning/);
    assert.deepEqual(sentences(box), WORDS);
    assert.ok(box.querySelector('svg'), 'an icon with the words, not colour alone');
    assert.equal(isOpen(box), true, 'read without opening anything');
    const offer = ui.host.querySelector('.vip-document-panel-content')!;
    assert.equal(offer.getAttribute('aria-hidden'), 'true', 'the offer itself is still closed');
    assert.ok(box.compareDocumentPosition(offer) & Node.DOCUMENT_POSITION_FOLLOWING, 'read before the offer');
    assert.equal(offer.querySelector('[data-testid="price-missing-data-warning"]'), null, 'not inside the document');
    await ui.unmount();
  });

  it('nothing missing: the offer view is as it was', async () => {
    const ui = await view();
    assert.equal(boxes(ui).length, 0);
    await ui.unmount();
  });
});

describe('VIP customer inquiry screen: price worked out with missing data', { skip }, () => {
  let restore: (() => void) | null = null;
  const savedCustomEvent = Object.getOwnPropertyDescriptor(globalThis, 'CustomEvent');
  afterEach(() => {
    restore?.();
    restore = null;
    if (savedCustomEvent) Object.defineProperty(globalThis, 'CustomEvent', savedCustomEvent);
  });

  const open = async (warned: Parameters<typeof route>[0]) => {
    const dom = installDom(eland, route(warned));
    restore = dom.restore;
    // The page tells other screens with a CustomEvent after Calculate: use the jsdom window's own constructor.
    Object.defineProperty(globalThis, 'CustomEvent', { value: window.CustomEvent, configurable: true, writable: true });
    // jsdom does not scroll; the offer button scrolls to the workspace.
    window.HTMLElement.prototype.scrollIntoView = () => undefined;
    const ui = await mount(<CommercialInquiryDetail inquiryId="inq-1" onBack={() => undefined} portalMode="customer" />, '/');
    await ui.waitFor(() => /INQ26-00901/.test(ui.text()), 'the inquiry');
    await ui.waitFor(() => dom.calls.some((c) => pathOf(c.url).endsWith('/inq-1/quotation')), 'the quotation read');
    return { ui, dom };
  };

  it('shows it once, on the screen the customer opens and on the offer view, with no approval asked', async () => {
    const { ui } = await open({ before: WORDS });
    await ui.waitFor(() => boxes(ui).length > 0, 'the warning');
    assert.equal(boxes(ui).length, 1);
    assert.deepEqual(sentences(boxes(ui)[0]), WORDS);
    assert.equal(isOpen(boxes(ui)[0]), true);
    await openOffer(ui);
    assert.equal(boxes(ui).length, 1, 'the offer view carries it: once, not twice');
    assert.equal(isOpen(boxes(ui)[0]), true);
    assert.equal(ui.host.querySelector('[data-testid="v2-quotation-section"]'), null, 'no staff pricing panel for the customer');
    assert.equal(ui.all('button').some((b) => /approve pricing|^issue$/i.test(b.textContent?.trim() || '')), false);
    await ui.unmount();
  });

  it('after Calculate, the warning of the new price is on the screen', async () => {
    const { ui, dom } = await open({ after: WORDS });
    assert.equal(boxes(ui).length, 0, 'nothing missing before');
    await calculate(ui, dom);
    await ui.waitFor(() => boxes(ui).length > 0, 'the warning of the result');
    assert.equal(boxes(ui).length, 1);
    assert.deepEqual(sentences(boxes(ui)[0]), WORDS);
    await ui.unmount();
  });

  it("the Calculate answer's own warning shows where the quotation cannot be read, on the offer view too", async () => {
    const { ui, dom } = await open({ after: WORDS, quotationRefused: true });
    await calculate(ui, dom);
    await ui.waitFor(() => boxes(ui).length > 0, 'the warning of the result');
    await openOffer(ui);
    assert.equal(boxes(ui).length, 1);
    assert.deepEqual(sentences(boxes(ui)[0]), WORDS);
    await ui.unmount();
  });

  it('nothing missing: no warning on any of its screens', async () => {
    const { ui, dom } = await open({});
    assert.equal(boxes(ui).length, 0);
    await openOffer(ui);
    assert.equal(boxes(ui).length, 0);
    await calculate(ui, dom);
    assert.equal(boxes(ui).length, 0);
    await ui.unmount();
  });
});
