import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToString } from 'react-dom/server';
import { TechnicalOfficeWorkTable } from './TechnicalOfficeWorkTable';
import { TechnicalOfficeRequestHeader } from './TechnicalOfficeRequestHeader';
import { TechnicalOfficeKeyFacts } from './TechnicalOfficeKeyFacts';
import { TechnicalOfficeSection } from './TechnicalOfficeSection';
import { ActionBar, splitActionBarActions, type ActionBarAction } from '../ui/ActionBar';
import {
  canAnswerCustomerOnRequest,
  engineerNextAction,
  groupWorkByInquiry,
  inquiryRowClickAction,
  requestKeyFacts,
  requestPrimaryAction,
  technicalOfficeSlaLabel,
  technicalOfficeStateLabel,
  type TechnicalOfficeWorkItem,
} from './technicalOfficeWorkPresentation';

const read = (path: string) => readFileSync(path, 'utf8');
const lines = (path: string) => read(path).split('\n').length;

const v2 = { versionNo: 2, isCurrent: true, status: 'SUBMITTED', commercialMetadata: {} };
const item = (over: Partial<TechnicalOfficeWorkItem>): TechnicalOfficeWorkItem => ({
  id: 'r',
  requestNumber: 'TCR-1',
  state: 'SUBMITTED_TO_TO',
  customerName: 'ELAND Cables',
  inquiryId: 'inq-a',
  inquiryNumber: 'INQ26-00007',
  inquiryVersion: v2,
  sentByName: 'Sara Sales',
  sentAt: '2026-12-10T08:00:00.000Z',
  updatedAt: '2026-12-10T08:00:00.000Z',
  sla: { status: 'ON_TRACK', elapsedHours: 2, remainingHours: 22, targetHours: 24 },
  assignedToUserId: null,
  assignedToName: null,
  ...over,
});

const three = [
  item({ id: 'a1', requestNumber: 'TCR-11', sentAt: '2026-12-10T08:00:00.000Z' }),
  item({ id: 'a2', requestNumber: 'TCR-12', state: 'TO_IN_REVIEW', assignedToUserId: 'e1', assignedToName: 'Omar Engineer', sla: { status: 'BREACHED', elapsedHours: 30, targetHours: 24 } }),
  item({ id: 'a3', requestNumber: 'TCR-13', state: 'CABLE_CREATED', assignedToUserId: 'e1', assignedToName: 'Omar Engineer', sentAt: '2026-12-11T09:00:00.000Z' }),
];
const other = item({ id: 'b1', requestNumber: 'TCR-21', inquiryId: 'inq-b', inquiryNumber: 'INQ26-00009', sentAt: '2026-12-12T10:00:00.000Z' });

