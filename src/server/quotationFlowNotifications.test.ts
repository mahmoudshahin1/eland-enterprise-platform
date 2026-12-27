import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { planQuotationFlowNotice, TECHNICAL_OFFICE_MANAGER_ROLES, PROCUREMENT_ROLES, COSTING_ROLES, PLANNING_ROLES, type QuotationFlowNotice } from './quotationFlowNotifications';
import { containerCountFor, countScheduleDrums, technicalSummaryLine } from './quotationFlowReleaseSummary';

const base: QuotationFlowNotice = {
  action: 'hold',
  inquiryId: 'inq-1',
  inquiryNumber: 'Q26-00042',
  versionNo: 2,
  customerName: 'Nile Contracting',
  actorUserId: 'eng-1',
  actorName: 'Eng One',
  comment: 'Waiting for the voltage',
  answer: null,
  priority: 'NORMAL',
  marketRegion: 'EXPORT_EUROPE',
  salesUserId: 'sales-1',
  holderUserId: 'eng-1',
  previousHolderUserId: 'eng-1',
  targetUserId: null,
};

const plan = (over: Partial<QuotationFlowNotice>) => planQuotationFlowNotice({ ...base, ...over });
const toManager = (entries: ReturnType<typeof planQuotationFlowNotice>) => entries.find((e) => e.roles.includes('TECHNICAL_OFFICE_MANAGER'));

/** Screen 8 of the plan: who hears about each decision. */
describe('Technical Office path: who is told', () => {
  it('Hold tells Sales and the manager, by bell and email, with the reason', () => {
    const out = plan({ action: 'hold' });
    assert.deepEqual(out[0].users, ['sales-1']);
    const mgr = toManager(out);
    assert.ok(mgr, 'the manager hears about a hold');
    assert.deepEqual(mgr.roles, TECHNICAL_OFFICE_MANAGER_ROLES);
    assert.equal(mgr.email, true);
    assert.match(mgr.message, /Waiting for the voltage/);
    assert.match(mgr.link, /technical-office\/quotations\/inq-1/);
  });

  it('sent again after Return to Sales: not called new, and the engineer who had it hears first', () => {
    const [own, office] = plan({ action: 'send_to_technical_office', holderUserId: null, previousHolderUserId: null, lastHolderUserId: 'eng-1', actorUserId: 'sales-1' });
    assert.deepEqual(own.users, ['eng-1']);
    assert.match(own.message, /You held it before/);
    assert.match(office.title, /is back in the Technical Office box/);
    const first = plan({ action: 'send_to_technical_office', holderUserId: null, previousHolderUserId: null, lastHolderUserId: null });
    assert.equal(first.length, 1);
    assert.match(first[0].title, /^New quotation/);
  });

  it('a manager rejects a quotation an engineer holds: the engineer is told; his own rejection tells him nothing', () => {
    const told = (actorUserId: string) => plan({ action: 'reject', actorUserId, previousHolderUserId: 'eng-1' }).some((e) => e.users.includes('eng-1'));
    assert.deepEqual([told('mgr-1'), told('eng-1')], [true, false]);
  });

  it('Costing returns it: Planning, told of the release, is told to wait', () => {
    const planning = plan({ action: 'costing_return_to_technical_office', holderUserId: null }).find((e) => e.roles.join() === PLANNING_ROLES.join());
    assert.match(planning!.message, /Wait for the next release/);
  });

  it('Reject tells Sales and the manager', () => {
    const out = plan({ action: 'reject', comment: 'We do not make it', rejectReasonLabel: 'Missing technical data' });
    assert.deepEqual(out[0].users, ['sales-1']);
    assert.ok(toManager(out)?.email);
    assert.match(toManager(out)!.message, /We do not make it/);
  });

  it('Send to Procurement tells Procurement and the manager', () => {
    const out = plan({ action: 'send_to_procurement' });
    assert.deepEqual(out[0].roles, PROCUREMENT_ROLES);
    assert.ok(toManager(out)?.email);
  });

  it('Return to box tells the manager by bell and email, with the reason', () => {
    const out = plan({ action: 'return_to_box', comment: 'On leave tomorrow' });
    assert.equal(out.length, 1);
    assert.deepEqual(out[0].roles, TECHNICAL_OFFICE_MANAGER_ROLES);
    assert.equal(out[0].email, true);
    assert.match(out[0].message, /On leave tomorrow/);
  });

  it('Return to Sales tells Sales only', () => {
    const out = plan({ action: 'return_to_sales' });
    assert.equal(out.length, 1);
    assert.deepEqual(out[0].users, ['sales-1']);
    assert.equal(toManager(out), undefined);
  });

  it('Release tells Costing, Planning and Sales with the drums and containers', () => {
    const out = plan({
      action: 'release',
      comment: '',
      technicalSummary: { cables: 3, cablesWithDrums: 3, drums: 12, containers: 2, containerTypeCode: '40HC', containerTypeSelected: true },
    });
    assert.deepEqual(out.map((e) => e.roles), [COSTING_ROLES, PLANNING_ROLES, []]);
    for (const e of out) assert.match(e.message, /12 drums, 2 containers \(40HC\)\./);
  });

  it('Release without a container study says so, and still names the drums', () => {
    const out = plan({ action: 'release', technicalSummary: { cables: 1, cablesWithDrums: 1, drums: 1, containers: null, containerTypeCode: null, containerTypeSelected: false } });
    assert.match(out[0].message, /1 drum, no container study\./);
  });

  it('Release with no summary still goes out', () => {
    const out = plan({ action: 'release', technicalSummary: null });
    assert.equal(out.length, 3);
    assert.doesNotMatch(out[0].message, /drum/);
  });
});

describe('release summary', () => {
  it('counts drums over every schedule row and ignores rubbish', () => {
    assert.equal(countScheduleDrums({ rows: [{ noOfDrums: 3 }, { noOfDrums: '2' }, { noOfDrums: -1 }, { noOfDrums: 'x' }, null] }), 5);
    assert.equal(countScheduleDrums(null), 0);
    assert.equal(countScheduleDrums({ rows: 'no' }), 0);
  });

  it('counts the containers of the selected type, else the recommended type', () => {
    const containers = [
      { typeCode: '20DV', drumCountQ3: 4, utilizationWeightPct: 90 },
      { typeCode: '20DV', drumCountQ3: 4, utilizationWeightPct: 80 },
      { typeCode: '20DV', drumCountQ3: 2, utilizationWeightPct: 40 },
      { typeCode: '40HC', drumCountQ3: 10, utilizationWeightPct: 70 },
    ];
    assert.deepEqual(containerCountFor(containers, '20DV'), { containers: 3, typeCode: '20DV', selected: true });
    assert.deepEqual(containerCountFor(containers, null), { containers: 1, typeCode: '40HC', selected: false });
    // A selected type the result does not hold falls back to the recommendation.
    assert.deepEqual(containerCountFor(containers, '45HC'), { containers: 1, typeCode: '40HC', selected: false });
    assert.deepEqual(containerCountFor([], null), { containers: null, typeCode: null, selected: false });
  });

  it('writes one plain line', () => {
    assert.equal(technicalSummaryLine({ cables: 2, cablesWithDrums: 2, drums: 1, containers: 1, containerTypeCode: null, containerTypeSelected: false }), '1 drum, 1 container.');
    assert.equal(technicalSummaryLine(null), '');
  });
});
