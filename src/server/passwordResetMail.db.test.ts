import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { hashPassword } from '../domain/passwordService';
import { disconnectPrisma, getPrisma } from './db';
import { prismaDeliveryStore } from './email/emailOutboxStore';
import { shownMail } from './email/passwordMail';
import { listEmailOutbox } from './emailOutboxService';
import { resetLoginRateLimitForTests } from './httpSecurity';
import { issueAdminPasswordReset, setUserActive, setUserLocked } from './identityAdminRepository';
import { identityAuthRouter } from './identityAuthRoutes';
import { ensureIdentitySeed, loginWithPassword } from './identityService';
import { isResetMailReady, mayResetOwnPassword, newResetCode, resetCodeHash, sendResetCodeTo } from './passwordResetMail';

dotenv.config();

/** Owner decision 9 of 26 December 2026: a forgotten password is replaced with a code sent by the mail service the app already has. */
describe('A forgotten password, by e-mail', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  const stamp = `PR${Date.now().toString(36)}`.toLowerCase();
  const first = `A-${randomUUID()}`;
  const second = `B-${randomUUID()}`;
  const env = { ...process.env };
  let server: Server;
  let base = '';
  let userId = '';
  let email = '';
  let count = 0;

  const post = async (path: string, body: unknown) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const mails = () => getPrisma()!.emailOutbox.findMany({ where: { entityId: userId, eventCode: 'PASSWORD_RESET' }, orderBy: { createdAt: 'desc' } });
  const codeIn = (text: string) => /[A-Z2-9]{4}(?:-[A-Z2-9]{4}){3}/.exec(text)![0];

  before(async () => {
    await ensureIdentitySeed();
    const app = express();
    app.use(express.json());
    app.use('/api/auth', identityAuthRouter);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth`;
  });
  beforeEach(async () => {
    // The mails wait in the outbox for the Outlook bridge: nothing is sent.
    process.env.MAIL_TRANSPORT = 'outlook';
    process.env.MAIL_BRIDGE_TOKEN = randomUUID();
    delete process.env.LOGIN_RATE_LIMIT;
    count += 1;
    email = `${stamp}-${count}@test.local`;
    userId = (await getPrisma()!.userAccount.create({ data: { username: email, email, fullName: 'Mona Test', passwordHash: await hashPassword(first), userType: 'internal' } })).id;
  });
  after(async () => {
    Object.assign(process.env, env);
    await new Promise((resolve) => server.close(resolve));
    await disconnectPrisma();
  });

  it('the code that was sent sets a new password, once, and signs everybody else out', async () => {
    await loginWithPassword(email, first);
    await sendResetCodeTo(`  ${email.toUpperCase()} `);
    const [mail] = await mails();
    assert.equal(mail.toAddress, email);
    const code = codeIn(mail.bodyText);
    // Typed in small letters and without its dashes it is the same code.
    const typed = code.toLowerCase().replace(/-/g, ' ');
    assert.equal((await post('/reset-password', { token: typed, newPassword: second })).status, 200);
    await loginWithPassword(email, second);
    await assert.rejects(loginWithPassword(email, first));
    assert.equal(await getPrisma()!.userSession.count({ where: { userId, revokedAt: null } }), 1);
    assert.equal((await post('/reset-password', { token: code, newPassword: first })).status, 400);
  });

  it('the answer is the same with and without an account, and a second request does not send a second mail', async () => {
    const known = await post('/forgot-password', { email });
    const unknown = await post('/forgot-password', { email: `nobody-${stamp}@test.local` });
    assert.deepEqual(known, unknown);
    assert.equal(known.body.mailReady, true);
    for (let i = 0; i < 40 && (await mails()).length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
    await sendResetCodeTo(email);
    assert.equal((await mails()).length, 1);
  });

  it('an old code does not work', async () => {
    await sendResetCodeTo(email);
    const code = codeIn((await mails())[0].bodyText);
    await getPrisma()!.passwordResetTicket.updateMany({ where: { userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await post('/reset-password', { token: code, newPassword: second })).status, 400);
  });

  it('an account locked by wrong passwords is opened; one the administrator locked or closed is not', async () => {
    const lock = { isLocked: true, status: 'LOCKED' as const };
    await getPrisma()!.userAccount.update({ where: { id: userId }, data: { ...lock, failedLoginAttempts: 5 } });
    await sendResetCodeTo(email);
    const code = codeIn((await mails())[0].bodyText);
    assert.equal((await post('/reset-password', { token: code, newPassword: second })).status, 200);
    await loginWithPassword(email, second);

    // Locked by the administrator after the code was sent: the code opens nothing.
    await getPrisma()!.passwordResetTicket.deleteMany({ where: { userId } });
    await sendResetCodeTo(email);
    const later = codeIn((await mails())[0].bodyText);
    await setUserLocked(userId, true, { id: 'admin', roles: ['SYSTEM_ADMINISTRATOR'], userType: 'internal', permissionCodes: ['ADMIN:USER:LOCK'] });
    assert.equal((await post('/reset-password', { token: later, newPassword: first })).status, 400);
    assert.equal((await getPrisma()!.userAccount.findUniqueOrThrow({ where: { id: userId } })).isLocked, true);

    assert.equal(mayResetOwnPassword({ isActive: false, status: 'INACTIVE', isLocked: false, failedLoginAttempts: 0 }), false);
    assert.equal(mayResetOwnPassword({ isActive: true, status: 'LOCKED', isLocked: true, failedLoginAttempts: 0 }), false);
    assert.equal(mayResetOwnPassword({ isActive: true, status: 'ACTIVE', isLocked: false, failedLoginAttempts: 3 }), true);
  });

  it('without a mail service nothing is sent, and the page says to ask the administrator', async () => {
    process.env.MAIL_TRANSPORT = 'off';
    const answer = await post('/forgot-password', { email });
    assert.equal(answer.body.mailReady, false);
    assert.match(String(answer.body.message), /administrator/);
    await sendResetCodeTo(email);
    assert.equal(await getPrisma()!.passwordResetTicket.count({ where: { userId } }), 0);
    // The administrator's code is shown to them, in production too: there is no other way to the person.
    process.env.NODE_ENV = 'production';
    const issued = await issueAdminPasswordReset(userId, { id: 'admin', roles: ['SYSTEM_ADMINISTRATOR'], userType: 'internal', permissionCodes: ['ADMIN:USER:RESET_PASSWORD'] });
    process.env.NODE_ENV = env.NODE_ENV;
    assert.equal(issued.emailed, false);
    // Whoever reads a code can sign in as that person: a role with this one right does not get it.
    process.env.NODE_ENV = 'production';
    const helper = await issueAdminPasswordReset(userId, { id: 'helper', roles: ['HELP_DESK'], userType: 'internal', permissionCodes: ['ADMIN:USER:RESET_PASSWORD'] });
    process.env.NODE_ENV = env.NODE_ENV;
    assert.equal(helper.resetToken, undefined);
    assert.equal((await post('/reset-password', { token: issued.resetToken, newPassword: second })).status, 200);
  });

  it('the administrator\'s reset goes to the person by mail, and nobody reads the code in the list of outgoing mail', async () => {
    const answer = await issueAdminPasswordReset(userId, { id: 'admin', roles: ['SYSTEM_ADMINISTRATOR'], userType: 'internal', permissionCodes: ['ADMIN:USER:RESET_PASSWORD'] });
    assert.equal(answer.emailed, true);
    assert.equal(answer.resetToken, undefined);
    const code = codeIn((await mails())[0].bodyText);
    const listed = (await listEmailOutbox({ entityId: userId })).find((m) => m.eventCode === 'PASSWORD_RESET')!;
    assert.equal(JSON.stringify(listed).includes(code), false);
    assert.equal((await post('/reset-password', { token: code, newPassword: second })).status, 200);
  });

  it('a code that was sent before the administrator locked or closed the account opens nothing', async () => {
    const admin = { id: 'admin', roles: ['SYSTEM_ADMINISTRATOR'], userType: 'internal' as const, permissionCodes: ['ADMIN:USER:RESET_PASSWORD', 'ADMIN:USER:LOCK', 'ADMIN:USER:DEACTIVATE'] };
    for (const close of [() => setUserLocked(userId, true, admin), () => setUserActive(userId, false, admin)]) {
      await issueAdminPasswordReset(userId, admin);
      const code = codeIn((await mails())[0].bodyText);
      await close();
      assert.equal((await post('/reset-password', { token: code, newPassword: second })).status, 400);
      await assert.rejects(loginWithPassword(email, second));
      await setUserLocked(userId, false, admin);
    }
  });

  it('a lock in the same moment as a new password ends locked', async () => {
    const admin = { id: 'admin', roles: ['SYSTEM_ADMINISTRATOR'], userType: 'internal' as const, permissionCodes: ['ADMIN:USER:RESET_PASSWORD', 'ADMIN:USER:LOCK'] };
    for (const wait of [0, 40, 80, 120]) {
      await issueAdminPasswordReset(userId, admin);
      const code = codeIn((await mails())[0].bodyText);
      await Promise.all([post('/reset-password', { token: code, newPassword: second }), new Promise((r) => setTimeout(r, wait)).then(() => setUserLocked(userId, true, admin))]);
      assert.equal((await getPrisma()!.userAccount.findUniqueOrThrow({ where: { id: userId } })).isLocked, true, `${wait} ms`);
      await setUserLocked(userId, false, admin);
    }
  });

  it('the same code sent several times at once works for one of them, and several requests at once send one mail', async () => {
    await Promise.all([sendResetCodeTo(email), sendResetCodeTo(email), sendResetCodeTo(email)]);
    const sent = await mails();
    assert.equal(sent.length, 1);
    const code = codeIn(sent[0].bodyText);
    const answers = await Promise.all([1, 2, 3].map(() => post('/reset-password', { token: code, newPassword: second })));
    assert.deepEqual(answers.map((a) => a.status).sort(), [200, 400, 400]);
  });

  it('an address with _ or % means itself', async () => {
    const other = email.replace('-', 'x');
    const like = email.replace('-', '_');
    await getPrisma()!.userAccount.create({ data: { username: other, email: other, fullName: 'Other', passwordHash: await hashPassword(first), userType: 'internal' } });
    await sendResetCodeTo(like);
    await sendResetCodeTo(`%${email.slice(1)}`);
    assert.equal(await getPrisma()!.emailOutbox.count({ where: { eventCode: 'PASSWORD_RESET', toAddress: { in: [email, other] } } }), 0);
    await assert.rejects(loginWithPassword(like, first));
  });

  it('the code leaves the outgoing mail once it is sent, and trying the mail again does not show it', async () => {
    await sendResetCodeTo(email);
    const [mail] = await mails();
    assert.equal(shownMail(mail).bodyText.includes(codeIn(mail.bodyText)), false);
    await prismaDeliveryStore.markSent(mail.id, { attempts: 1, sentAt: new Date(), transport: 'smtp' });
    assert.equal(JSON.stringify((await mails())[0]).includes(codeIn(mail.bodyText)), false);
  });

  it('a mail service without its own settings is not one', () => {
    delete process.env.MAIL_BRIDGE_TOKEN;
    assert.equal(isResetMailReady(), false);
  });

  it('codes cannot be guessed one after the other', async () => {
    process.env.LOGIN_RATE_LIMIT = 'true';
    process.env.LOGIN_RATE_MAX = '1';
    resetLoginRateLimitForTests();
    // A code names nobody, so the address is counted: ten times the limit of a person.
    const answers = [];
    for (let i = 0; i < 12; i += 1) answers.push((await post('/reset-password', { token: newResetCode(), newPassword: second })).status);
    assert.deepEqual(answers, [...Array(10).fill(400), 429, 429]);
    resetLoginRateLimitForTests();
    delete process.env.LOGIN_RATE_MAX;
    assert.equal(new Set(Array.from({ length: 200 }, newResetCode)).size, 200);
    assert.notEqual(resetCodeHash('AAAA-BBBB-CCCC-DDDD'), resetCodeHash('AAAA-BBBB-CCCC-DDDE'));
  });
});
