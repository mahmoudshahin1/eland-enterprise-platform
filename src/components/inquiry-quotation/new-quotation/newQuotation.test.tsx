/**
 * Item 27: New Quotation (Sales). Picking a customer fills the contact and proposes the customer's default
 * region (still changeable); the quotation is then created with that region and sent on as Sales asked.
 * Rendered with react-dom/server (no DOM library is installed), driving the same reducer the screen uses.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CommercialInquiryDto } from '../../../services/commercialInquiryApiService';
import type { FlowActionInput } from '../../../services/quotationFlowApiService';
import type { IntakeCustomerOption } from '../../../services/rfqIntakeApiService';
import { NewQuotationDetailsForm } from './NewQuotationDetailsForm';
import { NewQuotationRequestSection } from './NewQuotationRequestSection';
import { ReadinessPanel } from './NewQuotationSidePanel';
import {
  EMPTY_DETAILS,
  createNewQuotation,
  detailsReducer,
  filesToKeep,
  PASTED_REQUEST_FILE,
  isReadyToSave,
  neededByWarning,
  readinessChecks,
  stillNeededText,
  type DetailsAction,
  type NewQuotationDetails,
} from './newQuotationModel';

const customer = (over: Partial<IntakeCustomerOption> = {}): IntakeCustomerOption => ({
  id: 'cust-eu',
  code: 'TC-EUR-001',
  name: 'Hanseatic Grid Contractors',
  countryCode: 'DE',
  defaultInquiryProcessCode: 'STANDARD_WORKFLOW',
  defaultCurrency: 'EUR',
  defaultMarketRegion: 'EXPORT_EUROPE',
  paymentTerms: '60 days from invoice',
  contacts: [
    { id: 'p2', name: 'Second Contact', isPrimary: false },
    { id: 'p1', name: 'Lena Vogt', isPrimary: true },
  ],
  ...over,
});

const run = (actions: DetailsAction[], start: NewQuotationDetails = EMPTY_DETAILS) => actions.reduce(detailsReducer, start);

const renderForm = (details: NewQuotationDetails) =>
  renderToStaticMarkup(
    <NewQuotationDetailsForm
      details={details}
      dispatch={() => undefined}
      customerQuery=""
      onCustomerQuery={() => undefined}
      customerOptions={[]}
      customerSearchState="idle"
      onRetryCustomerSearch={() => undefined}
    />
  );

describe('New Quotation: the region defaults from the customer', () => {
  it('picking a customer fills the primary contact and the customer region', () => {
    const d = run([{ type: 'pickCustomer', customer: customer() }]);
    assert.equal(d.contact, 'Lena Vogt');
    assert.deepEqual(d.region, { region: 'EXPORT_EUROPE', source: 'customer' });
  });

  it('the region stays changeable, and a region Sales chose by hand is kept when the customer changes', () => {
    const d = run([
      { type: 'pickCustomer', customer: customer() },
      { type: 'setRegion', region: 'EXPORT_AFRICA' },
      { type: 'clearCustomer' },
      { type: 'pickCustomer', customer: customer({ id: 'cust-local', defaultMarketRegion: 'LOCAL' }) },
    ]);
    assert.deepEqual(d.region, { region: 'EXPORT_AFRICA', source: 'sales' });
    const later = run([{ type: 'pickCustomer', customer: customer() }, { type: 'setRegion', region: '' }, { type: 'pickCustomer', customer: customer({ defaultMarketRegion: 'LOCAL' }) }]);
    assert.equal(later.region.region, '', '"Choose later" picked by hand is kept too');
  });

  it('changing to a customer without a region clears the region the previous customer gave', () => {
    const d = run([
      { type: 'pickCustomer', customer: customer() },
      { type: 'clearCustomer' },
      { type: 'pickCustomer', customer: customer({ id: 'c2', defaultMarketRegion: null, contacts: [] }) },
    ]);
    assert.deepEqual(d.region, { region: '', source: 'none' });
    assert.equal(d.contact, '');
  });

  it('the form shows the customer and the region selected, with where it came from', () => {
    const html = renderForm(run([{ type: 'pickCustomer', customer: customer() }]));
    assert.match(html, /data-testid="intake-customer-chosen"/);
    assert.match(html, /Hanseatic Grid Contractors/);
    assert.match(html, /TC-EUR-001 · DE · Export Europe/);
    assert.match(html, /<option value="EXPORT_EUROPE" selected="">Export Europe<\/option>/);
    assert.match(html, /From the customer(&#x27;|')s default region\. You can change it\./);
    assert.match(html, /Payment<\/dt><dd[^>]*>60 days from invoice/);
    assert.match(html, /Currency<\/dt><dd[^>]*>EUR/);
  });

  it('before a customer is chosen: the search box, required markers, and the region is optional until sending', () => {
    const html = renderForm(EMPTY_DETAILS);
    assert.match(html, /aria-label="Search customer"/);
    assert.match(html, /Customer<span[^>]*> \*<\/span>/);
    assert.match(html, /Needed by<span[^>]*> \*<\/span>/);
    assert.match(html, /<option value="" selected="">Choose later…<\/option>/);
    assert.match(html, /Needed to send to the Technical Office\./);
  });

  it('a customer without a default region says so under Region', () => {
    const html = renderForm(run([{ type: 'pickCustomer', customer: customer({ defaultMarketRegion: null }) }]));
    assert.match(html, /This customer has no default region/);
  });
});

describe('New Quotation: the request and readiness', () => {
  it('Sales gives the request as files or text; the page offers no cable, no quantity and no agent', () => {
    const html = renderToStaticMarkup(<NewQuotationRequestSection files={[new File(['abc'], 'BOQ.xlsx')]} onFiles={() => undefined} pasted="" onPasted={() => undefined} />);
    assert.match(html, /type="file"/);
    assert.match(html, /Or paste the request/);
    assert.match(html, /BOQ\.xlsx<\/span><span[^>]*>3 B/);
    assert.doesNotMatch(html, /Add from catalog|Read with agent|Accept all exact|Quantity|Use this|<table|<details/);
  });

  it('readiness lists what is missing, then nothing once every rule is met; a file or the pasted text is enough', () => {
    let details = run([{ type: 'pickCustomer', customer: customer() }]);
    let checks = readinessChecks(details, 0);
    assert.deepEqual(checks.map((c) => c.ok), [true, false, false]);
    assert.match(stillNeededText(checks) ?? '', /Needed-by date set; The customer's request attached \(a file or pasted text\)/);
    const html = renderToStaticMarkup(<ReadinessPanel checks={checks} />);
    assert.match(html, /1 of 3/);
    assert.match(html, /Missing: <\/span>Needed-by date set/);

    details = detailsReducer(details, { type: 'setText', field: 'neededBy', value: '2027-01-20' });
    assert.equal(isReadyToSave(readinessChecks(details, 0)), false, 'no file and no text');
    for (const files of [filesToKeep([new File(['x'], 'BOQ.xlsx')], ''), filesToKeep([], '4x240 Cu XLPE - 2 km')]) {
      checks = readinessChecks(details, files.length);
      assert.equal(isReadyToSave(checks), true);
      assert.equal(stillNeededText(checks), undefined);
    }
    assert.equal(checks.some((c) => /quantity|cable|line/i.test(c.text)), false, 'nothing asks for a cable or a quantity');
  });

  it('the pasted request is kept as a text file beside the attached files', async () => {
    const boq = new File(['x'], 'BOQ.xlsx');
    assert.deepEqual(filesToKeep([boq], '  '), [boq]);
    const kept = filesToKeep([boq], ' 4x240 Cu XLPE - 2 km ');
    assert.deepEqual(kept.map((f) => f.name), ['BOQ.xlsx', PASTED_REQUEST_FILE]);
    assert.equal(await kept[1].text(), '4x240 Cu XLPE - 2 km');
  });

  it('a needed-by date in the past is pointed out', () => {
    assert.equal(neededByWarning('2026-12-01', '2026-12-17'), 'This date has already passed.');
    assert.equal(neededByWarning('2026-12-17', '2026-12-17'), null);
    assert.equal(neededByWarning('', '2026-12-17'), null);
  });
});

describe('New Quotation: creating the quotation after picking the customer', () => {
  const fakeDeps = (log: { create: unknown[]; routing: unknown[]; actions: FlowActionInput[] }) => ({
    createInquiry: async (input: unknown) => {
      log.create.push(input);
      return { id: 'inq-new', inquiryNumber: 'INQ26-00077' } as CommercialInquiryDto;
    },
    setRouting: async (_id: string, input: unknown) => void log.routing.push(input),
    upload: async () => undefined,
    runAction: async (_id: string, input: FlowActionInput) => void log.actions.push(input),
  });

  const readyInput = () => {
    const details = run([
      { type: 'pickCustomer', customer: customer() },
      { type: 'setText', field: 'neededBy', value: '2027-01-20' },
      { type: 'setText', field: 'project', value: 'Hamburg substation' },
      { type: 'setPriority', priority: 'URGENT' },
    ]);
    return { details, files: [new File(['a'], 'BOQ.xlsx'), new File(['b'], 'Spec.pdf')], question: '' };
  };

  it('Send to Technical Office creates it for the customer with the customer region and sends it', async () => {
    const log = { create: [] as unknown[], routing: [] as unknown[], actions: [] as FlowActionInput[] };
    const result = await createNewQuotation(fakeDeps(log), 'technical_office', readyInput());
    assert.equal(result.sent, true);
    assert.equal(result.inquiry.inquiryNumber, 'INQ26-00077');
    assert.deepEqual(log.create[0], {
      customerMasterId: 'cust-eu',
      contactPerson: 'Lena Vogt',
      customerReference: undefined,
      requestedDeliveryDate: '2027-01-20',
      projectName: 'Hamburg substation',
      notes: undefined,
    });
    assert.deepEqual(log.routing, [{ marketRegion: 'EXPORT_EUROPE', priority: 'URGENT' }]);
    assert.deepEqual(log.actions, [{ action: 'send_to_technical_office', marketRegion: 'EXPORT_EUROPE', priority: 'URGENT' }]);
  });

  it('Save draft keeps the region from the customer and sends nothing', async () => {
    const log = { create: [] as unknown[], routing: [] as unknown[], actions: [] as FlowActionInput[] };
    const result = await createNewQuotation(fakeDeps(log), 'draft', readyInput());
    assert.equal(result.sent, false);
    assert.equal(result.notice, undefined);
    assert.deepEqual(log.routing, [{ marketRegion: 'EXPORT_EUROPE', priority: 'URGENT' }]);
    assert.equal(log.actions.length, 0);
  });

  it('a region changed by Sales is the one saved', async () => {
    const log = { create: [] as unknown[], routing: [] as unknown[], actions: [] as FlowActionInput[] };
    const input = readyInput();
    input.details = detailsReducer(input.details, { type: 'setRegion', region: 'LOCAL' });
    await createNewQuotation(fakeDeps(log), 'technical_office', input);
    assert.deepEqual(log.actions, [{ action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'URGENT' }]);
  });

  it('the files are kept on the quotation before it is sent, and no cable line is saved', async () => {
    const log = { create: [] as unknown[], routing: [] as unknown[], actions: [] as FlowActionInput[] };
    const uploaded: string[] = [];
    const deps = { ...fakeDeps(log), upload: async (_id: string, f: File) => void uploaded.push(f.name) };
    const result = await createNewQuotation(deps, 'technical_office', readyInput());
    assert.equal(result.sent, true);
    assert.deepEqual(uploaded, ['BOQ.xlsx', 'Spec.pdf']);
    assert.equal(log.actions.length, 1);
  });

  it('one file did not save: it stays a draft and says so', async () => {
    const log = { create: [] as unknown[], routing: [] as unknown[], actions: [] as FlowActionInput[] };
    const deps = { ...fakeDeps(log), upload: async (_id: string, f: File) => { if (f.name === 'Spec.pdf') throw new Error('Too large'); } };
    const result = await createNewQuotation(deps, 'technical_office', readyInput());
    assert.equal(result.sent, false);
    assert.equal(log.actions.length, 0);
    assert.match(result.notice ?? '', /Spec\.pdf \(Too large\).*saved as a draft and not sent/);
  });
});
