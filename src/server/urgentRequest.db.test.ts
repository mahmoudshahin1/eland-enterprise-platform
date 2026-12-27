import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import PDFDocument from 'pdfkit';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { QuotationFlowError, runQuotationFlowAction } from './quotationFlowService';
import { decideUrgent, getUrgentState, listUrgentRequests, requestUrgent } from './urgentRequestService';
import { approvalWaitingInquiryIds } from './salesApprovalQueue';
import { getSalesDashboard } from './salesDashboardService';
import { issueMissingUploadedTds } from './urgentRelease';
import { linesMissingEngineerTechnicalOffer } from './quotationFlowService';
import { uploadTechnicalOffer } from './quotationFlowTechnicalRepository';
import { findCombinedTechnicalOffer, previewCombinedTechnicalOffer, uploadCombinedTechnicalOffer } from './technicalOfferCombinedService';
import type { RequestActor } from './auth';
import { cleanupCostableMasters, deleteSalesTeams, deleteTestInquiries, joinSalesTeam, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from './costingDoneTestFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

const b64 = (buf: Buffer) => buf.toString('base64');

/** A real PDF with this many pages (uncompressed, so the page count can be read). */
function pdfWithPages(pages: number): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ compress: false, autoFirstPage: false });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    for (let i = 0; i < pages; i += 1) {
      doc.addPage();
      doc.text(`Datasheet page ${i + 1}`);
    }
    doc.end();
  });
}

/**
 * R13-5: Urgent requests (D7), the release without the technical offer (TDS), Issue, the combined Technical Offer PDF.
 * Local test database only. The region used for "no Sales Manager" has its seeded Sales teams switched off for the run and
 * back on at the end (nothing is deleted from them).
 */
