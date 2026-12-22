// R13-7A review (e2e only): the Technical Office engineer releases the packing quotation to Costing through the same server action
// the Release button uses, so the Costing steps can read the packing alarm on Costing's own screen. An _e2e database only.
// Usage: tsx releasePackingQuotation.mts <inquiry id>. Prints {ok, stage} or {error}. App: E2E_APP_ROOT.
import { appImport, assertE2eDatabase } from './e2eEnv.mjs';
await assertE2eDatabase();
const { getPrisma, disconnectPrisma } = await appImport('src/server/db.ts');
const { runQuotationFlowAction } = await appImport('src/server/quotationFlowService.ts');
const prisma = getPrisma();
if (!prisma) throw new Error('DATABASE_URL is required');
const id = process.argv[2];
try {
  const user = await prisma.userAccount.findFirstOrThrow({ where: { username: 'to.local.1' }, include: { roles: { include: { role: true } } } });
  const engineer = { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: user.roles.map((r: { role: { code: string } }) => r.role.code) };
  // The release rule asks for the engineer's technical offer (TDS) file on every cable; the e2e gives each cable a tiny stand-in file
  // (the real upload button is clicked in the step-5 click-through, not here).
  const lines = await prisma.commercialInquiryLine.findMany({ where: { inquiryId: id }, select: { id: true } });
  for (const line of lines) {
    await prisma.commercialInquiryLineAttachment.create({
      data: { inquiryLineId: line.id, kind: 'TECHNICAL_OFFER', fileName: 'e2e-tds.pdf', mimeType: 'application/pdf', byteSize: 8, content: Buffer.from('%PDF-1.4'), source: 'MANUAL_UPLOAD', uploadedBy: engineer.id },
    });
  }
  const done = await runQuotationFlowAction(id, { action: 'release' }, engineer);
  console.log(JSON.stringify({ ok: true, stage: done.stage }));
} catch (e) {
  console.log(JSON.stringify({ error: e instanceof Error ? e.message.slice(0, 300) : String(e) }));
}
await disconnectPrisma();
