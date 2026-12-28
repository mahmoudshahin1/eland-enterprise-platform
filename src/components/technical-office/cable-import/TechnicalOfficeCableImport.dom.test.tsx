/**
 * R13-9 (D6), pressed in a real DOM (jsdom): the cable import screen. Download the template, upload a filled one (staged), and the approval
 * queue with Approve and Reject: shown only where the server says the viewer may decide (never on their own upload, never for an engineer),
 * a rejection needs a reason, rows can be picked one by one, and approved changes to existing cables become new cable versions (rows approved before versions existed are listed as waiting).
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../dashboard/domTestHarness';
import { IMPORT_CABLE_COLUMNS } from '../../../domain/cableLibrary/cableImport';
import type { CableImportBatchView, CableImportRowView, ImportRowReview } from '../../../services/cableImportApiService';
import { TechnicalOfficeCableImport } from './TechnicalOfficeCableImport';

const manager: TestUser = { id: 'm1', fullName: 'Mona Manager', roles: ['TECHNICAL_OFFICE_MANAGER'], permissions: { technicalOffice: true } };
const engineer: TestUser = { id: 'e1', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE_ENGINEER'], permissions: { technicalOffice: true } };

const row = (n: number, over: Partial<CableImportRowView> = {}): CableImportRowView => ({
  id: `r${n}`, sheetRow: n + 1, materialNumber: `NEW-${n}`, c2No: `C2-${n}`, designation: `Cu/XLPE 0.6/1 kV 4x16 mm2 no. ${n}`, existingMaterial: false, proposedChange: null, bomLines: 2, status: 'PENDING_APPROVAL', appliedMaterialNumber: null, decisionReason: null, ...over,
});

const batch = (over: Partial<CableImportBatchView> = {}): CableImportBatchView => ({
  id: 'b1', fileName: 'c2-export.xlsx', uploadedByName: 'Omar Engineer', uploadedByYou: false, createdAt: '2026-12-23T08:00:00Z', status: 'PENDING_APPROVAL', decidedByName: null, decidedAt: null, decisionReason: null,
  canDecide: true, pendingRows: 2, rows: [row(1), row(2, { existingMaterial: true, proposedChange: { sheath: { from: 'PVC', to: 'LSHF' } } })], ...over,
});

const review = (rowId: string, existing: boolean): ImportRowReview => ({
  rowId, live: true, bomKept: false,
  fields: IMPORT_CABLE_COLUMNS.map((label) => ({ label, file: label === 'Sheath' ? 'LSHF' : '', current: existing && label === 'Sheath' ? 'PVC' : null, state: label === 'Sheath' ? (existing ? 'CHANGED' : 'NEW') : 'NOT_GIVEN', keptByRule: false })),
  bom: [
    { rawMaterialCode: 'RM-CU', description: 'Copper wire', processStage: 'CONDUCTOR', consumption: 1234.5, uom: 'kg', currentConsumption: existing ? 1 : null, currentUom: existing ? 'kg' : null, state: existing ? 'CHANGED' : 'ADDED' },
    ...(existing ? [{ rawMaterialCode: 'RM-OLD', description: null, processStage: 'SHEATH', consumption: null, uom: null, currentConsumption: 2, currentUom: 'kg', state: 'REMOVED' as const }] : []),
  ],
});

describe('the cable import screen in the browser', { skip }, () => {
  let dom: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  const saved: Record<string, unknown> = {};
  afterEach(async () => {
    await ui?.unmount();
    dom?.restore();
    for (const [k, v] of Object.entries(saved)) (v === undefined ? delete (globalThis as Record<string, unknown>)[k] : ((globalThis as Record<string, unknown>)[k] = v));
    ui = dom = null;
  });

  const open = async (user: TestUser, queue: { batches: CableImportBatchView[]; notAppliedChanges?: CableImportRowView[] }, answers: Record<string, unknown> = {}) => {
    dom = installDom(user, (call: FetchCall) => {
      if (call.method === 'GET' && call.url.endsWith('/api/cable-library/imports')) return { body: { notAppliedChanges: [], ...queue } };
      if (call.method === 'GET' && call.url.endsWith('/review')) {
        const asked = (answers.review as () => unknown) ?? (() => ({ batchId: 'b1', rows: [review('r1', false), review('r2', true)] }));
        const body = asked();
        return body ? { body } : { status: 500, body: { error: 'The review is not available.', code: 'INTERNAL' } };
      }
      const tds = (answers.tds as ((c: FetchCall) => { status?: number; body: unknown } | undefined) | undefined)?.(call);
      if (tds) return tds;
      if (call.method === 'GET' && call.url.endsWith('/import-template.xlsx')) return { body: 'xlsx-bytes' };
      if (call.method === 'POST' && /\/imports\/(files|tds-only)$/.test(call.url)) {
        if (answers.uploadError) return { status: 400, body: { error: answers.uploadError, code: 'VALIDATION_FAILED' } };
        return { status: 201, body: { batchId: 'b9', fileName: 'filled.xlsx', rows: 3, existingMaterials: 1, managersNotified: 2, notTaken: answers.notTaken ?? [], newMaterials: [] } };
      }
      const refusal = call.url.includes('/decision') ? (answers.decisionError as (() => string | null) | undefined)?.() : null;
      if (refusal) return { status: 409, body: { error: refusal, code: 'CONFLICT' } };
      if (call.method === 'POST' && /\/new-cable\/(approve|return)$/.test(call.url)) return { body: { lines: [] } };
      if (call.method === 'POST' && call.url.includes('/imported-cables/')) return { body: { batchId: 'IMP-1', decision: 'APPROVE', cables: ['80000001'] } };
      if (call.method === 'POST' && call.url.includes('/decision')) return { body: { batchId: 'b1', status: 'APPROVED', approved: 2, rejected: 0, createdCables: ['NEW-1'], notApplied: [], versioned: [{ materialNumber: 'NEW-2', versionNo: 2, changedFields: ['sheath'] }], ...(answers.decision as object) } };
      return undefined;
    });
    const g = globalThis as Record<string, any>;
    for (const k of ['FileReader', 'File']) {
      saved[k] = g[k];
      g[k] = (g.window as Record<string, unknown>)[k];
    }
    (URL as unknown as Record<string, unknown>).createObjectURL = () => 'blob:test';
    (URL as unknown as Record<string, unknown>).revokeObjectURL = () => undefined;
    ui = await mount(<TechnicalOfficeCableImport />, '/internal/technical-office?tab=cable-import');
    await ui.waitFor(() => /Approval queue/.test(ui!.text()) && !/Loading/.test(ui!.text()), 'the queue');
    return { calls: () => dom!.calls };
  };
  const calls = () => dom!.calls;

  it('Download template asks the server for the template file', async () => {
    await open(engineer, { batches: [] });
    await ui!.click(ui!.byTestId('cable-import-template'));
    assert.ok(calls().some((c) => c.method === 'GET' && c.url.endsWith('/api/cable-library/import-template.xlsx')));
  });

  it('Upload sends the chosen file, then says how many cables were staged and how many managers were told; Upload waits for a file', async () => {
    await open(engineer, { batches: [] });
    const upload = () => ui!.byTestId('cable-import-upload') as HTMLButtonElement;
    assert.equal(upload().disabled, true);
    const file = new File(['abc'], 'filled.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const input = ui!.host.querySelector<HTMLInputElement>('input[type="file"]')!;
    await act(async () => {
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    assert.equal(upload().disabled, false);
    await ui!.click(upload());
    const [sent] = (calls().find((c) => c.method === 'POST' && c.url.endsWith('/api/cable-library/imports/files'))!.body as { files: Array<{ fileName: string; contentBase64: string }> }).files;
    assert.equal(sent.fileName, 'filled.xlsx');
    assert.equal(Buffer.from(sent.contentBase64, 'base64').toString(), 'abc');
    assert.match(ui!.byTestId('cable-import-notice').textContent ?? '', /filled\.xlsx: 3 cables staged \(1 already in the Cable Master\)\. 2 Technical Office managers were told\./);
  });

  it('a workbook the server refuses (a missing column) shows the server\'s words, naming the column', async () => {
    await open(engineer, { batches: [] }, { uploadError: 'The "Cables" sheet is missing the column: Armour.' });
    const input = ui!.host.querySelector<HTMLInputElement>('input[type="file"]')!;
    await act(async () => {
      Object.defineProperty(input, 'files', { value: [new File(['x'], 'bad.xlsx')], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await ui!.click(ui!.byTestId('cable-import-upload'));
    assert.match(ui!.byTestId('cable-import-error').textContent ?? '', /missing the column: Armour/);
  });

  it('a manager sees Approve and Reject on another user\'s batch; Approve sends the decision and says what was created and what was only kept', async () => {
    await open(manager, { batches: [batch()] });
    assert.match(ui!.text(), /Waiting for approval/);
    assert.match(ui!.text(), /Sheath: PVC → LSHF/, 'the proposed change of an existing cable is shown');
    assert.match(ui!.text(), /New cable/);
    assert.match(ui!.text(), /Already a cable/);
    await ui!.click(ui!.byTestId('cable-import-approve'));
    const sent = calls().find((c) => c.url.endsWith('/imports/b1/decision'))!.body;
    assert.deepEqual(sent, { decision: 'APPROVE' });
    assert.match(ui!.byTestId('cable-import-notice').textContent ?? '', /1 new cable created, 1 existing cable got a new version/);
  });

  it('Reject needs a reason: the Reject button stays off until one is typed, then the reason is sent', async () => {
    await open(manager, { batches: [batch()] }, { decision: { status: 'REJECTED', approved: 0, rejected: 2, createdCables: [], notApplied: [] } });
    await ui!.click(ui!.byTestId('cable-import-reject'));
    const confirm = () => ui!.byTestId('cable-import-reject-confirm') as HTMLButtonElement;
    assert.equal(confirm().disabled, true, 'no reason yet');
    const reason = ui!.host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Reason for rejecting"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor((reason.ownerDocument.defaultView as unknown as { HTMLTextAreaElement: typeof HTMLTextAreaElement }).HTMLTextAreaElement.prototype, 'value')!.set!.call(reason, 'The designation does not match C2.');
      reason.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.equal(confirm().disabled, false);
    await ui!.click(confirm());
    assert.deepEqual(calls().find((c) => c.url.endsWith('/imports/b1/decision'))!.body, { decision: 'REJECT', reason: 'The designation does not match C2.' });
    assert.match(ui!.byTestId('cable-import-notice').textContent ?? '', /Rejected 2 rows/);
  });

  it('rows can be picked: Approve then names the picked rows only', async () => {
    await open(manager, { batches: [batch()] });
    await ui!.click(ui!.host.querySelector<HTMLInputElement>('input[aria-label="Pick NEW-1"]')!);
    assert.match(ui!.byTestId('cable-import-approve').textContent ?? '', /Approve the 1 picked/);
    await ui!.click(ui!.byTestId('cable-import-approve'));
    assert.deepEqual(calls().find((c) => c.url.endsWith('/imports/b1/decision'))!.body, { decision: 'APPROVE', rowIds: ['r1'] });
  });

  it('a manager approves their own upload too', async () => {
    await open(manager, { batches: [batch({ uploadedByYou: true })] });
    await ui!.click(ui!.byTestId('cable-import-approve'));
    assert.deepEqual(calls().find((c) => c.url.endsWith('/imports/b1/decision'))!.body, { decision: 'APPROVE' });
  });

  const pickFiles = async (files: File[]) => {
    const input = ui!.host.querySelector<HTMLInputElement>('input[type="file"]')!;
    await act(async () => {
      Object.defineProperty(input, 'files', { value: files, configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };

  it('many BOM files go together; what was not taken is listed with its reason; an engineer has no direct add', async () => {
    await open(engineer, { batches: [] }, { notTaken: [{ fileName: 'b.xlsx', materialNumber: '10000002', reasons: ['The file gives no diameter.'] }] });
    assert.equal(ui!.all('[data-testid="cable-import-upload-add"]').length, 0);
    await pickFiles([new File(['a'], 'a.xlsx'), new File(['b'], 'b.xlsx')]);
    assert.match(ui!.byTestId('cable-import-chosen').textContent ?? '', /^2 Excel files$/);
    await ui!.click(ui!.byTestId('cable-import-upload'));
    const sent = calls().find((c) => c.url.endsWith('/imports/files'))!.body as { files: Array<{ fileName: string }> };
    assert.deepEqual(sent.files.map((f) => f.fileName), ['a.xlsx', 'b.xlsx']);
    assert.match(ui!.byTestId('cable-import-not-taken').textContent ?? '', /b\.xlsx.*10000002.*no diameter/);
  });

  it('Upload and add to master: the new cables are added after the PDFs were sent; a changed cable waits for a look', async () => {
    await open(manager, { canAddToMaster: true, batches: [batch({ id: 'b9', uploadedByYou: true })] } as never, { tds: (c: FetchCall) => (c.method === 'POST' && c.url.endsWith('/tds') ? { status: 201, body: { id: 't1', unchanged: false } } : undefined), decision: { approved: 1, versioned: [] } });
    await pickFiles([new File(['a'], 'a.xlsx'), new File(['%PDF'], 'NEW-1.pdf')]);
    await ui!.click(ui!.byTestId('cable-import-upload-add'));
    await ui!.waitFor(() => /waits below/.test(ui!.text()), 'the result');
    const urls = calls().filter((c) => c.method === 'POST').map((c) => c.url.replace(/^.*\/imports/, ''));
    assert.deepEqual(urls, ['/files', '/b9/tds', '/b9/decision']);
    assert.deepEqual(calls().find((c) => c.url.endsWith('/b9/decision'))!.body, { decision: 'APPROVE', rowIds: ['r1'] });
  });

  it('cables built on quotations are listed with a link to the quotation, where they are added', async () => {
    await open(manager, { canAddToMaster: true, batches: [], quotationCables: [{ materialNumber: '10009999', description: 'Cu/XLPE 4x16', inquiryId: 'inq-7', inquiryNumber: 'QUO26-00007', customerName: 'Client', lineNumber: 2, builtBy: 'Omar Engineer', builtAt: null }] } as never);
    const section = ui!.byTestId('cables-from-quotations');
    assert.match(section.textContent ?? '', /not in the master yet \(1\).*10009999.*QUO26-00007, line 2/);
    assert.match(section.querySelector('a')!.getAttribute('href') ?? '', /inq-7/);
  });

  const built = (over: Record<string, unknown> = {}) => ({
    materialNumber: '10009999', description: 'Cu/XLPE 4x16', inquiryId: 'inq-7', inquiryNumber: 'QUO26-00007', customerName: 'Client', lineId: 'line-2', lineNumber: 2, builtBy: 'Omar Engineer', builtAt: '2026-12-23T08:00:00Z', cableUpdatedAt: '2026-12-23T09:00:00Z',
    diameterMm: 28, weightKgKm: 2100, attributes: { conductor: 'Copper' }, bomLines: [{ rawMaterialCode: 'RM-CU', description: 'Copper wire', consumption: 1.4, uom: 'kg', stage: 'CONDUCTOR' }], canDecide: true, cannotDecide: null, ...over,
  });

  it('a cable built on a quotation is decided in the queue: its design is shown, and the decision names what was seen', async () => {
    await open(manager, { batches: [batch()], quotationCables: [built()] } as never);
    assert.match(ui!.byTestId('cable-queue-count').textContent ?? '', /3 cables wait for your decision/);
    const card = ui!.byTestId('built-cable');
    assert.match(card.textContent ?? '', /10009999.*Built on quotation QUO26-00007, line 2 of Client/);
    assert.match(card.querySelector('[data-testid="built-cable-design"]')!.textContent ?? '', /28 mm.*2100 kg\/km.*Copper.*RM-CU.*1\.4/);
    await ui!.click(card.querySelector('[data-testid="cable-import-approve"]')!);
    const seen = { materialNumber: '10009999', builtAt: '2026-12-23T08:00:00Z', cableUpdatedAt: '2026-12-23T09:00:00Z' };
    assert.deepEqual(dom!.calls.find((c) => c.url.endsWith('/quotations/inq-7/lines/line-2/new-cable/approve'))!.body, seen);
    assert.match(ui!.text(), /Cable 10009999 added to the Cable Master/);
    await ui!.click(ui!.byTestId('built-cable').querySelector('[data-testid="cable-import-reject"]')!);
    const confirm = ui!.byTestId('built-cable').querySelector<HTMLButtonElement>('[data-testid="cable-import-reject-confirm"]')!;
    assert.equal(confirm.disabled, true, 'a reason is needed');
    const reason = ui!.byTestId('built-cable').querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(reason), 'value')!.set!.call(reason, 'The sheath is wrong.');
      reason.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await ui!.click(confirm);
    assert.deepEqual(dom!.calls.find((c) => c.url.endsWith('/new-cable/return'))!.body, { ...seen, reason: 'The sheath is wrong.' });
    assert.match(ui!.text(), /returned to its engineer\. The quotation goes on/);
  });

  it('a Section Head reads why a cable or an import of another team is not theirs, and has no button for it', async () => {
    const why = 'An engineer of another team brought it, so the Section Head of that team or a Technical Office manager decides it.';
    await open(engineer, { batches: [batch({ canDecide: false, cannotDecide: why } as never)], quotationCables: [built({ canDecide: false, cannotDecide: why })] } as never);
    assert.equal(ui!.all('[data-testid="cable-import-approve"]').length + ui!.all('[data-testid="cable-import-reject"]').length, 0);
    assert.equal(ui!.byTestId('built-cable-cannot-decide').textContent, why);
    assert.equal(ui!.byTestId('cable-import-cannot-decide').textContent, why);
    assert.match(ui!.byTestId('cable-queue-count').textContent ?? '', /^3 cables wait$/);
  });

  const importedFile = (over: Record<string, unknown> = {}) => ({
    batchId: 'IMP-1', fileName: 'Energya Cable Master Data.xlsx', importedBy: 'Admin', importedAt: '2026-12-28T08:00:00Z', fingerprint: 'seen-1', canDecide: true, cannotDecide: null,
    cables: [{ materialNumber: '80000001', description: 'NYY 4x70', diameterMm: 36, weightKgKm: 3400, bomLines: 2 }, { materialNumber: '80000002', description: 'NYY 4x95', diameterMm: 40, weightKgKm: 4400, bomLines: 0 }], ...over,
  });

  it('cables of a Master Data import wait in the queue: the file is approved at once, or the picked cable', async () => {
    await open(manager, { batches: [], importedCables: [importedFile()] } as never);
    assert.match(ui!.byTestId('cable-queue-count').textContent ?? '', /2 cables wait for your decision/);
    const card = () => ui!.byTestId('imported-cables');
    assert.match(card().textContent ?? '', /Waiting for the Technical Office manager or Section Head.*2 new cables\. Nobody can use or price them before the approval\. 1 without a BOM\./);
    const sentTo = () => dom!.calls.filter((c) => c.url.endsWith('/imported-cables/IMP-1/decision')).map((c) => c.body);
    await ui!.click(card().querySelector('[data-testid="cable-import-approve"]')!);
    assert.deepEqual(sentTo(), [{ decision: 'APPROVE', fingerprint: 'seen-1' }]);
    await ui!.click(card().querySelector('input[aria-label="Pick 80000001"]')!);
    assert.match(card().querySelector('[data-testid="cable-import-approve"]')!.textContent ?? '', /Approve the 1 picked/);
    await ui!.click(card().querySelector('[data-testid="cable-import-approve"]')!);
    assert.deepEqual(sentTo()[1], { decision: 'APPROVE', materialNumbers: ['80000001'], fingerprint: 'seen-1' });
  });

  it('an engineer sees the imported cables waiting, with who decides, and no button', async () => {
    await open(engineer, { batches: [], importedCables: [importedFile({ canDecide: false, cannotDecide: 'Only a Technical Office manager or Section Head approves.' })] } as never);
    assert.equal(ui!.all('[data-testid="cable-import-approve"]').length + ui!.all('[data-testid="cable-import-reject"]').length + ui!.all('input[type="checkbox"]').length, 0);
    assert.match(ui!.byTestId('imported-cables-cannot-decide').textContent ?? '', /Only a Technical Office manager or Section Head approves/);
    assert.match(ui!.byTestId('cable-queue-count').textContent ?? '', /^2 cables wait$/);
  });

  it('an engineer sees the queue and the states but has no Approve and no Reject', async () => {
    await open(engineer, { batches: [batch({ canDecide: false })] });
    assert.equal(ui!.all('[data-testid="cable-import-approve"]').length + ui!.all('[data-testid="cable-import-reject"]').length, 0);
    assert.match(ui!.byTestId('cable-import-cannot-decide').textContent ?? '', /Waiting for a Technical Office manager/);
  });

  it('a decided batch shows who decided, when and why; changes approved before versions existed are listed as waiting to be applied', async () => {
    const decided = batch({
      status: 'APPROVED', canDecide: false, pendingRows: 0, decidedByName: 'Aya Head', decidedAt: '2026-12-23T09:30:00Z',
      rows: [row(1, { status: 'APPROVED_APPLIED', appliedMaterialNumber: 'NEW-1' }), row(2, { existingMaterial: true, proposedChange: { sheath: { from: 'PVC', to: 'LSHF' } }, status: 'APPROVED_NOT_APPLIED' })],
    });
    await open(manager, { batches: [decided], notAppliedChanges: [decided.rows[1]] });
    assert.match(ui!.text(), /Decided by Aya Head/);
    assert.match(ui!.byTestId('cable-import-not-applied').textContent ?? '', /NEW-2.*Sheath: PVC → LSHF/s);
    assert.match(ui!.byTestId('cable-import-not-applied').textContent ?? '', /never overwritten/);
  });

  const reviewCalls = () => calls().filter((c) => c.url.endsWith('/imports/b1/review')).length;
  const button = (label: RegExp) => ui!.all('button').find((b) => label.test(b.textContent ?? '')) as HTMLButtonElement;

  it('R13-14.1: a small batch the manager decides shows every field and every BOM line before Approve is pressed', async () => {
    await open(manager, { batches: [batch()] });
    await ui!.waitFor(() => ui!.all('[data-testid="cable-import-review"]').length === 2, 'both rows open');
    const second = ui!.host.querySelector('[data-testid="cable-import-review"][data-material="NEW-2"]')!;
    assert.equal(second.querySelectorAll('[data-testid="cable-import-fields"] tbody tr').length, 15);
    assert.match(second.querySelector('[data-field="Sheath"]')!.textContent ?? '', /LSHF.*PVC.*Changed/);
    assert.match(second.querySelector('[data-raw="RM-CU"]')!.textContent ?? '', /Copper wire.*conductor.*1234\.5.*kg.*1 kg.*Changed/);
    assert.match(second.querySelector('[data-raw="RM-OLD"]')!.textContent ?? '', /2 kg.*Removed/);
    assert.equal(reviewCalls(), 1, 'loaded once');
    assert.equal(calls().some((c) => c.url.includes('/decision')), false);
  });

  it('R13-14.1: Hide and Show on a row, and Show all / Hide all', async () => {
    await open(manager, { batches: [batch()] });
    await ui!.waitFor(() => ui!.all('[data-testid="cable-import-review"]').length === 2, 'both rows open');
    await ui!.click(button(/^Hide fields and BOM$/));
    assert.equal(ui!.all('[data-testid="cable-import-review"]').length, 1);
    await ui!.click(button(/^Show all fields and BOM$/));
    assert.equal(ui!.all('[data-testid="cable-import-review"]').length, 2);
    await ui!.click(ui!.byTestId('cable-import-show-all'));
    assert.equal(ui!.all('[data-testid="cable-import-review"]').length, 0);
    await ui!.click(ui!.byTestId('cable-import-show-all'));
    assert.equal(ui!.all('[data-testid="cable-import-review"]').length, 2);
    assert.equal(reviewCalls(), 1);
  });

  const many = (n: number, waitingRows = n) => batch({ rows: Array.from({ length: n }, (_, i) => row(i + 1, i < waitingRows ? {} : { status: 'APPROVED_APPLIED' })), pendingRows: waitingRows });
  const reviewsFor = (n: number) => () => ({ batchId: 'b1', rows: Array.from({ length: n }, (_, i) => review(`r${i + 1}`, false)) });
  const approve = () => ui!.byTestId('cable-import-approve') as HTMLButtonElement;

  it('R13-14.1: a batch of more than five waiting rows loads the review by itself, starts closed, and counts the rows opened', async () => {
    await open(manager, { batches: [many(6)] }, { review: reviewsFor(6) });
    await ui!.waitFor(() => !approve().disabled, 'Approve on');
    assert.equal(ui!.all('[data-testid="cable-import-review"]').length, 0);
    assert.equal(reviewCalls(), 1);
    assert.match(ui!.byTestId('cable-import-opened').textContent ?? '', /^0 of 6 rows opened$/);
    await ui!.click(button(/^Show all fields and BOM$/));
    await ui!.waitFor(() => ui!.all('[data-testid="cable-import-review"]').length === 1, 'the pressed row only');
    assert.match(ui!.byTestId('cable-import-opened').textContent ?? '', /^1 of 6 rows opened$/);
  });

  it('R13-14.1: only the waiting rows open by themselves', async () => {
    await open(manager, { batches: [many(40, 2)] }, { review: reviewsFor(40) });
    await ui!.waitFor(() => ui!.all('[data-testid="cable-import-review"]').length === 2, 'the two waiting rows');
    assert.equal(ui!.all('[data-testid="cable-import-opened"]').length, 0);
  });

  it('R13-14.1: rows are shown 50 at a time, Show all opens the page, picks stay across pages and Approve all still means every waiting row', async () => {
    await open(manager, { batches: [many(120)] }, { review: reviewsFor(120) });
    const shown = () => ui!.all('[data-testid="cable-import-row"]').length;
    await ui!.waitFor(() => !approve().disabled, 'Approve on');
    assert.equal(shown(), 50);
    assert.match(approve().textContent ?? '', /^Approve all 120$/);
    assert.match(ui!.text(), /"Approve all 120" means every waiting row, on every page\./);
    await ui!.click(ui!.host.querySelector<HTMLInputElement>('input[aria-label="Pick NEW-1"]')!);
    await ui!.click(ui!.byTestId('cable-import-next'));
    await ui!.click(ui!.byTestId('cable-import-next'));
    assert.equal(shown(), 20);
    assert.equal((ui!.byTestId('cable-import-next') as HTMLButtonElement).disabled, true);
    await ui!.click(ui!.byTestId('cable-import-show-all'));
    assert.equal(ui!.all('[data-testid="cable-import-review"]').length, 20);
    assert.match(ui!.byTestId('cable-import-opened').textContent ?? '', /^20 of 120 rows opened$/);
    await ui!.click(ui!.host.querySelector<HTMLInputElement>('input[aria-label="Pick NEW-101"]')!);
    await ui!.click(ui!.byTestId('cable-import-previous'));
    await ui!.click(ui!.byTestId('cable-import-previous'));
    assert.equal(ui!.host.querySelector<HTMLInputElement>('input[aria-label="Pick NEW-1"]')!.checked, true);
    await ui!.click(approve());
    assert.deepEqual(calls().find((c) => c.url.endsWith('/decision'))!.body, { decision: 'APPROVE', rowIds: ['r1', 'r101'] });
  });

  it('R13-14.1: Approve is off with the reason until the review is loaded; Reject stays on; Retry brings Approve back', async () => {
    let ok = false;
    await open(manager, { batches: [many(8)] }, { review: () => (ok ? reviewsFor(8)() : null) });
    await ui!.waitFor(() => ui!.all('[data-testid="cable-import-review-error"]').length === 1, 'the error');
    assert.equal(approve().disabled, true);
    assert.match(ui!.byTestId('cable-import-approve-why').textContent ?? '', /could not be loaded\. Press Retry/);
    assert.equal((ui!.byTestId('cable-import-reject') as HTMLButtonElement).disabled, false);
    ok = true;
    await ui!.click(ui!.byTestId('cable-import-review-retry'));
    await ui!.waitFor(() => !approve().disabled, 'Approve back');
    assert.equal(ui!.all('[data-testid="cable-import-approve-why"]').length, 0);
  });

  it('R13-14.1: a row approval would refuse says so in the list and in its fields, and promises no change', async () => {
    const why = 'Cannot be approved: column Weight kg/km: "1,235" can be read two ways. Reject it and upload the file again.';
    const blocked = row(1, { existingMaterial: true, cannotApprove: [why] });
    await open(manager, { batches: [batch({ rows: [blocked], pendingRows: 1 })] }, { review: () => ({ batchId: 'b1', rows: [{ ...review('r1', true), blockers: [why] }] }) });
    await ui!.waitFor(() => ui!.all('[data-testid="cable-import-blockers"]').length === 1, 'the reason');
    assert.equal(ui!.byTestId('cable-import-blockers').textContent, why);
    assert.equal(ui!.all('[data-testid="cable-import-row-blocked"]').length, 1);
    assert.doesNotMatch(ui!.text(), /changes nothing/);
  });

  it('R13-14.1: what was not read is shown above the rows; a batch without notes shows none', async () => {
    await open(manager, { batches: [batch({ readNotes: ['Column Colour is not in the template and was not read.'] })] });
    assert.match(ui!.byTestId('cable-import-read-notes').textContent ?? '', /Column Colour is not in the template/);
    await ui!.unmount();
    dom!.restore();
    await open(manager, { batches: [batch()] });
    assert.equal(ui!.all('[data-testid="cable-import-read-notes"]').length, 0);
  });

  it('R13-14.1: when the fields cannot be loaded the screen says so, and Retry loads them', async () => {
    let ok = false;
    await open(manager, { batches: [batch()] }, { review: () => (ok ? { batchId: 'b1', rows: [review('r1', false), review('r2', true)] } : null) });
    await ui!.waitFor(() => ui!.all('[data-testid="cable-import-review-error"]').length === 1, 'the error');
    assert.equal(ui!.all('[data-testid="cable-import-review"]').length, 0);
    ok = true;
    await ui!.click(ui!.byTestId('cable-import-review-retry'));
    await ui!.waitFor(() => ui!.all('[data-testid="cable-import-review"]').length === 2, 'the rows after Retry');
    assert.equal(ui!.all('[data-testid="cable-import-review-error"]').length, 0);
  });

  /** The If-Match header of each decision sent (the harness records bodies only). */
  const watchHeaders = () => {
    const sent: Array<string | null> = [];
    const inner = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/decision')) sent.push(new Headers(init?.headers).get('If-Match'));
      return inner(input, init);
    }) as typeof fetch;
    return sent;
  };
  const two = [batch({ rows: [row(1, { existingMaterial: true })], pendingRows: 1 }), batch({ id: 'b2', rows: [row(2, { existingMaterial: true })], pendingRows: 1 })];
  const reviewCallsOf = (id: string) => calls().filter((c) => c.url.endsWith(`/imports/${id}/review`)).length;

  it('R13-14.1: Approve sends what was seen as If-Match; Reject sends none', async () => {
    let n = 0;
    await open(manager, { batches: [batch()] }, { review: () => ({ batchId: 'b1', fingerprint: `seen-${(n += 1)}`, rows: [review('r1', false), review('r2', true)] }) });
    const sent = watchHeaders();
    await ui!.waitFor(() => !approve().disabled, 'Approve on');
    await ui!.click(approve());
    await ui!.waitFor(() => !approve().disabled && reviewCalls() === 2, 'the review read again with the queue');
    await ui!.click(approve());
    assert.deepEqual(sent, ['seen-1', 'seen-2']);
  });

  it('R13-14.1: a refusal because the cable changed reads the queue and every open review again, keeps the picks, and says why', async () => {
    let refuse = true;
    let n = 0;
    await open(manager, { batches: [batch()] }, {
      review: () => ({ batchId: 'b1', fingerprint: `seen-${(n += 1)}`, rows: [review('r1', false), review('r2', true)] }),
      decisionError: () => (refuse ? 'The cable changed since you opened this. Look at it again.' : null),
    });
    const sent = watchHeaders();
    await ui!.waitFor(() => !approve().disabled, 'Approve on');
    await ui!.click(ui!.host.querySelector<HTMLInputElement>('input[aria-label="Pick NEW-2"]')!);
    const lists = () => calls().filter((c) => c.method === 'GET' && c.url.endsWith('/imports')).length;
    const before = lists();
    await ui!.click(approve());
    await ui!.waitFor(() => reviewCalls() === 2 && !approve().disabled, 'read again');
    assert.equal(lists(), before + 1);
    assert.match(ui!.byTestId('cable-import-error').textContent ?? '', /The cable changed since you opened this/);
    assert.match(approve().textContent ?? '', /Approve the 1 picked/);
    refuse = false;
    await ui!.click(approve());
    assert.deepEqual(sent, ['seen-1', 'seen-2']);
  });

  it('R13-14.1: picks are cleared once the picked rows are approved, so Approve all comes back', async () => {
    await open(manager, { batches: [batch()] }, { review: () => ({ batchId: 'b1', fingerprint: 'seen', rows: [review('r1', false), review('r2', true)] }) });
    await ui!.waitFor(() => !approve().disabled, 'Approve on');
    await ui!.click(ui!.host.querySelector<HTMLInputElement>('input[aria-label="Pick NEW-1"]')!);
    assert.match(approve().textContent ?? '', /Approve the 1 picked/);
    await ui!.click(approve());
    await ui!.waitFor(() => /Approve all 2/.test(approve().textContent ?? ''), 'the picks cleared');
    assert.equal(ui!.host.querySelector<HTMLInputElement>('input[aria-label="Pick NEW-1"]')!.checked, false);
  });

  /* ------------------------------ R13-14.2: TDS files ------------------------------ */
  const pdf = (name: string) => new File(['%PDF-1.4 x'], name, { type: 'application/pdf' });
  const choose = async (label: string, files: File[]) => {
    const input = ui!.host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    await act(async () => {
      Object.defineProperty(input, 'files', { value: files, configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  const sentPdfs = () => calls().filter((c) => c.method === 'POST' && c.url.endsWith('/tds')).map((c) => (c.body as { fileName: string }).fileName);
  const file = (id: string, fileName: string, status = 'PENDING_APPROVAL') => ({ id, fileName, status, uploadedByName: 'Omar Engineer' });
  const withTds = () => batch({
    canChangeTds: true,
    rows: [row(1, { tds: [file('t1', 'NEW-1.pdf')] }), row(2, { tds: [] })],
    unmatchedTds: [{ id: 't9', fileName: 'loose.pdf', why: 'No Material No. or C2 No. of a waiting cable is in the file name.' }],
  });

  it('R13-14.2: the Excel and the PDFs are chosen together: the Excel goes first, a failed PDF does not stop the others and one button sends it again', async () => {
    let fail = true;
    await open(engineer, { batches: [batch({ id: 'b9', canDecide: false, canChangeTds: true })] }, {
      tds: (c: FetchCall) => {
        if (c.method !== 'POST' || !c.url.endsWith('/imports/b9/tds')) return undefined;
        const name = (c.body as { fileName: string }).fileName;
        return name === 'two.pdf' && fail ? { status: 422, body: { error: 'two.pdf is not a PDF file.', code: 'VALIDATION_FAILED' } } : { status: 201, body: { id: name, unchanged: false } };
      },
    });
    await choose('Cable files', [pdf('one.pdf'), new File(['abc'], 'filled.xlsx'), pdf('two.pdf'), pdf('three.pdf')]);
    assert.equal(ui!.byTestId('cable-import-chosen').textContent, 'filled.xlsx + 3 PDF files');
    await ui!.click(ui!.byTestId('cable-import-upload'));
    await ui!.waitFor(() => /not sent/.test(ui!.text()), 'the failure');
    const posts = calls().filter((c) => c.method === 'POST').map((c) => (c.body as { fileName?: string; files?: Array<{ fileName: string }> })).map((x) => x.fileName ?? x.files![0].fileName);
    assert.deepEqual(posts, ['filled.xlsx', 'one.pdf', 'two.pdf', 'three.pdf']);
    assert.match(ui!.byTestId('cable-import-tds-failed').textContent ?? '', /1 of 3 TDS files not sent:.*two\.pdf is not a PDF file\./);
    fail = false;
    await ui!.click(ui!.byTestId('cable-import-tds-retry'));
    await ui!.waitFor(() => !/not sent/.test(ui!.text()), 'sent again');
    assert.deepEqual(sentPdfs(), ['one.pdf', 'two.pdf', 'three.pdf', 'two.pdf']);
  });

  it('R13-14.2: PDFs without an Excel file open an import for their cables; dropped files are taken like chosen ones', async () => {
    await open(engineer, { batches: [] });
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: { files: [pdf('one.pdf')] } });
    await act(async () => { ui!.byTestId('cable-import-drop').dispatchEvent(drop); });
    assert.equal(ui!.byTestId('cable-import-chosen').textContent, '1 PDF file');
    await ui!.click(ui!.byTestId('cable-import-upload'));
    assert.deepEqual(calls().find((c) => c.url.endsWith('/imports/tds-only'))!.body, { fileNames: ['one.pdf'] });
  });

  it('R13-14.2: Add TDS files on a waiting batch counts the files as they go and then reads the queue again', async () => {
    const release: Array<() => void> = [];
    await open(engineer, { batches: [{ ...withTds(), canDecide: false }] });
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/tds')) await new Promise<void>((r) => release.push(r));
      return String(input).endsWith('/tds') ? new Response(JSON.stringify({ id: 'n', unchanged: false }), { status: 201, headers: { 'Content-Type': 'application/json' } }) : real(input, init);
    }) as typeof fetch;
    try {
      const lists = () => calls().filter((c) => c.method === 'GET' && c.url.endsWith('/imports')).length;
      const before = lists();
      await choose('TDS files for c2-export.xlsx', [pdf('a.pdf'), pdf('b.pdf')]);
      await ui!.waitFor(() => release.length === 1, 'the first file');
      assert.equal(ui!.byTestId('cable-import-tds-progress').textContent, 'Sending TDS files: 0 of 2');
      await act(async () => release[0]());
      await ui!.waitFor(() => release.length === 2, 'the second file');
      assert.equal(ui!.byTestId('cable-import-tds-progress').textContent, 'Sending TDS files: 1 of 2');
      await act(async () => release[1]());
      await ui!.waitFor(() => !/Sending TDS/.test(ui!.text()), 'all sent');
      assert.equal(lists(), before + 1);
    } finally {
      globalThis.fetch = real;
    }
  });

  it('R13-14.2: each row shows its TDS with Open or "No TDS"; an unmatched PDF is matched by choosing its cable, or removed', async () => {
    const opened: string[] = [];
    await open(manager, { batches: [withTds()] }, {
      review: () => reviewWithTds({ r1: [['t1', 'NEW-1.pdf']] }),
      tds: (c: FetchCall) => (/\/tds\//.test(c.url) ? { body: c.url.endsWith('/file') ? 'pdf-bytes' : { id: 't' } } : undefined),
    });
    const win = (globalThis as unknown as { window: { open: unknown } }).window;
    win.open = (url: string) => { opened.push(url); return null; };
    const rows = ui!.all('[data-testid="cable-import-row-tds"]');
    assert.match(rows[0].textContent ?? '', /TDS: NEW-1\.pdf/);
    assert.equal(rows[1].textContent, 'No TDS');
    assert.match(ui!.byTestId('cable-import-unmatched').textContent ?? '', /not used by any approval.*loose\.pdf.*No Material No/);
    const press = (label: string) => ui!.click(ui!.host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!);
    await press('Open NEW-1.pdf');
    await ui!.waitFor(() => opened.length === 1, 'opened');
    assert.ok(calls().some((c) => c.method === 'GET' && c.url.endsWith('/imports/b1/tds/t1/file')));
    const select = ui!.host.querySelector<HTMLSelectElement>('select[aria-label="Cable for loose.pdf"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor((select.ownerDocument.defaultView as unknown as { HTMLSelectElement: typeof HTMLSelectElement }).HTMLSelectElement.prototype, 'value')!.set!.call(select, 'r2');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    assert.deepEqual(calls().find((c) => c.url.endsWith('/imports/b1/tds/t9/match'))!.body, { rowId: 'r2' });
    await press('Remove loose.pdf');
    await press('Remove NEW-1.pdf');
    assert.deepEqual(calls().filter((c) => c.method === 'DELETE').map((c) => c.url.split('/tds/')[1]), ['t9', 't1']);
  });

  it('R13-14.2: an approved row says who approved its TDS and for which version; nothing can be added or removed', async () => {
    await open(manager, { batches: [batch({
      status: 'APPROVED', canDecide: false, canChangeTds: false, pendingRows: 0,
      rows: [row(1, { status: 'APPROVED_APPLIED', tds: [{ ...file('t1', 'NEW-1.pdf', 'APPROVED'), approved: { byName: 'Mona Manager', at: '2026-12-23T09:00:00Z', versionNo: 3 } }] })],
    })] });
    assert.match(ui!.byTestId('cable-import-row-tds').textContent ?? '', /TDS approved by Mona Manager on .* for version 3/);
    assert.equal(ui!.all('[data-testid="cable-import-tds-remove"]').length, 0);
    assert.equal(ui!.all('[data-testid="cable-import-add-tds"]').length, 0);
  });

  const reviewWithTds = (byRow: Record<string, Array<[string, string]>>) => ({
    batchId: 'b1', fingerprint: 'seen',
    rows: ['r1', 'r2'].map((id) => ({ ...review(id, id === 'r2'), tds: (byRow[id] ?? []).map(([fileId, fileName]) => ({ id: fileId, fileName, matchedBy: 'FILE_NAME' })) })),
  });
  const rowTds = () => ui!.all('[data-testid="cable-import-row-tds"]').map((e) => e.textContent ?? '');

  it('R13-14.2: a file a colleague added after the list was read is shown with the review, beside Approve and in its row', async () => {
    // The list says neither row has a file; the review, read later, has one for NEW-2.
    await open(manager, { batches: [batch({ canChangeTds: true, rows: [row(1, { tds: [] }), row(2, { tds: [] })] })] }, { review: () => reviewWithTds({ r2: [['t5', 'late.pdf']] }) });
    await ui!.waitFor(() => !approve().disabled, 'Approve on');
    assert.match(rowTds()[1], /TDS: late\.pdf/);
    assert.equal(rowTds()[0], 'No TDS');
    assert.match(ui!.byTestId('cable-import-approve-tds').textContent ?? '', /TDS files that will be approved: 1.*NEW-2: late\.pdf/);
    assert.ok(ui!.all('[data-testid="cable-import-review-tds"]').some((e) => /late\.pdf \(matched by file name\)/.test(e.textContent ?? '')));
    await ui!.click(ui!.host.querySelector<HTMLInputElement>('input[aria-label="Pick NEW-1"]')!);
    assert.match(ui!.byTestId('cable-import-approve-tds').textContent ?? '', /No TDS file will be approved/);
  });

  it('R13-14.2: while the review has failed no row says "No TDS"; Retry brings the files', async () => {
    let n = 0;
    await open(manager, { batches: [batch({ rows: [row(1, { tds: [] }), row(2, { tds: [] })] })] }, { review: () => ((n += 1) === 1 ? null : reviewWithTds({ r2: [['t5', 'late.pdf']] })) });
    await ui!.waitFor(() => /could not|not available/.test(ui!.text()), 'the failure');
    assert.deepEqual(rowTds(), ['TDS not checked yet', 'TDS not checked yet']);
    assert.equal(approve().disabled, true);
    await ui!.click(ui!.byTestId('cable-import-review-retry'));
    await ui!.waitFor(() => !approve().disabled, 'loaded');
    assert.equal(rowTds()[0], 'No TDS');
    assert.match(rowTds()[1], /late\.pdf/);
  });

  it('R13-14.2: a matched file offers another cable beside Open and Remove', async () => {
    await open(manager, { batches: [withTds()] }, {
      review: () => reviewWithTds({ r1: [['t1', 'NEW-1.pdf']] }),
      tds: (c: FetchCall) => (/\/tds\//.test(c.url) ? { body: { id: 't1' } } : undefined),
    });
    await ui!.waitFor(() => !approve().disabled, 'Approve on');
    assert.equal(ui!.host.querySelector('select[aria-label="Cable for NEW-1.pdf"]'), null);
    await ui!.click(ui!.host.querySelector<HTMLButtonElement>('button[aria-label="Change the cable of NEW-1.pdf"]')!);
    const select = ui!.host.querySelector<HTMLSelectElement>('select[aria-label="Cable for NEW-1.pdf"]')!;
    assert.deepEqual(Array.from(select.options).map((o) => o.value), ['', 'r2']);
    await act(async () => {
      Object.getOwnPropertyDescriptor((select.ownerDocument.defaultView as unknown as { HTMLSelectElement: typeof HTMLSelectElement }).HTMLSelectElement.prototype, 'value')!.set!.call(select, 'r2');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    assert.deepEqual(calls().find((c) => c.url.endsWith('/imports/b1/tds/t1/match'))!.body, { rowId: 'r2' });
  });

  it('R13-14.1: two waiting batches of one cable: deciding one reads the other review again', async () => {
    await open(manager, { batches: two }, { review: () => ({ batchId: 'b1', fingerprint: 'f', rows: [review('r1', true), review('r2', true)] }) });
    await ui!.waitFor(() => ui!.all('[data-testid="cable-import-review"]').length === 2, 'both open');
    assert.deepEqual([reviewCallsOf('b1'), reviewCallsOf('b2')], [1, 1]);
    await ui!.click(ui!.all('[data-testid="cable-import-approve"]')[0] as HTMLElement);
    await ui!.waitFor(() => reviewCallsOf('b2') === 2, 'the other batch read again');
    assert.equal(reviewCallsOf('b1'), 2);
  });

  /* R13-14.6: drums in the same import. */

  const drumBatch = (over: Partial<CableImportBatchView> = {}) =>
    batch({
      drums: [
        { id: 'd1', sheetRow: 2, drumCode: 'DR-NEW', isNew: true, status: 'PENDING_APPROVAL', decisionReason: null, proposedChange: null },
        { id: 'd2', sheetRow: 3, drumCode: 'DR-OLD', isNew: false, status: 'PENDING_APPROVAL', decisionReason: null, proposedChange: { Flange: { from: '1400', to: '1500' } } },
      ],
      cableDrums: [{ id: 'l1', materialNumber: 'NEW-1', sheetRows: [2, 3], drums: [{ drumCode: 'DR-NEW', lengthM: 500, isDefault: true }, { drumCode: 'DR-OLD', lengthM: 1000, isDefault: false }], status: 'PENDING_APPROVAL', decisionReason: null }],
      ...over,
    });
  const drumReviewAnswer = () => ({
    batchId: 'b1', fingerprint: 'fp', rows: [review('r1', false), review('r2', true)],
    drums: [
      { rowId: 'd1', sheetRow: 2, drumCode: 'DR-NEW', live: true, isNew: true, blockers: [], notes: [], fields: [
        { label: 'Flange', file: '1400', current: null, filled: null, state: 'NEW' },
        { label: 'Clearance Mm', file: '', current: null, filled: '50', state: 'FILLED' },
        { label: 'Empty Drum Net Weight Kg', file: '', current: null, filled: null, state: 'NOT_GIVEN' },
      ] },
      { rowId: 'd2', sheetRow: 3, drumCode: 'DR-OLD', live: true, isNew: false, blockers: [], notes: [], fields: [
        { label: 'Flange', file: '1500', current: '1400', filled: null, state: 'CHANGED' },
        { label: 'Empty Drum Net Weight Kg', file: '', current: '180', filled: null, state: 'NOT_GIVEN' },
      ] },
    ],
    cableDrums: [{ id: 'l1', materialNumber: 'NEW-1', live: true, blockers: [], notes: ['Cable NEW-1 is not in the Cable Master yet.'], lines: [
      { drumCode: 'DR-NEW', lengthM: 500, isDefault: true, currentDefault: null, state: 'ADDED', warnings: ['Maximum usable length is 400 m, while the required maximum length is 500 m.'] },
      { drumCode: 'DR-OLD', lengthM: 250, isDefault: null, currentDefault: true, state: 'REMOVED', warnings: [] },
    ] }],
  });

  it('R13-14.6: drums and drum lists are shown under the cables, field by field, and Approve says what it takes', async () => {
    await open(manager, { batches: [drumBatch()] }, { review: drumReviewAnswer, decision: { drumRows: 2, drumsCreated: ['DR-NEW'], drumsUpdated: ['DR-OLD'], cableDrumLists: ['NEW-1'] } });
    await ui!.waitFor(() => !(ui!.byTestId('cable-import-approve') as HTMLButtonElement).disabled, 'Approve on');
    assert.equal(ui!.byTestId('cable-import-counts').textContent, 'In this file: 2 cables, 2 drums, 1 cable drum list');
    assert.match(ui!.byTestId('cable-import-approve').textContent ?? '', /^Approve all: 2 cables, 2 drums, 1 cable drum list$/);
    assert.match(ui!.byTestId('cable-import-drums').textContent ?? '', /Flange: 1400 → 1500/);
    assert.equal(ui!.all('[data-testid="cable-import-drum-review"]').length, 2, 'five items wait: they open by themselves');
    await ui!.click(ui!.byTestId('cable-import-drums-show-all'));
    assert.equal(ui!.all('[data-testid="cable-import-drum-review"]').length, 0, 'Hide all');
    await ui!.click(ui!.byTestId('cable-import-drums-show-all'));
    const [fresh, old] = ui!.all('[data-testid="cable-import-drum-review"]').map((d) => d.textContent ?? '');
    assert.match(fresh, /Clearance Mm——Filled in by the system: 50/);
    assert.match(fresh, /Empty Drum Net Weight Kg——Not given/);
    assert.match(old, /Flange15001400Changed/);
    assert.match(old, /Empty Drum Net Weight Kg—180Not given: the current value stays/);
    const list = ui!.byTestId('cable-import-cable-drum-review').textContent ?? '';
    assert.match(list, /Warning: Maximum usable length is 400 m/);
    assert.match(list, /DR-OLD250—DefaultRemoved/);
    await ui!.click(ui!.byTestId('cable-import-approve'));
    assert.deepEqual(calls().find((c) => c.url.endsWith('/imports/b1/decision'))!.body, { decision: 'APPROVE' });
    assert.match(ui!.byTestId('cable-import-notice').textContent ?? '', /Drum Master: 1 drum added, 1 changed\. Drum list approved for 1 cable\./);
  });

  it('R13-14.6: picked drums are decided apart from the cables', async () => {
    await open(manager, { batches: [drumBatch()] }, { review: drumReviewAnswer });
    await ui!.waitFor(() => !(ui!.byTestId('cable-import-approve') as HTMLButtonElement).disabled, 'Approve on');
    await ui!.click(ui!.host.querySelector<HTMLInputElement>('input[aria-label="Pick DR-OLD"]')!);
    assert.match(ui!.byTestId('cable-import-approve').textContent ?? '', /^Approve the picked: 1 drum$/);
    await ui!.click(ui!.byTestId('cable-import-approve'));
    assert.deepEqual(calls().find((c) => c.url.endsWith('/imports/b1/decision'))!.body, { decision: 'APPROVE', rowIds: ['d2'] });
  });

  it('R13-14.6: a file of drums alone has no cable table, and an engineer is offered no decision', async () => {
    await open(engineer, { batches: [drumBatch({ rows: [], pendingRows: 0, canDecide: false, cableDrums: undefined })] });
    assert.equal(ui!.all('[data-testid="cable-import-row"]').length + ui!.all('[data-testid="cable-import-show-all"]').length, 0);
    assert.equal(ui!.all('[data-testid="cable-import-drums-row"]').length, 2);
    assert.equal(ui!.all('[data-testid="cable-import-approve"]').length, 0);
    assert.match(ui!.byTestId('cable-import-cannot-decide').textContent ?? '', /Waiting for a Technical Office manager/);
  });
});
