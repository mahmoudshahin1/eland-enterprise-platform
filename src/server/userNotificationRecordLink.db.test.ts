/**
 * Item 5: a notification created without a link still opens its record. createUserNotification fills the
 * record's path from the event, the entity and who receives it (staff get the internal page, a customer
 * gets their portal page).
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { getPrisma, disconnectPrisma } from './db';
import { createUserNotification } from './userNotificationService';

const prisma = getPrisma();
const created: string[] = [];

after(async () => {
  if (prisma && created.length) await prisma.userNotification.deleteMany({ where: { id: { in: created } } });
  await disconnectPrisma();
});

test('a link-less notification to a staff member opens the quotation on the internal side', { skip: !prisma }, async () => {
  const staff = await prisma!.userAccount.findFirst({ where: { userType: 'internal' }, select: { id: true } });
  if (!staff) return;
  const row = await createUserNotification({
    userAccountId: staff.id,
    title: 'Record link test',
    message: 'Record link test',
    eventCode: 'QUOTATION_ISSUED',
    entityType: 'CommercialInquiry',
    entityId: 'inq-link-test',
  });
  created.push((row as { id: string }).id);
  assert.match((row as { link: string | null }).link ?? '', /^\/internal\/.*inq-link-test/);
});

test('a link-less notification to a customer opens their own portal page for the record', { skip: !prisma }, async () => {
  const customer = await prisma!.userAccount.findFirst({ where: { userType: 'customer' }, select: { id: true } });
  if (!customer) return;
  const row = await createUserNotification({
    userAccountId: customer.id,
    title: 'Record link test',
    message: 'Record link test',
    eventCode: 'QUOTATION_ISSUED',
    entityType: 'CommercialInquiry',
    entityId: 'inq-link-test',
  });
  created.push((row as { id: string }).id);
  assert.equal((row as { link: string | null }).link, '/customer/inquiries/inq-link-test');
});

test('a given link is kept as it is', { skip: !prisma }, async () => {
  const staff = await prisma!.userAccount.findFirst({ where: { userType: 'internal' }, select: { id: true } });
  if (!staff) return;
  const row = await createUserNotification({
    userAccountId: staff.id,
    title: 'Record link test',
    message: 'Record link test',
    eventCode: 'QUOTATION_ISSUED',
    entityType: 'CommercialInquiry',
    entityId: 'inq-link-test',
    link: '/internal/quotations?inquiry=inq-link-test',
  });
  created.push((row as { id: string }).id);
  assert.equal((row as { link: string | null }).link, '/internal/quotations?inquiry=inq-link-test');
});
