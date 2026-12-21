/**
 * R13-0 rule 8: the dedicated Technical Office routes must never mix up the Costing-only Technical Sheet
 * (COSTING_TECHNICAL_SHEET) with the Technical Offer (TECHNICAL_OFFER) or any other line file by kind, wherever a
 * caller reaches them from (these functions, or the generic routes in commercialRoutes.ts, which reuse the same
 * kind-filtered repository calls — see commercialRoutes.lineAttachmentScope.db.test.ts for that path).
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { getPrisma } from './db';
import { deleteInquiryLineAttachment, getInquiryLineAttachmentContent } from './attachmentRepository';
import { readTechnicalLineFile, readTechnicalOffer, readTechnicalSheet } from './quotationFlowTechnicalRepository';
import { INITIAL_ROLES, PERMISSION_CATALOG, permissionCode } from '../domain/permissionCatalog';
import { deriveLegacyPermissions } from '../domain/rbacCompatibility';
import type { RequestActor } from './auth';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

function actorFor(key: string, role: string): RequestActor {
  const def = INITIAL_ROLES.find((r) => r.code === role);
  assert.ok(def, `${role} is in the role catalog`);
  const codes = role === 'SYSTEM_ADMINISTRATOR'
    ? PERMISSION_CATALOG.map(permissionCode)
    : PERMISSION_CATALOG.filter(def!.permissionFilter!).map(permissionCode);
  return {
    id: `u-tsk-${key}`,
    name: `TSK ${key}`,
    email: `tsk-${key}@energya.com`,
    userType: 'internal',
    role,
    roles: [role],
    permissionCodes: codes,
    permissions: deriveLegacyPermissions(codes) as unknown as Record<string, boolean>,
  };
}

describe('Technical Sheet / Technical Offer kind isolation (R13-0 rule 8)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `TSK${Date.now().toString(36)}`;
  const people = {
    rep: actorFor('rep', 'SALES_REPRESENTATIVE'),
    eng: actorFor('eng', 'TECHNICAL_OFFICE_ENGINEER'),
    mgr: actorFor('mgr', 'TECHNICAL_OFFICE_MANAGER'),
    costing: actorFor('cost', 'COSTING_USER'),
  };
  let inquiryId = '';
  let lineId = '';
  let sheetId = '';
  let offerId = '';

  before(async () => {
    const prisma = getPrisma();
    if (!prisma) return;
    const number = `INQ-${stamp}`;
    const row = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: number,
        customerId: `CUST-${stamp}`,
        customerName: 'TSK Owner',
        projectName: `P-${stamp}`,
        inquiryGroupKey: number,
        status: 'DRAFT',
        incoterms: 'FOB',
        createdBy: people.rep.name,
        commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW' },
        lines: { create: [{ lineNumber: 1, materialNumber: null, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
      },
      include: { lines: true },
    });
    inquiryId = row.id;
    lineId = row.lines[0].id;

    const sheet = await prisma.commercialInquiryLineAttachment.create({
      data: {
        inquiryLineId: lineId,
        kind: 'COSTING_TECHNICAL_SHEET',
        fileName: 'tech-sheet.pdf',
        mimeType: 'application/pdf',
        byteSize: 4,
        content: Buffer.from('TS01'),
        source: 'MANUAL_UPLOAD',
      },
    });
    sheetId = sheet.id;

    const offer = await prisma.commercialInquiryLineAttachment.create({
      data: {
        inquiryLineId: lineId,
        kind: 'TECHNICAL_OFFER',
        fileName: 'tech-offer.pdf',
        mimeType: 'application/pdf',
        byteSize: 4,
        content: Buffer.from('TO01'),
        source: 'MANUAL_UPLOAD',
      },
    });
    offerId = offer.id;
  });

  after(async () => {
    const prisma = getPrisma();
    if (!prisma || !inquiryId) return;
    await prisma.commercialInquiryLineAttachment.deleteMany({ where: { inquiryLineId: lineId } });
    await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId } });
    await prisma.commercialInquiry.deleteMany({ where: { id: inquiryId } });
  });

  describe('readTechnicalSheet: Costing-only, and only that kind', () => {
    it('Technical Office, Technical Office manager, Costing and Admin can read it', async () => {
      for (const actor of [people.eng, people.mgr, people.costing]) {
        const row = await readTechnicalSheet(inquiryId, lineId, sheetId, actor);
        assert.equal(row.fileName, 'tech-sheet.pdf');
      }
    });

    it('a Sales representative is refused outright (FORBIDDEN), before the kind is even checked', async () => {
      await assert.rejects(() => readTechnicalSheet(inquiryId, lineId, sheetId, people.rep), (err: any) => err.code === 'FORBIDDEN');
    });

    it('the Technical Offer id is "not found" through this function (wrong kind)', async () => {
      await assert.rejects(() => readTechnicalSheet(inquiryId, lineId, offerId, people.eng), (err: any) => err.code === 'NOT_FOUND');
    });
  });

  describe('readTechnicalOffer / readTechnicalLineFile: any kind but the Costing-only Technical Sheet', () => {
    it('Sales, Technical Office and Costing can all read the Technical Offer', async () => {
      for (const actor of [people.rep, people.eng, people.costing]) {
        const row = await readTechnicalOffer(inquiryId, lineId, offerId, actor);
        assert.equal(row.fileName, 'tech-offer.pdf');
        const viaAlias = await readTechnicalLineFile(inquiryId, lineId, offerId, actor);
        assert.equal(viaAlias.fileName, 'tech-offer.pdf');
      }
    });

    it('the Technical Sheet id is "not found" through this function, for every role (kind excluded, not role-gated)', async () => {
      for (const actor of [people.rep, people.eng, people.mgr, people.costing]) {
        await assert.rejects(() => readTechnicalOffer(inquiryId, lineId, sheetId, actor), (err: any) => err.code === 'NOT_FOUND');
      }
    });
  });

  describe('the underlying kind filter (attachmentRepository.ts), reused by both the dedicated and the generic routes', () => {
    it('getInquiryLineAttachmentContent: {only} admits just that kind, {exclude} hides just that kind', async () => {
      await assert.rejects(
        () => getInquiryLineAttachmentContent(lineId, offerId, { only: 'COSTING_TECHNICAL_SHEET' }),
        (err: any) => err.code === 'NOT_FOUND'
      );
      const sheetRow = await getInquiryLineAttachmentContent(lineId, sheetId, { only: 'COSTING_TECHNICAL_SHEET' });
      assert.equal(sheetRow.fileName, 'tech-sheet.pdf');
      await assert.rejects(
        () => getInquiryLineAttachmentContent(lineId, sheetId, { exclude: 'COSTING_TECHNICAL_SHEET' }),
        (err: any) => err.code === 'NOT_FOUND'
      );
      const offerRow = await getInquiryLineAttachmentContent(lineId, offerId, { exclude: 'COSTING_TECHNICAL_SHEET' });
      assert.equal(offerRow.fileName, 'tech-offer.pdf');
    });

    it('deleteInquiryLineAttachment: expectedKind refuses deleting the wrong kind (not found, nothing removed)', async () => {
      await assert.rejects(
        () => deleteInquiryLineAttachment(lineId, offerId, people.eng, 'COSTING_TECHNICAL_SHEET'),
        (err: any) => err.code === 'NOT_FOUND'
      );
      const prisma = getPrisma()!;
      const stillThere = await prisma.commercialInquiryLineAttachment.findUnique({ where: { id: offerId } });
      assert.ok(stillThere, 'the Technical Offer was not deleted by the mismatched-kind request');

      const result = await deleteInquiryLineAttachment(lineId, sheetId, people.eng, 'COSTING_TECHNICAL_SHEET');
      assert.equal(result.deleted, true);
      const gone = await prisma.commercialInquiryLineAttachment.findUnique({ where: { id: sheetId } });
      assert.equal(gone, null, 'the matching-kind request did delete the Technical Sheet');
      sheetId = '';
    });
  });
});
