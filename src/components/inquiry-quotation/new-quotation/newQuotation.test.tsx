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
import type { IntakeCandidateDto, IntakeCommitLine, IntakeCustomerOption, IntakeProposalDto } from '../../../services/rfqIntakeApiService';
import { NewQuotationDetailsForm } from './NewQuotationDetailsForm';
import { NewQuotationLinesSection } from './NewQuotationLinesSection';
import { ReadinessPanel } from './NewQuotationSidePanel';
import {
  EMPTY_DETAILS,
  chosenProposals,
  createNewQuotation,
  detailsReducer,
  filesToKeep,
  PASTED_REQUEST_FILE,
  duplicateCableCodes,
  initialChoices,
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

const candidate = (materialNumber: string, over: Partial<IntakeCandidateDto> = {}): IntakeCandidateDto => ({
  source: 'CABLE_MASTER', id: materialNumber, materialNumber, description: 'Cable', reference: materialNumber, exactMaterialNumber: false, matchPercent: 92, parameterScore: 92,
  textSimilarity: 60, exact: false, coreMatch: true, matched: [], differences: [], unknown: [], materialNumberConflict: false, ...over,
});

const proposal = (lineNo: number, over: Partial<IntakeProposalDto> = {}): IntakeProposalDto => ({
  lineNo,
  text: `4x240 Cu XLPE SWA PVC 0.6/1kV line ${lineNo}`,
  parsed: {} as IntakeProposalDto['parsed'],
  quantity: 2,
  uom: 'KM',
  outcome: 'EXISTS',
  confidence: 92,
  reason: 'Every parameter matches.',
  materialNumber: null,
  candidates: [candidate(`MAT-${lineNo}`)],
  questions: [],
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
    assert.match(html, /60 days from invoice · EUR/);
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

describe('New Quotation: lines, readiness and empty states', () => {
  it('no lines yet: an empty state, and the read button needs a file or pasted lines', () => {
    const html = renderToStaticMarkup(
      <NewQuotationLinesSection files={[]} onFiles={() => undefined} pasted="" onPasted={() => undefined} preview={null} choices={{}} onChoice={() => undefined} reading={false} disabled={false} onRead={() => undefined} />
    );
    assert.match(html, /data-testid="intake-lines-empty"/);
    assert.match(html, /No lines yet/);
    assert.match(html, /<button type="button" class="eq-btn" disabled=""[^>]*>.*Read with agent/);
  });

  it('readiness lists what is missing, then nothing once every rule is met', () => {
    const proposals = [proposal(1), proposal(2, { quantity: null }), proposal(3, { outcome: 'NEEDS_INFO' })];
    const choices = initialChoices(proposals);
    assert.deepEqual(Object.values(choices).map((c) => [c.use, c.materialNumber, c.requestDesign]), [[false, null, false], [false, null, false], [false, null, false]], 'nothing is chosen until a person chooses');
    assert.equal(choices[2].quantity, '', 'a missing quantity is never guessed');
    // Sales presses Use this on lines 1 and 2.
    for (const n of [1, 2]) choices[n] = { ...choices[n], use: true, materialNumber: `MAT-${n}` };
    let details = run([{ type: 'pickCustomer', customer: customer() }]);
    let checks = readinessChecks(details, chosenProposals(proposals, choices), choices);
    assert.deepEqual(checks.map((c) => c.ok), [true, false, true, false]);
    assert.match(stillNeededText(checks) ?? '', /Needed-by date set; Every chosen line has a confirmed quantity/);
    const html = renderToStaticMarkup(<ReadinessPanel checks={checks} />);
    assert.match(html, /2 of 4/);
    assert.match(html, /Missing: <\/span>Needed-by date set/);

    details = detailsReducer(details, { type: 'setText', field: 'neededBy', value: '2027-01-20' });
    choices[2] = { ...choices[2], quantity: '1.5' };
    checks = readinessChecks(details, chosenProposals(proposals, choices), choices);
    assert.equal(stillNeededText(checks), undefined);
  });

  it('no cable line is needed: a file or the pasted request is enough, and nothing asks for a quantity', () => {
    const details = run([{ type: 'pickCustomer', customer: customer() }, { type: 'setText', field: 'neededBy', value: '2027-01-20' }]);
    assert.match(stillNeededText(readinessChecks(details, [], {}, 0)) ?? '', /The customer's request attached/);
    const checks = readinessChecks(details, [], {}, 1);
    assert.equal(isReadyToSave(checks), true);
    assert.equal(checks.some((c) => /quantity/.test(c.text)), false);
  });

  it('the pasted request is kept as a text file beside the attached files', async () => {
    const boq = new File(['x'], 'BOQ.xlsx');
    assert.deepEqual(filesToKeep([boq], '  '), [boq]);
    const kept = filesToKeep([boq], ' 4x240 Cu XLPE - 2 km ');
    assert.deepEqual(kept.map((f) => f.name), ['BOQ.xlsx', PASTED_REQUEST_FILE]);
    assert.equal(await kept[1].text(), '4x240 Cu XLPE - 2 km');
  });

  it('the cable lines are optional: closed, and the attach box stays outside them', () => {
    const html = renderToStaticMarkup(
      <NewQuotationLinesSection files={[]} onFiles={() => undefined} pasted="" onPasted={() => undefined} preview={null} choices={{}} onChoice={() => undefined} reading={false} disabled={false} onRead={() => undefined} />
    );
    assert.match(html, /<details class="[^"]*" data-testid="intake-optional-lines">/, 'not open');
    assert.ok(html.indexOf('type="file"') < html.indexOf('<details'), 'files come first');
    assert.ok(html.indexOf('Read with agent') > html.indexOf('<details'));
  });

  it('two chosen lines on the same cable: a warning that does not block saving (the server accepts it)', () => {
    const proposals = [
      proposal(1, { outcome: 'EXISTS' }),
      proposal(2, { outcome: 'CLOSE' }),
      proposal(3, { outcome: 'NEW_DESIGN' }),
      proposal(4, { outcome: 'EXISTS' }),
    ];
    const choices = {
      1: { use: true, quantity: '1', uom: 'KM' as const, materialNumber: 'CBL-001', requestDesign: false },
      2: { use: true, quantity: '2', uom: 'KM' as const, materialNumber: ' CBL-001 ', requestDesign: false },
      3: { use: true, quantity: '1', uom: 'KM' as const, materialNumber: 'CBL-001', requestDesign: true },
      4: { use: true, quantity: '1', uom: 'KM' as const, materialNumber: 'CBL-004', requestDesign: false },
    };
    assert.deepEqual(duplicateCableCodes(proposals, choices), ['CBL-001'], 'EXISTS and CLOSE lines count; a new-design line is not saved with a cable');
    const details = detailsReducer(run([{ type: 'pickCustomer', customer: customer() }]), { type: 'setText', field: 'neededBy', value: '2027-01-20' });
    const checks = readinessChecks(details, proposals, choices);
    const warning = checks.find((c) => c.warning);
    assert.ok(warning, 'a warning is listed');
    assert.equal(warning.ok, false);
    assert.match(warning.text, /The same cable is on more than one chosen line: CBL-001\. Check this is intended; you can still save\./);
    assert.equal(isReadyToSave(checks), true, 'the warning does not block saving');
    assert.equal(stillNeededText(checks), undefined, 'and is not listed as still needed');
    const html = renderToStaticMarkup(<ReadinessPanel checks={checks} />);
    assert.match(html, /4 of 4/, 'the count is of the required checks only');
    assert.match(html, /Warning: <\/span>The same cable/);

    // An unticked line does not count, and a missing check still blocks.
    const unticked = chosenProposals(proposals, { ...choices, 2: { ...choices[2], use: false } });
    assert.deepEqual(duplicateCableCodes(unticked, choices), []);
    assert.equal(readinessChecks(details, unticked, choices).some((c) => c.warning), false);
    const noDate = readinessChecks({ ...details, neededBy: '' }, proposals, choices);
    assert.equal(isReadyToSave(noDate), false);
  });

  it('a needed-by date in the past is pointed out', () => {
    assert.equal(neededByWarning('2026-12-01', '2026-12-17'), 'This date has already passed.');
    assert.equal(neededByWarning('2026-12-17', '2026-12-17'), null);
    assert.equal(neededByWarning('', '2026-12-17'), null);
  });
});

describe('New Quotation: creating the quotation after picking the customer', () => {
  const fakeDeps = (log: { create: unknown[]; commit: IntakeCommitLine[][]; routing: unknown[]; actions: FlowActionInput[] }) => ({
    createInquiry: async (input: unknown) => {
      log.create.push(input);
      return { id: 'inq-new', inquiryNumber: 'INQ26-00077' } as CommercialInquiryDto;
    },
    commit: async (_id: string, lines: IntakeCommitLine[]) => void log.commit.push(lines),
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
    const proposals = [proposal(1), proposal(2, { outcome: 'NEW_DESIGN', candidates: [] })];
    const choices = initialChoices(proposals);
    // Sales presses Use this on line 1 and ticks the design request on line 2.
    choices[1] = { ...choices[1], use: true, materialNumber: 'MAT-1' };
    choices[2] = { ...choices[2], use: true, requestDesign: true };
    return { details, chosen: chosenProposals(proposals, choices), choices, files: [], question: '' };
  };

  it('Send to Technical Office creates it for the customer with the customer region and sends it', async () => {
    const log = { create: [] as unknown[], commit: [] as IntakeCommitLine[][], routing: [] as unknown[], actions: [] as FlowActionInput[] };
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
    assert.deepEqual(log.commit[0].map((l) => [l.lineNo, l.materialNumber, l.requestDesign]), [
      [1, 'MAT-1', false],
      [2, null, true],
    ]);
    assert.deepEqual(log.routing, [{ marketRegion: 'EXPORT_EUROPE', priority: 'URGENT' }]);
    assert.deepEqual(log.actions, [{ action: 'send_to_technical_office', marketRegion: 'EXPORT_EUROPE', priority: 'URGENT' }]);
  });

  it('Save draft keeps the region from the customer and sends nothing', async () => {
    const log = { create: [] as unknown[], commit: [] as IntakeCommitLine[][], routing: [] as unknown[], actions: [] as FlowActionInput[] };
    const result = await createNewQuotation(fakeDeps(log), 'draft', readyInput());
    assert.equal(result.sent, false);
    assert.equal(result.notice, undefined);
    assert.deepEqual(log.routing, [{ marketRegion: 'EXPORT_EUROPE', priority: 'URGENT' }]);
    assert.equal(log.actions.length, 0);
  });

  it('a region changed by Sales is the one saved', async () => {
    const log = { create: [] as unknown[], commit: [] as IntakeCommitLine[][], routing: [] as unknown[], actions: [] as FlowActionInput[] };
    const input = readyInput();
    input.details = detailsReducer(input.details, { type: 'setRegion', region: 'LOCAL' });
    await createNewQuotation(fakeDeps(log), 'technical_office', input);
    assert.deepEqual(log.actions, [{ action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'URGENT' }]);
  });

  const filesOnly = () => ({ ...readyInput(), chosen: [], choices: {}, files: [new File(['a'], 'BOQ.xlsx'), new File(['b'], 'Spec.pdf')] });

  it('customer data and files only: no line is saved, the files are kept, and it is sent', async () => {
    const log = { create: [] as unknown[], commit: [] as IntakeCommitLine[][], routing: [] as unknown[], actions: [] as FlowActionInput[] };
    const uploaded: string[] = [];
    const deps = { ...fakeDeps(log), upload: async (_id: string, f: File) => void uploaded.push(f.name) };
    const result = await createNewQuotation(deps, 'technical_office', filesOnly());
    assert.equal(result.sent, true);
    assert.equal(log.commit.length, 0, 'the server refuses an empty list of lines, so it is not called');
    assert.deepEqual(uploaded, ['BOQ.xlsx', 'Spec.pdf']);
    assert.equal(log.actions.length, 1);
  });

  it('files only and one file did not save: it stays a draft and says so', async () => {
    const log = { create: [] as unknown[], commit: [] as IntakeCommitLine[][], routing: [] as unknown[], actions: [] as FlowActionInput[] };
    const deps = { ...fakeDeps(log), upload: async (_id: string, f: File) => { if (f.name === 'Spec.pdf') throw new Error('Too large'); } };
    const result = await createNewQuotation(deps, 'technical_office', filesOnly());
    assert.equal(result.sent, false);
    assert.equal(log.actions.length, 0);
    assert.match(result.notice ?? '', /Spec\.pdf \(Too large\).*saved as a draft and not sent/);
  });
});
