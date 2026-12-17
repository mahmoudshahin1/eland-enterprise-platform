/**
 * Item 27, pressed in a real DOM (jsdom) with a mocked server: the New Quotation customer picker as Sales
 * uses it, driven by the real useNewQuotation hook and NewQuotationDetailsForm.
 * - It is an ARIA combobox: required, expanded only with a list, the highlighted customer announced.
 * - The search failed state offers "Try again"; an unknown name says nothing matches.
 * - Up/Down move through the customers, Enter picks, Escape closes the list.
 * - "Change" clears the customer and puts the cursor back in the search field.
 * - A region Sales chose by hand still shows the customer's default region.
 * - Two attached files with the same name are two chips; Remove takes away only the one pressed, and the
 *   file field is cleared after a pick so the same file can be attached again.
 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type TestUser } from '../../dashboard/domTestHarness';
import type { IntakeCustomerOption } from '../../../services/rfqIntakeApiService';
import { NewQuotationDetailsForm } from './NewQuotationDetailsForm';
import { NewQuotationLinesSection } from './NewQuotationLinesSection';
import { useNewQuotation } from './useNewQuotation';

const sales: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };

const customer = (id: string, name: string, region: IntakeCustomerOption['defaultMarketRegion']): IntakeCustomerOption => ({
  id,
  code: id.toUpperCase(),
  name,
  countryCode: 'DE',
  defaultInquiryProcessCode: 'STANDARD_WORKFLOW',
  defaultCurrency: 'EUR',
  defaultMarketRegion: region,
  paymentTerms: '60 days',
  contacts: [{ id: `${id}-c`, name: `${name} Buyer`, isPrimary: true }],
});

const CUSTOMERS = [
  customer('tc-eur-001', 'Hanseatic Grid Contractors', 'EXPORT_EUROPE'),
  customer('tc-afr-002', 'Great Grid Africa', 'EXPORT_AFRICA'),
  customer('tc-loc-003', 'Delta Power Contracting', 'LOCAL'),
];

/** The details section of New Quotation with its real state hook. */
const Harness: React.FC = () => {
  const nq = useNewQuotation(() => undefined);
  return (
    <NewQuotationDetailsForm
      details={nq.details}
      dispatch={nq.dispatch}
      customerQuery={nq.customerQuery}
      onCustomerQuery={nq.setCustomerQuery}
      customerOptions={nq.customerOptions}
      customerSearchState={nq.customerSearchState}
      onRetryCustomerSearch={nq.retryCustomerSearch}
    />
  );
};