describe('item 12: one row per inquiry with its requests nested', () => {
  it('groups three requests of one inquiry into one row, newest inquiry first', () => {
    const groups = groupWorkByInquiry([...three, other]);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].inquiryNumber, 'INQ26-00009', 'newest first');
    const inq7 = groups[1];
    assert.equal(inq7.requestCount, 3);
    assert.deepEqual(inq7.requests.map((r) => r.requestNumber)[0], 'TCR-12', 'the late request leads its inquiry');
    assert.equal(inq7.sentAt, '2026-12-11T09:00:00.000Z', 'sent time is the latest request sent');
    assert.equal(inq7.assigneeSummary, 'Omar Engineer · 1 unassigned');
    assert.equal(inq7.sentByName, 'Sara Sales');
  });

  it('renders the inquiry row with count, sender, sent time, status, SLA, assignee and its three nested rows', () => {
    const html = renderToString(
      <TechnicalOfficeWorkTable items={[...three, other]} onOpenRequest={() => undefined} defaultExpanded emptyText="none" renderActions={(r) => <span>{`act-${r.requestNumber}`}</span>} />
    );
    assert.equal((html.match(/data-testid="to-inquiry-row"/g) || []).length, 2, 'one row per inquiry');
    assert.equal((html.match(/data-testid="to-request-row"/g) || []).length, 3, 'three nested request rows');
    assert.match(html, /3 requests/);
    assert.match(html, /INQ26-00007/);
    assert.match(html, /V2 · Current/);
    assert.match(html, /Sara Sales/);
    assert.match(html, /Late by 6h/);
    assert.match(html, /Unassigned/);
    assert.match(html, /Omar Engineer/);
    assert.match(html, /cursor-pointer/);
    for (const n of ['TCR-11', 'TCR-12', 'TCR-13', 'TCR-21']) assert.match(html, new RegExp(`act-${n}`), `actions on ${n}`);
    for (const header of ['Inquiry', 'Customer', 'Sent by', 'Sent', 'Status', 'SLA', 'Assigned to', 'Actions']) {
      assert.match(html, new RegExp(`<th scope="col">${header}</th>`));
    }
  });

  it('the inquiry number opens the inquiry and the TCR opens the request, as links on the row', () => {
    const html = renderToString(
      <TechnicalOfficeWorkTable items={[...three, other]} onOpenRequest={() => undefined} onOpenInquiry={() => undefined} defaultExpanded emptyText="none" />
    );
    // Both inquiry numbers are links to their inquiry.
    assert.match(html, /<button type="button" data-testid="to-open-inquiry"[^>]*title="Open inquiry INQ26-00009"[^>]*>INQ26-00009<\/button>/);
    assert.match(html, /data-testid="to-open-inquiry"[^>]*>INQ26-00007<\/button>/);
    // The single-request row's TCR and every nested TCR are links to the request.
    for (const n of ['TCR-11', 'TCR-12', 'TCR-13', 'TCR-21']) {
      assert.match(html, new RegExp(`data-testid="to-open-request"[^>]*title="Open request ${n}"[^>]*>${n}</button>`), n);
    }
    // A user who may not open inquiries gets the number as plain text; the TCR still opens the request.
    const plain = renderToString(<TechnicalOfficeWorkTable items={[other]} onOpenRequest={() => undefined} emptyText="none" />);
    assert.doesNotMatch(plain, /to-open-inquiry/);
    assert.match(plain, /data-testid="to-open-request"[^>]*>TCR-21<\/button>/);
    // Both pages pass the inquiry link only with the permission to open inquiries.
    for (const page of ['TechnicalOfficeDashboardS1.tsx', 'TechnicalOfficeMyWorkS6.tsx']) {
      const src = readFileSync(`src/components/technical-office/${page}`, 'utf8');
      assert.match(src, /const openInquiry = hasPermission\('salesQuotations'\)\s*\? \(inquiryId: string\) => navigate\(internalPathForTab\('sales_quotations'\), \{ state: \{ inquiryId \} \}\)/, page);
      assert.match(src, /onOpenInquiry=\{openInquiry\}/, page);
    }
    // On My work the TCR link always opens the request details page, even when the row opens design.
    const myWork = readFileSync('src/components/technical-office/TechnicalOfficeMyWorkS6.tsx', 'utf8');
    assert.match(myWork, /onOpenRequestDetails=\{openRequestPage\}/);
  });

  it('collapsed, the nested rows are hidden behind the expander', () => {
    const html = renderToString(<TechnicalOfficeWorkTable items={three} onOpenRequest={() => undefined} emptyText="none" />);
    assert.equal((html.match(/data-testid="to-request-row"/g) || []).length, 0);
    assert.match(html, /aria-expanded="false"/);
  });

  it('S1 uses the shared table, the shared Assign control and the existing endpoint with the "all" scope', () => {
    const s1 = read('src/components/technical-office/TechnicalOfficeDashboardS1.tsx');
    assert.match(s1, /<TechnicalOfficeWorkTable/);
    assert.match(s1, /<TechnicalOfficeAssignControl/);
    assert.match(s1, /fetchSectionHeadDashboard\(jwtToken, \{ scope \}\)/);
    assert.match(s1, /useState<Scope>\('all'\)/);
    assert.doesNotMatch(s1, /window\.prompt/);
    const s2 = read('src/components/technical-office/TechnicalOfficeDispatchQueueS2.tsx');
    assert.match(s2, /<TechnicalOfficeAssignControl/, 'the queue reuses the same Assign control');
    assert.match(s2, /useAssignRequest\(/);
  });
});

