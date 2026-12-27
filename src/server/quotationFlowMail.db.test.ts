/** The mails of the path, from the database: the step mail's facts and the administrator's one summary. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { getPrisma } from './db';
import { notifyQuotationFlow, type QuotationFlowNotice } from './quotationFlowNotifications';

const stamp = `mail${Date.now()}`;

describe('quotation path mails', { skip: !process.env.DATABASE_URL }, () => {
  const ids: Record<string, string> = {};
  const email = (who: string) => `${stamp}-${who}@energya.local`;

  before(async () => {
    const prisma = getPrisma()!;
    for (const [who, code] of [['admin', 'SYSTEM_ADMINISTRATOR'], ['sales', 'SALES_REPRESENTATIVE'], ['eng', 'TECHNICAL_OFFICE_ENGINEER'], ['cost', 'COSTING_USER']] as const) {
      const role = await prisma.role.upsert({ where: { code }, update: {}, create: { code, name: code } });
      const user = await prisma.userAccount.create({ data: { username: email(who), email: email(who), fullName: `${stamp} ${who}`, passwordHash: 'none', userType: 'internal', isActive: true, roles: { create: { roleId: role.id } } } as never });
      ids[who] = user.id;
    }
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `QUO26-${stamp}`,
        customerId: stamp,
        customerName: 'Sample Customer',
        projectName: 'Sample Project',
        lines: { create: Array.from({ length: 12 }, (_, i) => ({ lineNumber: i + 1, cableDescription: `Sample cable ${i + 1}`, requestedLengthMeters: 500 })) },
        quotationFlow: { create: { stage: 'SALES', toStatus: 'RELEASED', salesUserId: ids.sales } },
      },
      include: { quotationFlow: true },
    });
    ids.inquiry = inquiry.id;
    const event = (action: string, who: string, daysAgo: number) =>
      prisma.quotationFlowEvent.create({ data: { flowId: inquiry.quotationFlow!.id, inquiryId: inquiry.id, action, department: 'SALES', toStage: 'SALES', toStatus: 'RELEASED', actorUserId: ids[who], actorName: `${stamp} ${who}`, createdAt: new Date(Date.now() - daysAgo * 86_400_000) } });
    await event('send_to_technical_office', 'sales', 3);
    await event('take', 'eng', 2);
    await event('release', 'eng', 1);
    await event('costing_complete', 'cost', 0);
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.emailOutbox.deleteMany({ where: { entityId: ids.inquiry } });
    await prisma.userNotification.deleteMany({ where: { entityId: ids.inquiry } });
    await prisma.commercialInquiry.deleteMany({ where: { id: ids.inquiry } });
    await prisma.userAccount.deleteMany({ where: { email: { startsWith: stamp } } });
  });

  const notice = (over: Partial<QuotationFlowNotice>): QuotationFlowNotice => ({
    action: 'costing_complete', inquiryId: ids.inquiry, inquiryNumber: `QUO26-${stamp}`, versionNo: 1, customerName: 'Sample Customer',
    actorUserId: ids.cost, actorName: 'Costing Person', comment: '', answer: null, priority: 'URGENT', marketRegion: 'LOCAL',
    salesUserId: ids.sales, holderUserId: null, previousHolderUserId: null, targetUserId: null,
    missingData: 'Line 1: The cable has no BOM.', ...over,
  });
  const mails = (who: string, eventCode: string) => getPrisma()!.emailOutbox.findMany({ where: { toAddress: email(who), entityId: ids.inquiry, eventCode } });

  it('costing complete: Sales gets the facts without price or BOM, the administrator one summary with the timeline', async () => {
    await notifyQuotationFlow(notice({}));
    const [sales] = await mails('sales', 'QUOTATION_FLOW_COSTING_COMPLETE');
    assert.match(sales.bodyText, /Sample Project/);
    assert.match(sales.bodyText, /and 2 more/);
    assert.doesNotMatch(`${sales.bodyText}${sales.bodyHtml}`, /\bBOM\b/);
    const summary = await mails('admin', 'QUOTATION_COMPLETED_ADMIN');
    assert.equal(summary.length, 1);
    assert.match(summary[0].bodyText, /Sent to Technical Office: .*sales[\s\S]*Costed: /);
    assert.match(summary[0].bodyText, /Total: 3 days|Total: 4 days/);
    assert.equal(await getPrisma()!.userNotification.count({ where: { userAccountId: ids.admin, entityId: ids.inquiry } }), 0);
  });

  it('no other step mails the administrator, even when the step names them', async () => {
    await notifyQuotationFlow(notice({ action: 'assign', actorUserId: ids.sales, targetUserId: ids.admin, missingData: null }));
    await notifyQuotationFlow(notice({ action: 'release', actorUserId: ids.eng, missingData: null }));
    assert.equal((await mails('admin', 'QUOTATION_FLOW_ASSIGN')).length, 0);
    assert.equal((await mails('admin', 'QUOTATION_FLOW_RELEASE')).length, 0);
    assert.equal((await mails('admin', 'QUOTATION_COMPLETED_ADMIN')).length, 1);
    assert.equal((await mails('cost', 'QUOTATION_FLOW_RELEASE')).length, 1);
  });
});