describe('New Quotation customer picker (jsdom)', { skip }, () => {
  let failSearch = true;
  let dom: ReturnType<typeof installDom>;

  beforeEach(() => {
    failSearch = true;
    dom = installDom(sales, (call) => {
      if (!call.url.startsWith('/api/rfq-intake/customers')) return undefined;
      if (failSearch) return { status: 500, body: { error: 'down' } };
      const q = decodeURIComponent(call.url.split('q=')[1] || '').toLowerCase();
      return { body: { customers: CUSTOMERS.filter((c) => !q || c.name.toLowerCase().includes(q)) } };
    });
  });
  afterEach(() => dom.restore());

  it('search, failure and Try again, no match, keyboard pick, Escape and Change', async () => {
    const { act } = await import('react');
    const page = await mount(<Harness />, '/internal/new-quotation');
    const input = () => page.host.querySelector<HTMLInputElement>('input[aria-label="Search customer"]')!;
    const listbox = () => page.host.querySelector<HTMLElement>('[role="listbox"]');
    const options = () => page.all('[role="option"]');
    const key = async (k: string) => {
      await act(async () => {
        input().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      });
    };
    const type = async (value: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(input(), value);
        input().dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    const focus = async () => {
      await act(async () => input().focus());
    };

    // A combobox, marked required (the "*" is only visual), closed until it is used.
    assert.equal(input().getAttribute('role'), 'combobox');
    assert.equal(input().getAttribute('aria-required'), 'true');
    assert.equal(input().getAttribute('aria-expanded'), 'false');
    const neededBy = page.host.querySelector<HTMLInputElement>('input[type="date"]')!;
    assert.equal(neededBy.getAttribute('aria-required'), 'true');

    // The search fails: the list says so and offers Try again, which searches again.
    await focus();
    await page.waitFor(() => /could not be loaded/.test(page.text()), 'the search error');
    assert.ok(page.host.querySelector('[role="alert"]'));
    failSearch = false;
    await page.click(page.button('Try again'));
    await page.waitFor(() => options().length === 3, 'all customers after Try again');
    assert.equal(input().getAttribute('aria-expanded'), 'true');
    assert.equal(input().getAttribute('aria-controls'), listbox()!.id);
    assert.equal(page.all('[role="option"] button').length, 0, 'options are not buttons inside a listbox');

    // An unknown name: nothing matches, and the combobox is not expanded over an empty list.
    await type('zzz');
    await page.waitFor(() => /No active customer matches "zzz"/.test(page.text()), 'the empty state');
    assert.equal(input().getAttribute('aria-expanded'), 'false');

    // Two matches: Down, Down, Up highlights the first again; Enter picks it.
    await type('grid');
    await page.waitFor(() => options().length === 2, 'two grid customers');
    assert.equal(input().getAttribute('aria-activedescendant'), null);
    await key('ArrowDown');
    assert.equal(input().getAttribute('aria-activedescendant'), options()[0].id);
    assert.equal(options()[0].getAttribute('aria-selected'), 'true');
    await key('ArrowDown');
    assert.equal(input().getAttribute('aria-activedescendant'), options()[1].id);
    assert.equal(options()[0].getAttribute('aria-selected'), 'false');
    await key('ArrowDown');
    assert.equal(input().getAttribute('aria-activedescendant'), options()[0].id, 'Down wraps to the first');
    await key('ArrowUp');
    assert.equal(input().getAttribute('aria-activedescendant'), options()[1].id, 'Up wraps to the last');
    await key('ArrowUp');
    await key('Enter');
    await page.waitFor(() => Boolean(page.host.querySelector('[data-testid="intake-customer-chosen"]')), 'the chosen customer');
    assert.match(page.byTestId('intake-customer-chosen').textContent || '', /Hanseatic Grid Contractors/);
    const region = page.host.querySelector<HTMLSelectElement>('select[aria-label="Region"]')!;
    assert.equal(region.value, 'EXPORT_EUROPE', "the customer's default region fills in");

    // Sales changes the region by hand: the hint still names the customer's default.
    await act(async () => {
      region.value = 'LOCAL';
      region.dispatchEvent(new Event('change', { bubbles: true }));
    });
    assert.match(page.text(), /Chosen for this quotation\. Customer default: Export Europe\./);

    // Change: the customer goes and the cursor is back in an empty search field.
    await page.click(page.button(/Change/));
    await page.waitFor(() => Boolean(input()), 'the search field');
    assert.equal(document.activeElement, input(), 'the search field has the focus');
    assert.equal(input().value, '');

    // Escape closes an open list.
    await type('grid');
    await page.waitFor(() => options().length === 2, 'the list again');
    await key('ArrowDown');
    await key('Escape');
    assert.equal(listbox(), null);
    assert.equal(input().getAttribute('aria-expanded'), 'false');
    assert.equal(input().getAttribute('aria-activedescendant'), null);
    // Enter with the list closed picks nothing.
    await key('Enter');
    assert.equal(page.host.querySelector('[data-testid="intake-customer-chosen"]'), null);

    // A click on an option still picks it.
    await key('ArrowDown');
    assert.ok(listbox());
    await page.click(options()[1]);
    await page.waitFor(() => Boolean(page.host.querySelector('[data-testid="intake-customer-chosen"]')), 'the clicked customer');
    assert.match(page.byTestId('intake-customer-chosen').textContent || '', /Great Grid Africa/);
    await page.unmount();
  });

  it('file chips: same-name files stay apart, Remove takes one, the file field is cleared after a pick', async () => {
    const { act } = await import('react');
    const Lines: React.FC = () => {
      const [files, setFiles] = React.useState<File[]>([new File(['a'], 'boq.xlsx'), new File(['b'], 'boq.xlsx')]);
      return (
        <NewQuotationLinesSection
          files={files}
          onFiles={setFiles}
          pasted=""
          onPasted={() => undefined}
          preview={null}
          choices={{}}
          onChoice={() => undefined}
          reading={false}
          disabled={false}
          onRead={() => undefined}
        />
      );
    };
    const page = await mount(<Lines />, '/internal/new-quotation');
    const chips = () => page.all('button[aria-label="Remove boq.xlsx"]');
    assert.equal(chips().length, 2);
    await page.click(chips()[1]);
    assert.equal(chips().length, 1, 'only the pressed chip goes');

    const picker = page.host.querySelector<HTMLInputElement>('input[type="file"]')!;
    let cleared = false;
    Object.defineProperty(picker, 'files', { configurable: true, value: [new File(['c'], 'spec.pdf')] });
    Object.defineProperty(picker, 'value', {
      configurable: true,
      get: () => (cleared ? '' : 'C:\\fakepath\\spec.pdf'),
      set: (v: string) => {
        if (v === '') cleared = true;
      },
    });
    await act(async () => {
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    });
    assert.ok(page.all('button[aria-label="Remove spec.pdf"]').length === 1, 'the picked file is attached');
    assert.equal(cleared, true, 'the file field is cleared after the pick');
    await page.unmount();
  });
});