describe('R13-5 Urgent request and technical offer rules', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `UR${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;
  const NO_MANAGER_REGION = 'EXPORT_AFRICA' as const;
  let switchedOffTeams: string[] = [];

  async function refusal(promise: Promise<unknown>): Promise<Error & { code?: string }> {
    const err = await promise.then(
      () => null,
      (e: unknown) => e
    );
    assert.ok(err instanceof Error, 'expected a refusal');
    return err as Error & { code?: string };
  }

  /** A Sales quotation with the Technical Office (engineer holds it), not yet released; lines with these materials. */
  async function atTechnicalOffice(name: string, materials: Array<'ok' | 'none'>, region: 'LOCAL' | typeof NO_MANAGER_REGION = 'LOCAL') {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      name,
      materials.map((k) => ({ materialNumber: k === 'ok' ? m.material : null, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] })),
      { sales: people.sales, engineer: people.engineer },
      { engineerSavesDrums: true, stopBeforeRelease: true }
    );
    if (region !== 'LOCAL') await getPrisma()!.commercialInquiry.update({ where: { id: inquiryId }, data: { marketRegion: region } });
    return { inquiryId, lineIds };
  }

  async function approveUrgent(inquiryId: string, by: RequestActor = people.mgrLocal) {
    const state = await requestUrgent(inquiryId, 'The customer closes the tender on Thursday', people.sales);
    assert.equal(state.request?.status, 'PENDING');
    const decided = await decideUrgent(inquiryId, state.request!.id, { approve: true }, by);
    assert.equal(decided.request?.status, 'APPROVED');
    return decided;
  }

  before(async () => {
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.sales2 = await testPerson(stamp, 'sales2', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.mgrLocal = await testPerson(stamp, 'mgrlocal', 'SALES_MANAGER');
    people.mgrEurope = await testPerson(stamp, 'mgreu', 'SALES_MANAGER');
    const admin = await testPerson(stamp, 'admin', 'SYSTEM_ADMINISTRATOR');
    people.admin = { ...admin, permissionCodes: ['ADMIN:USER:DEACTIVATE', 'ADMIN:USER:LOCK', 'ADMIN:ROLE:MANAGE', 'ADMIN:USER:UPDATE'] };
    await joinSalesTeam(stamp, people.mgrLocal, 'LOCAL');
    await joinSalesTeam(stamp, people.mgrEurope, 'EXPORT_EUROPE');
    // The region used for "no Sales Manager": its seeded Sales teams are switched off for this run.
    const seeded = await prisma.orgTeam.findMany({ where: { marketRegion: NO_MANAGER_REGION, isActive: true, department: { code: 'SALES' } }, select: { id: true } });
    switchedOffTeams = seeded.map((t) => t.id);
    if (switchedOffTeams.length) await prisma.orgTeam.updateMany({ where: { id: { in: switchedOffTeams } }, data: { isActive: false } });
    masters = await seedCostableMasters(stamp);
  });

  after(async () => {
    const prisma = getPrisma()!;
    const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { contains: stamp } }, select: { id: true } });
    const ids = inquiries.map((i) => i.id);
    await prisma.inquiryUrgentRequest.deleteMany({ where: { inquiryId: { in: ids } } });
    await prisma.commercialInquiryAttachment.deleteMany({ where: { inquiryId: { in: ids } } });
    await prisma.commercialInquiryLineAttachment.deleteMany({ where: { inquiryLine: { inquiryId: { in: ids } } } });
    await deleteTestInquiries(`INQ-${stamp}`);
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
    await deleteSalesTeams(stamp);
    if (switchedOffTeams.length) await prisma.orgTeam.updateMany({ where: { id: { in: switchedOffTeams } }, data: { isActive: true } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  describe('asking and deciding', () => {
    it('positive: the Sales owner asks with a reason; the Sales Manager of the region sees it and approves; it is audited and the owner and Technical Office hear', async () => {
      const { inquiryId } = await atTechnicalOffice('ASK', ['ok']);
      const state = await requestUrgent(inquiryId, 'Customer needs it by Thursday', people.sales);
      assert.equal(state.request?.status, 'PENDING');
      assert.equal(state.request?.reason, 'Customer needs it by Thursday');
      assert.equal(state.request?.note, null);
      const waiting = await listUrgentRequests(people.mgrLocal);
      assert.ok(waiting.requests.some((r) => r.inquiryId === inquiryId), 'the Local manager sees the request');
      assert.ok(!(await listUrgentRequests(people.mgrEurope)).requests.some((r) => r.inquiryId === inquiryId), 'the Europe manager does not');
      const decided = await decideUrgent(inquiryId, state.request!.id, { approve: true }, people.mgrLocal);
      assert.equal(decided.request?.status, 'APPROVED');
      assert.equal(decided.request?.decisionBasis, 'REGION_MANAGER');
      assert.equal((await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } })).priority, 'URGENT', 'an approved request is Urgent in lists and mails');
      const prisma = getPrisma()!;
      const audit = await prisma.auditEvent.findMany({ where: { entityId: inquiryId, action: { in: ['URGENT_REQUESTED', 'URGENT_APPROVED'] } } });
      assert.deepEqual(audit.map((a) => a.action).sort(), ['URGENT_APPROVED', 'URGENT_REQUESTED']);
      const notes = await prisma.userNotification.findMany({ where: { entityId: inquiryId, eventCode: { startsWith: 'QUOTATION_URGENT_' } } });
      assert.ok(notes.some((n) => n.userAccountId === people.sales.id && n.eventCode === 'QUOTATION_URGENT_APPROVED'), 'the owner hears');
      assert.ok(notes.some((n) => n.userAccountId === people.mgrLocal.id && n.eventCode === 'QUOTATION_URGENT_REQUESTED'), 'the manager was told of the request');
    });

    it('negative: no reason, another rep, a second request and a Technical Office user are refused', async () => {
      const { inquiryId } = await atTechnicalOffice('ASKNO', ['ok']);
      assert.match((await refusal(requestUrgent(inquiryId, '   ', people.sales))).message, /why/i);
      assert.match((await refusal(requestUrgent(inquiryId, 'because', people.sales2))).message, /Sales owner|belongs|owner/i);
      assert.ok(await refusal(requestUrgent(inquiryId, 'because', people.engineer)));
      await requestUrgent(inquiryId, 'because', people.sales);
      assert.match((await refusal(requestUrgent(inquiryId, 'again', people.sales))).message, /already/i);
    });

    it('negative: an Eland VIP request (no Sales quotation) cannot ask for Urgent', async () => {
      const prisma = getPrisma()!;
      const inquiry = await prisma.commercialInquiry.create({
        data: { inquiryNumber: `INQ-${stamp}-VIP`, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, inquiryGroupKey: `INQ-${stamp}-VIP`, currency: 'USD', createdBy: 'x', salesAssigneeUserId: people.sales.id, commercialMetadata: {} },
      });
      const err = await refusal(requestUrgent(inquiry.id, 'rush', people.sales));
      assert.match(err.message, /VIP/);
      assert.equal(await getPrisma()!.inquiryUrgentRequest.count({ where: { inquiryId: inquiry.id } }), 0);
    });

    it('negative: the requester, another region manager, a rep, an engineer and Admin (the region has a manager) cannot decide', async () => {
      const { inquiryId } = await atTechnicalOffice('NODECIDE', ['ok']);
      const request = (await requestUrgent(inquiryId, 'rush', people.sales)).request!;
      for (const who of ['sales', 'sales2', 'engineer', 'mgrEurope', 'admin'] as const) {
        assert.ok(await refusal(decideUrgent(inquiryId, request.id, { approve: true }, people[who])), `${who} must be refused`);
      }
      assert.equal((await getUrgentState(inquiryId, people.sales)).request?.status, 'PENDING');
      assert.equal((await getUrgentState(inquiryId, people.mgrLocal)).canDecide, true);
      assert.equal((await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } })).priority, 'NORMAL', 'a pending request stays Normal');
      assert.equal((await getUrgentState(inquiryId, people.admin)).canDecide, false);
    });

    it('negative: the Head of Sales flag does not let anyone decide Urgent unless they are the Sales Manager of the quotation\u2019s region', async () => {
      const prisma = getPrisma()!;
      // A manager of another region and a plain rep, each carrying the Head of Sales flag (the flag is Admin-only to set).
      const flaggedRep = await testPerson(stamp, 'hosrep', 'SALES_REPRESENTATIVE');
      await prisma.userAccount.updateMany({ where: { id: { in: [flaggedRep.id!, people.mgrEurope.id!] } }, data: { isHeadOfSales: true } });
      try {
        const { inquiryId } = await atTechnicalOffice('HOSFLAG', ['ok']);
        const request = (await requestUrgent(inquiryId, 'rush', people.sales)).request!;
        for (const who of [flaggedRep, people.mgrEurope]) {
          assert.ok(await refusal(decideUrgent(inquiryId, request.id, { approve: true }, who)), 'a Head of Sales flag alone must not decide');
          // Either the state is out of their reach altogether, or it says they cannot decide.
          const state = await getUrgentState(inquiryId, who).catch(() => null);
          assert.ok(state === null || state.canDecide === false);
        }
        assert.equal((await getUrgentState(inquiryId, people.sales)).request?.status, 'PENDING');
        // The region's own Sales Manager still decides.
        assert.equal((await getUrgentState(inquiryId, people.mgrLocal)).canDecide, true);
        assert.equal((await decideUrgent(inquiryId, request.id, { approve: true }, people.mgrLocal)).request?.status, 'APPROVED');
      } finally {
        await prisma.userAccount.updateMany({ where: { id: { in: [flaggedRep.id!, people.mgrEurope.id!] } }, data: { isHeadOfSales: false } });
      }
    });

    it('negative: a rejection needs a reason; a decided request cannot be decided again', async () => {
      const { inquiryId } = await atTechnicalOffice('REJ', ['ok']);
      const request = (await requestUrgent(inquiryId, 'rush', people.sales)).request!;
      assert.match((await refusal(decideUrgent(inquiryId, request.id, { approve: false, reason: ' ' }, people.mgrLocal))).message, /why/i);
      const rejected = await decideUrgent(inquiryId, request.id, { approve: false, reason: 'Plant is full this week' }, people.mgrLocal);
      assert.equal(rejected.request?.status, 'REJECTED');
      assert.equal((await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } })).priority, 'NORMAL', 'a rejected request stays Normal');
      assert.equal(rejected.request?.rejectionReason, 'Plant is full this week');
      assert.match((await refusal(decideUrgent(inquiryId, request.id, { approve: true }, people.mgrLocal))).message, /already/i);
    });

    it('Admin: waits where the region has a manager; approves, recorded as such, where it has none; a quotation with no region stays waiting', async () => {
      const { inquiryId } = await atTechnicalOffice('ADM', ['ok'], NO_MANAGER_REGION);
      const request = (await requestUrgent(inquiryId, 'rush', people.sales)).request!;
      assert.equal(request.note, 'No Sales Manager for this region');
      assert.equal((await getUrgentState(inquiryId, people.sales)).request?.note, 'No Sales Manager for this region', 'the requester reads the note');
      assert.ok((await listUrgentRequests(people.admin)).requests.some((r) => r.inquiryId === inquiryId), 'Admin sees it');
      assert.ok(!(await listUrgentRequests(people.mgrLocal)).requests.some((r) => r.inquiryId === inquiryId));
      const decided = await decideUrgent(inquiryId, request.id, { approve: true }, people.admin);
      assert.equal(decided.request?.decisionBasis, 'ADMIN_REGION_WITHOUT_MANAGER');
      const audit = await getPrisma()!.auditEvent.findFirst({ where: { entityId: inquiryId, action: 'URGENT_APPROVED' } });
      assert.match(audit?.message ?? '', /administrator/i);

      const noRegion = await atTechnicalOffice('NOREG', ['ok']);
      await getPrisma()!.commercialInquiry.update({ where: { id: noRegion.inquiryId }, data: { marketRegion: null } });
      const waiting = (await requestUrgent(noRegion.inquiryId, 'rush', people.sales)).request!;
      assert.match(waiting.note ?? '', /no region/i);
      assert.ok(await refusal(decideUrgent(noRegion.inquiryId, waiting.id, { approve: true }, people.admin)));
      assert.ok((await listUrgentRequests(people.admin)).requests.some((r) => r.inquiryId === noRegion.inquiryId), 'it stays in Admin\u2019s list');
    });

    it('the Waiting for my approval queue, list and dashboard count include a pending Urgent request, only for who decides it', async () => {
      const { inquiryId } = await atTechnicalOffice('QUEUE', ['ok']);
      const request = (await requestUrgent(inquiryId, 'rush', people.sales)).request!;
      const ids = await approvalWaitingInquiryIds(people.mgrLocal);
      assert.ok(ids.includes(inquiryId));
      assert.ok(!(await approvalWaitingInquiryIds(people.mgrEurope)).includes(inquiryId));
      assert.ok(!(await approvalWaitingInquiryIds(people.sales)).includes(inquiryId));
      const dashboard = await getSalesDashboard(people.mgrLocal);
      assert.equal(dashboard.totals.waitingForMyApproval, (await approvalWaitingInquiryIds(people.mgrLocal)).length, 'chip count and list are one number');
      await decideUrgent(inquiryId, request.id, { approve: true }, people.mgrLocal);
      assert.ok(!(await approvalWaitingInquiryIds(people.mgrLocal)).includes(inquiryId), 'it leaves the queue once decided');
    });
  });

  describe('release and Issue', () => {
    it('a release without the TDS goes ahead whatever the Urgent request says, and is audited with its lines', async () => {
      const none = await atTechnicalOffice('REL0', ['ok', 'ok']);
      const pending = await atTechnicalOffice('RELP', ['ok']);
      await requestUrgent(pending.inquiryId, 'rush', people.sales);
      const approved = await atTechnicalOffice('RELOK', ['ok', 'ok']);
      await approveUrgent(approved.inquiryId);
      for (const [q, lines] of [[none, /line 1, 2\./], [pending, /line 1\./], [approved, /line 1, 2\./]] as const) {
        await runQuotationFlowAction(q.inquiryId, { action: 'release' }, people.engineer);
        const flow = await getPrisma()!.quotationFlow.findUniqueOrThrow({ where: { inquiryId: q.inquiryId } });
        assert.equal(flow.stage, 'COSTING');
        const audit = await getPrisma()!.auditEvent.findFirst({ where: { entityId: q.inquiryId, action: 'RELEASED_WITHOUT_TDS' } });
        assert.match(audit?.message ?? '', lines);
      }
    });

    it('Costing uploads the TDS of a cable, and a combined PDF, once an approved Urgent request deferred it; Sales and the Technical Office cannot', async () => {
      const { inquiryId, lineIds } = await atTechnicalOffice('COSTUP', ['ok', 'ok']);
      await approveUrgent(inquiryId);
      await runQuotationFlowAction(inquiryId, { action: 'release' }, people.engineer);
      const pdf = b64(await pdfWithPages(4));
      const body = (n: number) => ({ fileName: `tds-${n}.pdf`, mimeType: 'application/pdf', contentBase64: pdf });
      assert.ok(await refusal(uploadTechnicalOffer(inquiryId, lineIds[0], body(1), people.sales)), 'Sales cannot');
      assert.ok(await refusal(uploadTechnicalOffer(inquiryId, lineIds[0], body(1), people.engineer)), 'the Technical Office no longer owns it');
      assert.deepEqual(await linesMissingEngineerTechnicalOffer(inquiryId), [1, 2]);
      assert.deepEqual(await issueMissingUploadedTds(inquiryId), [1, 2], 'Issue refuses an approved-Urgent quotation until the TDS is uploaded');
      await uploadTechnicalOffer(inquiryId, lineIds[0], body(1), people.costing);
      assert.deepEqual(await linesMissingEngineerTechnicalOffer(inquiryId), [2]);
      // One combined PDF for the rest: stored once, linked to each cable with its pages.
      await uploadCombinedTechnicalOffer(inquiryId, { fileName: 'combined.pdf', mimeType: 'application/pdf', contentBase64: pdf }, people.costing);
      assert.deepEqual(await linesMissingEngineerTechnicalOffer(inquiryId), []);
      assert.deepEqual(await issueMissingUploadedTds(inquiryId), [], 'the uploaded TDS covers Issue (one coverage function)');
    });

    it('negative: Costing cannot upload a TDS when no Urgent request was approved', async () => {
      const { inquiryId, lineIds } = await quotationWithCosting(
        stamp,
        'NOURG',
        [{ materialNumber: masters!.material, drums: [{ drumCode: masters!.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
        { sales: people.sales, engineer: people.engineer }
      );
      const err = await refusal(uploadTechnicalOffer(inquiryId, lineIds[0], { fileName: 'x.pdf', mimeType: 'application/pdf', contentBase64: b64(Buffer.from('%PDF-1 test')) }, people.costing));
      assert.match(err.message, /approved Urgent/i);
      assert.deepEqual(await issueMissingUploadedTds(inquiryId), [], 'a normal quotation is not held by the Urgent Issue rule');
    });
  });

  describe('combined Technical Offer PDF', () => {
    it('positive: one PDF stored once, linked to each cable with two pages per cable in line order; a per-line upload replaces one cable only', async () => {
      const { inquiryId, lineIds } = await atTechnicalOffice('COMB', ['ok', 'ok', 'ok']);
      const pdf = await pdfWithPages(6);
      const plan = await previewCombinedTechnicalOffer(inquiryId, { fileName: 'all.pdf', contentBase64: b64(pdf) }, people.engineer);
      assert.equal(plan.pageCount, 6);
      assert.deepEqual(plan.ranges.map((r) => [r.from, r.to]), [[1, 2], [3, 4], [5, 6]]);
      await uploadCombinedTechnicalOffer(inquiryId, { fileName: 'all.pdf', mimeType: 'application/pdf', contentBase64: b64(pdf) }, people.engineer);
      const rows = await getPrisma()!.commercialInquiryLineAttachment.findMany({ where: { inquiryLineId: { in: lineIds }, kind: 'TECHNICAL_OFFER' }, orderBy: { inquiryLine: { lineNumber: 'asc' } } });
      assert.equal(rows.length, 3);
      assert.equal(new Set(rows.map((r) => r.storedFileId)).size, 1, 'one stored file');
      assert.ok(rows.every((r) => r.source === 'MANUAL_UPLOAD' && r.mimeType === 'application/pdf'));
      assert.deepEqual(rows.map((r) => [r.pageFrom, r.pageTo]), [[1, 2], [3, 4], [5, 6]]);
      assert.deepEqual(await linesMissingEngineerTechnicalOffer(inquiryId), []);
      const info = await findCombinedTechnicalOffer(inquiryId);
      assert.equal(info?.lines.length, 3);
      // A per-line upload replaces cable 2 only.
      await uploadTechnicalOffer(inquiryId, lineIds[1], { fileName: 'own.pdf', mimeType: 'application/pdf', contentBase64: b64(Buffer.from('%PDF-1 own')) }, people.engineer);
      const after = await getPrisma()!.commercialInquiryLineAttachment.findMany({ where: { inquiryLineId: { in: lineIds }, kind: 'TECHNICAL_OFFER' }, orderBy: { inquiryLine: { lineNumber: 'asc' } } });
      assert.equal(after.length, 3);
      assert.deepEqual(after.map((r) => r.fileName), ['all.pdf', 'own.pdf', 'all.pdf']);
    });

    it('the pages follow the numbers on them, not the line order; a cable no page names stops a save without its pages', async () => {
      const { inquiryId, lineIds } = await atTechnicalOffice('COMBTXT', ['ok', 'ok', 'ok']);
      const numbers = [1, 2, 3].map((n) => `COMBTXT-${Date.now()}${n}`);
      for (const [i, id] of lineIds.entries()) await getPrisma()!.commercialInquiryLine.update({ where: { id }, data: { materialNumber: numbers[i] } });
      const PDFDocument = (await import('pdfkit')).default;
      const sheets = (texts: string[]) => new Promise<string>((resolve) => {
        const doc = new PDFDocument({ autoFirstPage: false });
        const parts: Buffer[] = [];
        doc.on('data', (d: Buffer) => parts.push(d)).on('end', () => resolve(b64(Buffer.concat(parts))));
        for (const t of texts) doc.addPage().text(t);
        doc.end();
      });
      const all = await sheets([`Material No. ${numbers[2]}`, `Material No. ${numbers[0]}`, 'Page 2 of 2', `Material No. ${numbers[1]}`]);
      const plan = await previewCombinedTechnicalOffer(inquiryId, { fileName: 'all.pdf', contentBase64: all }, people.engineer);
      assert.equal(plan.basis, 'TEXT');
      assert.deepEqual(plan.ranges.map((r) => [r.materialNumber, r.from, r.to]), [[numbers[0], 2, 3], [numbers[1], 4, 4], [numbers[2], 1, 1]]);
      await uploadCombinedTechnicalOffer(inquiryId, { fileName: 'all.pdf', contentBase64: all }, people.engineer);
      const rows = await getPrisma()!.commercialInquiryLineAttachment.findMany({ where: { inquiryLineId: { in: lineIds }, kind: 'TECHNICAL_OFFER' }, orderBy: { inquiryLine: { lineNumber: 'asc' } } });
      assert.deepEqual(rows.map((r) => [r.pageFrom, r.pageTo]), [[2, 3], [4, 4], [1, 1]]);
      const part = await sheets([`Material No. ${numbers[0]}`]);
      assert.match((await refusal(uploadCombinedTechnicalOffer(inquiryId, { fileName: 'part.pdf', contentBase64: part }, people.engineer))).message, /Line 2: No page names .* Enter its pages/);
    });

    it('positive: a PDF whose page count cannot be read still gets two pages per cable, and Save stores them', async () => {
      const { inquiryId, lineIds } = await atTechnicalOffice('COMBUNK', ['ok', 'ok']);
      const unreadable = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
      const preview = await previewCombinedTechnicalOffer(inquiryId, { fileName: 'u.pdf', contentBase64: b64(unreadable) }, people.engineer);
      assert.equal(preview.pageCount, null, 'the page count is unknown');
      assert.deepEqual(preview.ranges.map((r) => [r.from, r.to]), [[1, 2], [3, 4]]);
      await uploadCombinedTechnicalOffer(inquiryId, { fileName: 'u.pdf', mimeType: 'application/pdf', contentBase64: b64(unreadable) }, people.engineer);
      const rows = await getPrisma()!.commercialInquiryLineAttachment.findMany({ where: { inquiryLineId: { in: lineIds } }, orderBy: { inquiryLine: { lineNumber: 'asc' } } });
      assert.deepEqual(rows.map((r) => [r.pageFrom, r.pageTo]), [[1, 2], [3, 4]]);
      assert.deepEqual(await linesMissingEngineerTechnicalOffer(inquiryId), []);
    });

    it('positive: the engineer can edit the page ranges before saving', async () => {
      const { inquiryId, lineIds } = await atTechnicalOffice('COMBED', ['ok', 'ok']);
      const pdf = b64(await pdfWithPages(5));
      await uploadCombinedTechnicalOffer(
        inquiryId,
        { fileName: 'e.pdf', mimeType: 'application/pdf', contentBase64: pdf, lines: [{ lineId: lineIds[0], from: 1, to: 3 }, { lineId: lineIds[1], from: 4, to: 5 }] },
        people.engineer
      );
      const rows = await getPrisma()!.commercialInquiryLineAttachment.findMany({ where: { inquiryLineId: { in: lineIds } }, orderBy: { inquiryLine: { lineNumber: 'asc' } } });
      assert.deepEqual(rows.map((r) => [r.pageFrom, r.pageTo]), [[1, 3], [4, 5]]);
    });

    it('negative: a file that is not a PDF (even if named .pdf), an oversize PDF, a range past the end, an empty file are refused and nothing is stored', async () => {
      const { inquiryId, lineIds } = await atTechnicalOffice('COMBNO', ['ok', 'ok']);
      const upload = (body: Record<string, unknown>, who = people.engineer) => uploadCombinedTechnicalOffer(inquiryId, { mimeType: 'application/pdf', ...body }, who);
      assert.match((await refusal(upload({ fileName: 'fake.pdf', contentBase64: b64(Buffer.from('PK\u0003\u0004 not a pdf at all')) }))).message, /Only a PDF/);
      assert.match((await refusal(upload({ fileName: 'big.pdf', contentBase64: b64(Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(26 * 1024 * 1024)])) }))).message, /25 MB/);
      assert.ok(await refusal(upload({ fileName: 'empty.pdf', contentBase64: '' })));
      const pdf = b64(await pdfWithPages(2));
      assert.match((await refusal(upload({ fileName: 'r.pdf', contentBase64: pdf, lines: [{ lineId: lineIds[0], from: 1, to: 9 }] }))).message, /only 2 pages/);
      assert.equal(await getPrisma()!.commercialInquiryLineAttachment.count({ where: { inquiryLineId: { in: lineIds }, kind: 'TECHNICAL_OFFER' } }), 0);
    });

    it('negative: Sales, another engineer who does not hold the quotation, and Costing before release cannot use the combined upload', async () => {
      const { inquiryId } = await atTechnicalOffice('COMBWHO', ['ok']);
      const body = { fileName: 'c.pdf', mimeType: 'application/pdf', contentBase64: b64(await pdfWithPages(2)) };
      assert.ok(await refusal(uploadCombinedTechnicalOffer(inquiryId, body, people.sales)), 'Sales cannot');
      assert.ok(await refusal(uploadCombinedTechnicalOffer(inquiryId, body, people.costing)), 'Costing cannot before release or without approved Urgent');
      const other = await testPerson(`${stamp}b`, 'eng2', 'TECHNICAL_OFFICE_ENGINEER');
      try {
        assert.ok(await refusal(uploadCombinedTechnicalOffer(inquiryId, body, other)), 'an engineer who has not taken it cannot');
      } finally {
        const prisma = getPrisma()!;
        await prisma.userRole.deleteMany({ where: { userId: other.id! } });
        await prisma.userAccount.delete({ where: { id: other.id! } });
      }
    });
  });

  describe('files on the quotation', () => {
    async function addFile(inquiryId: string, who: RequestActor, visibility: string | undefined, name: string) {
      const { uploadQuotationFile } = await import('./quotationFilesService');
      return uploadQuotationFile(inquiryId, { fileName: name, mimeType: 'text/plain', contentBase64: b64(Buffer.from(`file ${name}`)), ...(visibility ? { visibility } : {}) }, who);
    }

    it('positive: the Technical Office adds an INTERNAL and a SALES_AND_CUSTOMER file; staff see both, Sales only the shared one; the customer sees none until Sales issued', async () => {
      const prisma = getPrisma()!;
      const { listInquiryAttachments, getInquiryAttachmentContent } = await import('./commercialRepository');
      const { inquiryId } = await atTechnicalOffice('FILES', ['ok']);
      const inquiry = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
      const internal = (await addFile(inquiryId, people.engineer, 'INTERNAL', 'internal-note.txt')) as { id: string };
      const shared = (await addFile(inquiryId, people.engineer, 'SALES_AND_CUSTOMER', 'drawing.txt')) as { id: string };
      const names = async (who: RequestActor) => (await listInquiryAttachments(inquiryId, who)).map((f) => f.fileName).sort();
      assert.deepEqual(await names(people.engineer), ['drawing.txt', 'internal-note.txt', 'request.txt']);
      assert.deepEqual(await names(people.admin), ['drawing.txt', 'internal-note.txt', 'request.txt']);
      assert.deepEqual(await names(people.sales), ['drawing.txt', 'request.txt'], 'Sales sees the shared file only');
      const customer: RequestActor = { id: `cust-${stamp}`, name: 'Customer', userType: 'customer', roles: ['CUSTOMER_USER'], customerId: inquiry.customerId };
      assert.deepEqual(await names(customer), ['request.txt'], 'the request, but not the drawing before Sales issued');
      assert.equal((await refusal(getInquiryAttachmentContent(inquiryId, shared.id, customer))).code, 'NOT_FOUND');
      assert.equal((await refusal(getInquiryAttachmentContent(inquiryId, internal.id, people.sales))).code, 'NOT_FOUND', 'a file Sales may not see reads as not found');
      await prisma.commercialQuotation.create({ data: { quotationNumber: `QUO-${stamp}-FILES`, inquiryId, customerId: inquiry.customerId, customerName: inquiry.customerName, status: 'DRAFT', issuedAt: new Date() } });
      assert.deepEqual(await names(customer), ['drawing.txt', 'request.txt'], 'after Sales issued: the shared file only');
      assert.equal((await refusal(getInquiryAttachmentContent(inquiryId, internal.id, customer))).code, 'NOT_FOUND', 'the INTERNAL file never reaches the customer');
      await prisma.commercialQuotation.deleteMany({ where: { inquiryId } });
    });

    it('negative: Sales cannot mark a file INTERNAL; a bad visibility is refused; only the owning department adds or removes; Costing cannot add while the Technical Office owns it', async () => {
      const { inquiryId } = await atTechnicalOffice('FILESNO', ['ok']);
      assert.ok(await refusal(addFile(inquiryId, people.sales, 'INTERNAL', 'x.txt')), 'Sales (not allowed by role on this route)');
      // While the quotation is still with Sales (nothing sent), the Sales owner's own upload route is open: it still cannot pick INTERNAL.
      const prisma = getPrisma()!;
      const salesOwned = await prisma.commercialInquiry.create({
        data: { inquiryNumber: `INQ-${stamp}-SALESOWN`, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, inquiryGroupKey: `INQ-${stamp}-SALESOWN`, currency: 'USD', createdBy: 'x', salesAssigneeUserId: people.sales.id, commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' } },
      });
      const { addInquiryAttachment } = await import('./commercialRepository');
      const viaSalesRoute = await refusal(addInquiryAttachment(salesOwned.id, { fileName: 's.txt', contentBase64: b64(Buffer.from('s')), visibility: 'INTERNAL' }, people.sales));
      assert.match(viaSalesRoute.message, /Technical Office and Costing choose/);
      const ok = (await addInquiryAttachment(salesOwned.id, { fileName: 's.txt', contentBase64: b64(Buffer.from('s')) }, people.sales)) as { visibility: string; uploadedByDepartment: string };
      assert.deepEqual([ok.visibility, ok.uploadedByDepartment], ['SALES_AND_CUSTOMER', 'SALES'], 'a Sales file is visible as before and tagged Sales');
      assert.match((await refusal(addFile(inquiryId, people.engineer, 'EVERYONE', 'y.txt'))).message, /INTERNAL or SALES_AND_CUSTOMER/);
      assert.ok(await refusal(addFile(inquiryId, people.costing, 'INTERNAL', 'c.txt')), 'Costing does not own it yet');
      const mine = (await addFile(inquiryId, people.engineer, undefined, 'default.txt')) as { id: string; visibility: string };
      assert.equal(mine.visibility, 'SALES_AND_CUSTOMER', 'the default is the visible one');
      const { removeQuotationFile } = await import('./quotationFilesService');
      assert.ok(await refusal(removeQuotationFile(inquiryId, mine.id, people.costing)), 'another department cannot remove it');
      assert.ok(await refusal(removeQuotationFile(inquiryId, mine.id, people.sales)), 'Sales cannot remove it');
      assert.deepEqual(await removeQuotationFile(inquiryId, mine.id, people.engineer), { deleted: true, id: mine.id });
    });
  });

  describe('every region keeps a Sales Manager', () => {
    it('positive: Admin is warned about a region without an active Sales Manager, on the Sales dashboard and by the coverage check', async () => {
      const { regionCoverage } = await import('./salesRegionCoverage');
      const coverage = await regionCoverage();
      assert.ok(coverage.gaps.some((g) => g.region === NO_MANAGER_REGION), 'the switched-off region is a gap');
      assert.match(coverage.warning ?? '', /No active Sales Manager for/);
      const dashboard = await getSalesDashboard(people.admin);
      assert.match(dashboard.regionCoverageWarning ?? '', /Export Africa/);
      assert.equal((await getSalesDashboard(people.mgrLocal)).regionCoverageWarning ?? null, null, 'only Admin is warned');
    });

    it('negative: the last active Sales Manager of a region cannot be deactivated, locked, stripped of the role or removed from the team; with another in place they can', async () => {
      const { setUserActive, setUserLocked, removeRole } = await import('./identityAdminRepository');
      const { removeOrgTeamMember } = await import('./orgStructureAdminRepository');
      const only = await testPerson(stamp, 'africa1', 'SALES_MANAGER');
      const teamId = await joinSalesTeam(stamp, only, NO_MANAGER_REGION);
      const refusedMsg = /last active Sales Manager for Export Africa/;
      assert.match((await refusal(setUserActive(only.id!, false, people.admin))).message, refusedMsg);
      assert.match((await refusal(setUserLocked(only.id!, true, people.admin))).message, refusedMsg);
      assert.match((await refusal(removeRole(only.id!, 'SALES_MANAGER', people.admin))).message, refusedMsg);
      assert.match((await refusal(removeOrgTeamMember(teamId, only.id!, people.admin))).message, refusedMsg);
      const prisma = getPrisma()!;
      assert.equal((await prisma.userAccount.findUniqueOrThrow({ where: { id: only.id! } })).isActive, true, 'nothing changed');
      // Another manager joins the region: the first can now go, and the warning is gone for that region.
      const second = await testPerson(stamp, 'africa2', 'SALES_MANAGER');
      await joinSalesTeam(stamp, second, NO_MANAGER_REGION);
      const { regionCoverage } = await import('./salesRegionCoverage');
      assert.ok(!(await regionCoverage()).gaps.some((g) => g.region === NO_MANAGER_REGION));
      await removeOrgTeamMember(teamId, only.id!, people.admin);
      await setUserActive(only.id!, false, people.admin);
      // The second one is now the last.
      assert.match((await refusal(setUserActive(second.id!, false, people.admin))).message, refusedMsg);
    });
  });
});
