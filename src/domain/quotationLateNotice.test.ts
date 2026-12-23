import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { planLateNotice, summarizeLateItems, lateNoticeLink, QUOTATION_LATE_EVENT, type LateNoticeFacts } from './quotationLateNotice';
import { resolveNotificationTarget } from './notificationNavigation';
import { notificationDepartment, notificationRecordPath } from './notificationTargets';
import { isInternalTabAllowed, type InternalNavTab } from './internalNavPolicy';
import { internalTabFromPath } from '../app/shellRoutes';
import { isActionRequired } from './notificationCenter';
import { COUNTER_DEPARTMENT_LABEL } from './quotationFlow';

const base: LateNoticeFacts = {
  inquiryNumber: 'QUO26-00007',
  versionNo: 2,
  department: 'TECHNICAL_OFFICE',
  holderUserId: null,
  holderName: null,
  salesOwnerUserIds: ['sales-1'],
  regionSalesManagerIds: [],
};

describe('late notice: who is told (LR7)', () => {
  it('Technical Office with an engineer: the engineer and every Technical Office manager', () => {
    const plan = planLateNotice({ ...base, holderUserId: 'eng-1', holderName: 'Mona Engineer' });
    assert.deepEqual(plan.users, ['eng-1']);
    assert.deepEqual(plan.roles, ['TECHNICAL_OFFICE_MANAGER']);
    assert.equal(plan.page, 'technical_office');
    assert.equal(plan.title, 'QUO26-00007 V2 is late at Technical Office');
    assert.equal(plan.message, 'Mona Engineer has it. Over 3 working days (Sunday to Thursday).');
  });

  it('Technical Office, in the box with nobody on it: the managers only', () => {
    const plan = planLateNotice(base);
    assert.deepEqual(plan.users, []);
    assert.deepEqual(plan.roles, ['TECHNICAL_OFFICE_MANAGER']);
    assert.equal(plan.message, 'In the box, nobody has it. Over 3 working days (Sunday to Thursday).');
  });

  it('Procurement and Costing with no holder: the manager and every user of the department', () => {
    const procurement = planLateNotice({ ...base, department: 'PROCUREMENT' });
    assert.deepEqual(procurement.roles, ['PROCUREMENT_MANAGER', 'PROCUREMENT_USER']);
    assert.equal(procurement.page, 'procurement');
    const costing = planLateNotice({ ...base, department: 'COSTING' });
    assert.deepEqual(costing.roles, ['COSTING_MANAGER', 'COSTING_USER']);
    assert.equal(costing.page, 'costing');
    assert.equal(costing.title, 'QUO26-00007 V2 is late at Costing');
  });

  it('Procurement and Costing with a holder: the holder and the manager, not every user', () => {
    const procurement = planLateNotice({ ...base, department: 'PROCUREMENT', holderUserId: 'p-1', holderName: 'Pat Buyer' });
    assert.deepEqual(procurement.users, ['p-1']);
    assert.deepEqual(procurement.roles, ['PROCUREMENT_MANAGER']);
    const costing = planLateNotice({ ...base, department: 'COSTING', holderUserId: 'c-1', holderName: 'Cy Coster' });
    assert.deepEqual(costing.users, ['c-1']);
    assert.deepEqual(costing.roles, ['COSTING_MANAGER']);
  });

  it('Sales: the owning representative and the Sales Manager of the region', () => {
    const plan = planLateNotice({ ...base, department: 'SALES', regionSalesManagerIds: ['mgr-1', 'mgr-2'] });
    assert.deepEqual(plan.users, ['sales-1', 'mgr-1', 'mgr-2']);
    assert.deepEqual(plan.roles, []);
    assert.equal(plan.page, 'sales');
  });

  it('Sales in a region with no active Sales Manager: the owner and the Administrator', () => {
    const plan = planLateNotice({ ...base, department: 'SALES', regionSalesManagerIds: [] });
    assert.deepEqual(plan.users, ['sales-1']);
    assert.deepEqual(plan.roles, ['SYSTEM_ADMINISTRATOR']);
  });

  it('Sales with no owner and no region manager still reaches the Administrator, and never lists a person twice', () => {
    const none = planLateNotice({ ...base, department: 'SALES', salesOwnerUserIds: [] });
    assert.deepEqual(none.users, []);
    assert.deepEqual(none.roles, ['SYSTEM_ADMINISTRATOR']);
    assert.match(none.message, /Nobody owns it yet/);
    const twice = planLateNotice({ ...base, department: 'SALES', salesOwnerUserIds: ['m-1'], regionSalesManagerIds: ['m-1'] });
    assert.deepEqual(twice.users, ['m-1']);
  });

  it('a person with a role and a name in the plan is not told by a Planning rule: Planning has no department here', () => {
    const departments = ['TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'SALES'] as const;
    for (const department of departments) {
      const plan = planLateNotice({ ...base, department });
      assert.ok(!plan.roles.some((r) => r.startsWith('PLANNING')), department);
    }
  });
});

describe('late notice: the first scan summary (LR10)', () => {
  const item = (n: number, department: 'TECHNICAL_OFFICE' | 'COSTING' = 'TECHNICAL_OFFICE') => ({
    inquiryNumber: `QUO26-${String(n).padStart(5, '0')}`,
    versionNo: 1,
    department,
    page: department === 'COSTING' ? ('costing' as const) : ('technical_office' as const),
  });

  it('five quotations late at the Technical Office make one notice', () => {
    const summary = summarizeLateItems([1, 2, 3, 4, 5].map((n) => item(n)));
    assert.ok(summary);
    assert.equal(summary.title, '5 quotations are late at Technical Office');
    assert.match(summary.message, /QUO26-00001 V1, QUO26-00002 V1/);
    assert.equal(summary.page, 'technical_office');
  });

  it('one quotation reads in the singular, several departments in one title, a long list is cut', () => {
    assert.equal(summarizeLateItems([item(1)])?.title, '1 quotation is late at Technical Office');
    const mixed = summarizeLateItems([item(1), item(2, 'COSTING'), item(3, 'COSTING')]);
    assert.equal(mixed?.title, '3 quotations are late');
    assert.equal(mixed?.page, 'costing', 'the department with the most late quotations');
    const long = summarizeLateItems(Array.from({ length: 12 }, (_, i) => item(i + 1)));
    assert.match(long?.message ?? '', /and 4 more\.$/);
  });

  it('nothing late: no notice', () => {
    assert.equal(summarizeLateItems([]), null);
  });
});

describe('late notice: where it opens', () => {
  it('a quotation notice opens that quotation on the department\'s own page; a summary opens the department list', async () => {
    const { lateNoticeLink } = await import('./quotationLateNotice');
    assert.equal(lateNoticeLink('technical_office', 'q 1'), '/internal/technical-office/quotations/q%201');
    assert.equal(lateNoticeLink('procurement', 'q1'), '/internal/procurement?inquiry=q1');
    assert.equal(lateNoticeLink('costing', 'q1'), '/internal/costing?tab=quotation_box&inquiry=q1');
    assert.equal(lateNoticeLink('sales', 'q1'), '/internal/quotations?inquiry=q1');
    assert.equal(lateNoticeLink('technical_office', null), '/internal/technical-office');
    assert.equal(lateNoticeLink('costing', null), '/internal/costing?tab=quotation_box');
  });
});

describe('late notice: the bell opens the quotation at that department\'s own page', () => {
  const INQ = 'inq_late_1';
  const ROLES: Record<string, string[]> = {
    TECHNICAL_OFFICE: ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER'],
    PROCUREMENT: ['PROCUREMENT_USER', 'PROCUREMENT_MANAGER'],
    COSTING: ['COSTING_USER', 'COSTING_MANAGER'],
    SALES: ['SALES_REPRESENTATIVE', 'SALES_MANAGER'],
  };

  for (const department of ['TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'SALES'] as const) {
    it(`${COUNTER_DEPARTMENT_LABEL[department]}: the stored link is followed and every recipient role can open that page`, () => {
      const plan = planLateNotice({ ...base, department });
      const link = lateNoticeLink(plan.page, INQ);
      for (const role of ROLES[department]) {
        const target = resolveNotificationTarget({ link, eventCode: QUOTATION_LATE_EVENT, entityType: 'CommercialInquiry', entityId: INQ }, 'internal', [role]);
        assert.deepEqual(target, { kind: 'path', path: link, inquiryId: INQ }, `${department} / ${role}`);
        const tab = internalTabFromPath(link.split(/[?#]/)[0]);
        assert.ok(tab, `${link} is an internal page`);
        assert.ok(isInternalTabAllowed(tab as InternalNavTab, [role]), `${role} cannot open ${link}`);
      }
      assert.ok(link.includes(INQ), 'it names the quotation');
    });
  }

  it('an old row with no link opens the department page of the person who reads it', () => {
    const row = { eventCode: QUOTATION_LATE_EVENT, entityType: 'CommercialInquiry', entityId: INQ };
    assert.equal(notificationRecordPath(row, 'internal', ['TECHNICAL_OFFICE_MANAGER']), `/internal/technical-office/quotations/${INQ}`);
    assert.equal(notificationRecordPath(row, 'internal', ['COSTING_MANAGER']), `/internal/costing?tab=quotation_box&inquiry=${INQ}`);
    assert.equal(notificationRecordPath(row, 'internal', ['PROCUREMENT_MANAGER']), `/internal/procurement?inquiry=${INQ}`);
    assert.equal(notificationRecordPath(row, 'internal', ['SALES_MANAGER']), `/internal/quotations?inquiry=${INQ}`);
  });

  it('the bell shows it as Action required and the event has a department', () => {
    const item = { id: 'n1', title: 'x', message: 'y', eventCode: QUOTATION_LATE_EVENT, link: `/internal/technical-office/quotations/${INQ}`, read: false, createdAt: '2026-12-22T10:00:00Z' };
    assert.equal(isActionRequired(item as never), true, 'unread: Action required');
    assert.equal(isActionRequired({ ...item, read: true } as never), false, 'once opened (read) it no longer asks');
    assert.ok(notificationDepartment(QUOTATION_LATE_EVENT));
  });
});
