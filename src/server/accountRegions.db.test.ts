/**
 * The owner, 27 December 2026: Sales and the Technical Office are split into Local, Export Africa and Export Europe, and every department
 * has a manager and a section head (the team's Supervisor). Who opens which quotation, and who gets its mail.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAccessGate } from './accessGate';
import { disconnectPrisma, getPrisma } from './db';
import { seedQuotationFlowAccounts, type FlowAccountDef, type FlowTeamDef } from './quotationFlowAccounts';
import { recipientsFor } from './quotationFlowNotifications';
import { peopleOfOtherRegions } from './regionalMail';
import { maySalesUseInquiry } from './salesRecordScope';
import type { RequestActor } from './auth';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

describe('regions: who opens a quotation and who is mailed about it', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `reg${Date.now().toString(36)}`;
  const teams: FlowTeamDef[] = [
    { code: `${stamp}-TL`, name: `${stamp} TO local`, department: 'TECHNICAL_OFFICE', marketRegion: 'LOCAL' },
    { code: `${stamp}-TE`, name: `${stamp} TO europe`, department: 'TECHNICAL_OFFICE', marketRegion: 'EXPORT_EUROPE' },
    { code: `${stamp}-TA`, name: `${stamp} TO everywhere`, department: 'TECHNICAL_OFFICE', marketRegion: null },
    { code: `${stamp}-SL`, name: `${stamp} Sales local`, department: 'SALES', marketRegion: 'LOCAL' },
    { code: `${stamp}-SE`, name: `${stamp} Sales europe`, department: 'SALES', marketRegion: 'EXPORT_EUROPE' },
  ];
  const account = (name: string, role: string, team: string, position: 'MANAGER' | 'SUPERVISOR' | 'ENGINEER'): FlowAccountDef => ({
    email: `${stamp}.${name}@test.local`, username: `${stamp}.${name}`, fullName: `${stamp} ${name}`, role, department: 'Test', teams: [{ code: `${stamp}-${team}`, position }],
  });
  const accounts = [
    account('toManagerLocal', 'TECHNICAL_OFFICE_MANAGER', 'TL', 'MANAGER'),
    account('toEngineerEurope', 'TECHNICAL_OFFICE_ENGINEER', 'TE', 'ENGINEER'),
    account('toManagerAll', 'TECHNICAL_OFFICE_MANAGER', 'TA', 'MANAGER'),
    account('toHeadEurope', 'TECHNICAL_OFFICE_ENGINEER', 'TE', 'SUPERVISOR'),
    account('salesRepLocal', 'SALES_REPRESENTATIVE', 'SL', 'ENGINEER'),
    account('salesHeadEurope', 'SALES_REPRESENTATIVE', 'SE', 'SUPERVISOR'),
    account('salesManagerLocal', 'SALES_MANAGER', 'SL', 'MANAGER'),
  ];
  const ids: Record<string, string> = {};
  const inquiry: Record<'local' | 'europe' | 'none', string> = { local: '', europe: '', none: '' };
  const actor = (name: string): RequestActor => {
    const a = accounts.find((x) => x.username === `${stamp}.${name}`)!;
    return { id: ids[name], name: a.fullName, email: a.email, userType: 'internal', role: a.role, roles: [a.role] } as RequestActor;
  };
  let server: Server;
  let base = '';

  before(async () => {
    const prisma = getPrisma()!;
    await seedQuotationFlowAccounts('a-long-test-password-1', { teams, accounts });
    for (const a of accounts) ids[a.username.slice(stamp.length + 1)] = (await prisma.userAccount.findUniqueOrThrow({ where: { email: a.email } })).id;
    const make = async (key: keyof typeof inquiry, marketRegion: 'LOCAL' | 'EXPORT_EUROPE' | null, extra: object = {}) => {
      const row = await prisma.commercialInquiry.create({
        data: { inquiryNumber: `${stamp}-${key}`, customerId: stamp, customerName: stamp, status: 'DRAFT', currency: 'USD', marketRegion, commercialMetadata: {}, ...extra } as never,
      });
      inquiry[key] = row.id;
    };
    await make('local', 'LOCAL');
    await make('europe', 'EXPORT_EUROPE');
    await make('none', null);
    const app = express();
    app.use(createAccessGate({ resolveActor: async (authorization) => actor(String(authorization).replace('Bearer ', '')) }));
    app.get('/quotation-flow/quotations/:id', (_req, res) => void res.json({ ok: true }));
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    server?.close();
    const prisma = getPrisma()!;
    await prisma.commercialInquiry.deleteMany({ where: { customerId: stamp } });
    await prisma.userAccount.deleteMany({ where: { email: { in: accounts.map((a) => a.email) } } });
    await prisma.orgTeam.deleteMany({ where: { code: { in: teams.map((t) => t.code) } } });
    await disconnectPrisma();
  });

  const opens = (who: string, key: keyof typeof inquiry, mode: 'read' | 'write' = 'read') => maySalesUseInquiry(actor(who), inquiry[key], mode);
  const status = async (who: string, key: keyof typeof inquiry) =>
    (await fetch(`${base}/quotation-flow/quotations/${inquiry[key]}`, { headers: { Authorization: `Bearer ${who}` } })).status;

  it('a regional Technical Office person opens the own region and a quotation without one, not another region, also by its link', async () => {
    assert.equal(await status('toManagerLocal', 'local'), 200);
    assert.equal(await status('toManagerLocal', 'none'), 200);
    assert.equal(await status('toManagerLocal', 'europe'), 403);
    assert.equal(await status('toEngineerEurope', 'europe'), 200);
    assert.equal(await status('toEngineerEurope', 'local'), 403);
  });

  it('a quotation given to an engineer of another region stays open to them, during their round and after it', async () => {
    const prisma = getPrisma()!;
    const flow = await prisma.quotationFlow.create({ data: { inquiryId: inquiry.local, stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holderUserId: ids.toEngineerEurope, lastHolderUserId: ids.toEngineerEurope } });
    assert.equal(await status('toEngineerEurope', 'local'), 200);
    await prisma.quotationFlow.update({ where: { id: flow.id }, data: { holderUserId: null, stage: 'SALES', toStatus: 'RELEASED' } });
    assert.equal(await status('toEngineerEurope', 'local'), 200);
    await prisma.quotationFlow.delete({ where: { id: flow.id } });
    assert.equal(await status('toEngineerEurope', 'local'), 403);
  });

  it('a Technical Office manager whose team has no region keeps every quotation', async () => {
    for (const key of ['local', 'europe', 'none'] as const) assert.equal(await status('toManagerAll', key), 200, key);
  });

  it('a quotation nobody owns is taken care of by its own region; without a region by everyone', async () => {
    assert.equal(await opens('salesRepLocal', 'local', 'write'), true);
    assert.equal(await opens('salesRepLocal', 'europe'), false);
    assert.equal(await opens('salesRepLocal', 'europe', 'write'), false);
    assert.equal(await opens('salesRepLocal', 'none', 'write'), true);
    assert.equal(await opens('salesHeadEurope', 'europe', 'write'), true);
    assert.equal(await opens('salesHeadEurope', 'local'), false);
  });

  it('a step for a manager is mailed to the section head too, and only inside the region', async () => {
    const mailed = async (role: string, region: 'LOCAL' | 'EXPORT_EUROPE') => {
      const people = (await recipientsFor([], [role], '')).map((p) => p.id).filter((id) => Object.values(ids).includes(id));
      const out = await peopleOfOtherRegions(people, region);
      return Object.keys(ids).filter((name) => people.includes(ids[name]) && !out.has(ids[name])).sort();
    };
    assert.deepEqual(await mailed('TECHNICAL_OFFICE_MANAGER', 'LOCAL'), ['toManagerAll', 'toManagerLocal']);
    assert.deepEqual(await mailed('TECHNICAL_OFFICE_MANAGER', 'EXPORT_EUROPE'), ['toHeadEurope', 'toManagerAll']);
    assert.deepEqual(await mailed('SALES_MANAGER', 'EXPORT_EUROPE'), ['salesHeadEurope']);
    assert.deepEqual(await mailed('SALES_MANAGER', 'LOCAL'), ['salesManagerLocal']);
  });
});