describe('item 12/13: opening rows', () => {
  it('a one-request inquiry opens the request; a multi-request inquiry shows its requests', () => {
    const groups = groupWorkByInquiry([...three, other]);
    assert.equal(inquiryRowClickAction(groups.find((g) => g.inquiryNumber === 'INQ26-00009')!), 'open-request');
    assert.equal(inquiryRowClickAction(groups.find((g) => g.inquiryNumber === 'INQ26-00007')!), 'toggle-requests');
  });

  it('with defaultExpanded every inquiry (including ones that appear after a refresh) shows its nested rows', () => {
    const first = renderToString(<TechnicalOfficeWorkTable items={three} onOpenRequest={() => undefined} defaultExpanded emptyText="none" />);
    assert.equal((first.match(/data-testid="to-request-row"/g) || []).length, 3);
    assert.match(first, /aria-expanded="true"/);
    const table = read('src/components/technical-office/TechnicalOfficeWorkTable.tsx');
    assert.match(table, /expanded\[key\] \?\? defaultExpanded/, 'untoggled groups follow defaultExpanded');
  });

  it('rows can be opened from the keyboard', () => {
    const html = renderToString(<TechnicalOfficeWorkTable items={three} onOpenRequest={() => undefined} defaultExpanded emptyText="none" />);
    assert.equal((html.match(/<tr[^>]*tabindex="0"/g) || []).length, 4, 'inquiry row and its three request rows take focus');
    const table = read('src/components/technical-office/TechnicalOfficeWorkTable.tsx');
    assert.match(table, /event\.key === 'Enter'/);
  });

  it('the action banners on S1 and S2 clear both message channels before every action', () => {
    for (const path of ['src/components/technical-office/TechnicalOfficeDashboardS1.tsx', 'src/components/technical-office/TechnicalOfficeDispatchQueueS2.tsx']) {
      const src = read(path);
      assert.match(src, /assignment\.setError\(null\);\s*assignment\.setNotice\(null\);/, path);
      assert.match(src, /clearMessages\(\);\s*return assignment\.assign\(/, `${path}: assigning clears the page message`);
    }
  });
});

describe('item 12: staff-only work fields', () => {
  it('customer action answers leave out the sender name and inquiry version', async () => {
    const { withoutStaffWorkFields } = await import('../../server/customCableRequestRoutes');
    const view = { id: 'r', state: 'SUBMITTED_TO_TO', sentByName: 'Sara Sales', inquiryVersion: v2 };
    assert.deepEqual(withoutStaffWorkFields(view, { userType: 'customer' }), { id: 'r', state: 'SUBMITTED_TO_TO' });
    assert.equal(withoutStaffWorkFields(view, { userType: 'internal' }).sentByName, 'Sara Sales');
  });
});

describe('item 13: My work', () => {
  it('uses the same table, most urgent first, with the next step on the row', () => {
    const s6 = read('src/components/technical-office/TechnicalOfficeMyWorkS6.tsx');
    assert.match(s6, /<TechnicalOfficeWorkTable/);
    assert.match(s6, /order="urgent"/);
    assert.match(s6, /engineerNextAction\(item\)/);
    assert.match(s6, /defaultExpanded/, 'My work opens every inquiry, so each request is one click away');
    // The order S6 actually uses: the inquiry with the late request leads, even though INQ26-00009 is newer.
    const urgent = groupWorkByInquiry([other, three[0], three[2], three[1]], 'urgent');
    assert.deepEqual(urgent.map((g) => g.inquiryNumber), ['INQ26-00007', 'INQ26-00009']);
    assert.equal(urgent[0].requests[0].requestNumber, 'TCR-12', 'late request first inside its inquiry');
    const newest = groupWorkByInquiry([other, ...three], 'newest');
    assert.equal(newest[0].inquiryNumber, 'INQ26-00009', 'the dashboard order is newest first');
    assert.equal(engineerNextAction({ state: 'TO_IN_REVIEW' }).label, 'Continue the design');
    assert.equal(engineerNextAction({ state: 'CABLE_CREATED' }).target, 'request');
    const shell = read('src/components/internal/TechnicalOffice.tsx');
    assert.match(shell, /'my-work'/, 'engineers still land on My work');
  });
});

describe('item 16: request pages', () => {
  it('plain status and SLA words', () => {
    assert.equal(technicalOfficeStateLabel('CABLE_CREATED').label, 'Waiting for Tech Lead approval');
    assert.equal(technicalOfficeSlaLabel({ status: 'AT_RISK', elapsedHours: 20, remainingHours: 4, targetHours: 24 }).label, 'Due soon · 4h left');
    assert.equal(technicalOfficeSlaLabel({ status: 'ON_TRACK' }, 'COSTING_IN_PROGRESS').label, 'Left the office');
  });

  it('one primary action that follows the state', () => {
    assert.equal(requestPrimaryAction({ state: 'SUBMITTED_TO_TO', holderUserId: null, canManage: true }).kind, 'assign');
    assert.equal(requestPrimaryAction({ state: 'CABLE_CREATED', holderUserId: 'e1', canManage: true }).kind, 'approve');
    assert.equal(requestPrimaryAction({ state: 'TO_IN_REVIEW', holderUserId: 'e1', canManage: false }).kind, 'submit_for_approval');
    assert.equal(requestPrimaryAction({ state: 'CABLE_CREATED', holderUserId: 'e1', canManage: false }).kind, 'none');
    assert.equal(requestPrimaryAction({ state: 'SUBMITTED_TO_TO', holderUserId: null, canManage: false }).kind, 'none');
    // Customer messages on the request page follow the same rule as the custom cable request drawer.
    assert.equal(canAnswerCustomerOnRequest(['technical office manager']), true);
    assert.equal(canAnswerCustomerOnRequest(['SYSTEM_ADMINISTRATOR']), true);
    assert.equal(canAnswerCustomerOnRequest(['TECHNICAL_OFFICE_SECTION_HEAD']), false);
    assert.equal(canAnswerCustomerOnRequest(['TECHNICAL_OFFICE_ENGINEER']), false);
    assert.match(read('src/components/technical-office/TechnicalOfficeRequestDetailS3.tsx'), /canAnswerCustomerOnRequest\(roleCodes\) \? \(\s*<RequestMessageTabs/);
  });

  it('the shared header shows inquiry and request number, version, status, SLA and "Unassigned"', () => {
    const html = renderToString(
      <TechnicalOfficeRequestHeader
        requestNumber="TCR-12"
        inquiryNumber="INQ26-00007"
        inquiryVersion={v2}
        customerName="ELAND Cables"
        state="TO_IN_REVIEW"
        sla={{ status: 'ON_TRACK', remainingHours: 10, targetHours: 24 }}
        assigneeName={null}
      />
    );
    for (const text of ['INQ26-00007', 'TCR-12', 'V2 · Current', 'In design', 'On track · 10h left', 'Unassigned', 'ELAND Cables']) {
      assert.ok(html.includes(text), text);
    }
  });

  it('the key facts: cable, quantity and length, sender and time, deadline', () => {
    const facts = requestKeyFacts({ description: 'NA2XS(F)2Y 1x240', requestedQuantity: 3, requestedLengthMeters: 500, sentByName: 'Sara Sales', sentAt: '2026-12-10T08:00:00.000Z', deadline: null });
    assert.deepEqual(facts.map((f) => f.label), ['Cable asked for', 'Quantity and length', 'Sent by', 'Deadline']);
    assert.equal(facts[1].value, 'Qty 3 · 500 m');
    const html = renderToString(<TechnicalOfficeKeyFacts facts={{ description: 'X', sentByName: 'Sara Sales' }} />);
    assert.match(html, /data-testid="to-key-facts"/);
    assert.match(html, /Sara Sales/);
  });

  it('the ActionBar shows one primary and puts the rest in the "More actions" menu', () => {
    const actions: ActionBarAction[] = [
      { id: 'approve', label: 'Approve & send to costing', kind: 'primary', onClick: () => undefined },
      { id: 'submit', label: 'Submit', kind: 'primary', hidden: true },
      { id: 'reject', label: 'Reject', kind: 'danger', inMenu: true, reason: { label: 'r', confirmLabel: 'Reject', onConfirm: () => undefined } },
      { id: 'chase', label: 'Chase', inMenu: true, onClick: () => undefined },
    ];
    const split = splitActionBarActions(actions);
    assert.deepEqual(split.inBar.map((a) => a.id), ['approve']);
    assert.deepEqual(split.inMenu.map((a) => a.id), ['reject', 'chase']);
    const html = renderToString(<ActionBar title="t" actions={actions} />);
    assert.match(html, /data-action="approve"/);
    assert.match(html, /data-action="more-actions"/);
    assert.doesNotMatch(html, /data-action="reject"/, 'the menu is closed until opened');
  });

  it('S3: shared header, key facts and sections in the manager order; secondary actions in the menu with reasons', () => {
    const s3 = read('src/components/technical-office/TechnicalOfficeRequestDetailS3.tsx');
    for (const c of ['<TechnicalOfficeRequestHeader', '<TechnicalOfficeKeyFacts', '<ActionBar', '<TechnicalOfficeSection']) assert.ok(s3.includes(c), c);
    const order = ['title="Summary"', 'title="Assignment"', 'title="Approval"', 'title="History and messages"'].map((t) => s3.indexOf(t));
    assert.ok(order.every((i) => i > 0) && order.every((i, k) => k === 0 || i > order[k - 1]), 'Summary, Assignment, Approval, History');
    for (const id of ['reject', 'chase', 'escalate', 'cancel', 'resolve']) {
      assert.match(s3, new RegExp(`id: '${id}',[\\s\\S]{0,80}inMenu: true`), `${id} is in the menu`);
    }
    assert.doesNotMatch(s3, /window\.prompt/);
    assert.match(s3, /<RequestHistoryList/);
    assert.match(s3, /<RequestCommentsPanel/);
  });

  it('VIP Custom Cables build card: the engineer sections in the order of the work', () => {
    const wb = read('src/components/technical-office/TeDesignWorkbench.tsx');
    assert.ok(wb.includes('<VipCustomCablesWorkspace'), 'the workbench opens the VIP Custom Cables workspace');
    const card = read('src/components/technical-office/vip-cables/VipCableBuildCard.tsx');
    assert.ok(card.includes('<TechnicalOfficeSection'));
    const order = ['title="Rematch"', 'title="Change specs and rematch"', 'title="Cable history"', 'title="Design files"', 'title="Messages"'].map((t) => card.indexOf(t));
    assert.ok(order.every((i) => i > 0) && order.every((i, k) => k === 0 || i > order[k - 1]), 'engineer section order');
  });

  it('neither the workbench nor the matching panel stays over about 300 lines', () => {
    for (const f of [
      'TeDesignWorkbench.tsx',
      'DesignBomMatchingPanel.tsx',
      'TicketMatchingPanel.tsx',
      'UploadedCablesCatalogPanel.tsx',
      'MatchCandidateCard.tsx',
      'useTicketMatching.ts',
      'vip-cables/useVipCableBuild.ts',
      'vip-cables/VipCableBuildCard.tsx',
      'vip-cables/VipCableBuildPage.tsx',
      'vip-cables/VipCableDocumentReader.tsx',
      'vip-cables/VipCustomCablesList.tsx',
      'TechnicalOfficeDispatchQueueS2.tsx',
      'TechnicalOfficeRequestDetailS3.tsx',
    ]) {
      assert.ok(lines(`src/components/technical-office/${f}`) <= 300, `${f} is ${lines(`src/components/technical-office/${f}`)} lines`);
    }
  });

  it('a section panel is a collapsible shared Card that can start collapsed', () => {
    const closed = renderToString(
      <TechnicalOfficeSection title="History" defaultOpen={false}>
        <p>inside</p>
      </TechnicalOfficeSection>
    );
    assert.match(closed, /aria-expanded="false"/);
    assert.doesNotMatch(closed, /inside/);
    assert.match(closed, /eq-panel/);
    const open = renderToString(
      <TechnicalOfficeSection title="Summary">
        <p>inside</p>
      </TechnicalOfficeSection>
    );
    assert.match(open, /inside/);
  });
});
