import { getPrisma, disconnectPrisma } from '../src/server/db';
import { writeStoredFile } from '../src/server/fileStorage';
import type { RequestActor } from '../src/server/auth';

const actor: RequestActor = { id: 'attachment-backfill', name: 'attachment-backfill', userType: 'internal' };

async function main() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL is not configured.');
  let migrated = 0;

  const lineRows = await prisma.commercialInquiryLineAttachment.findMany({
    where: { storedFileId: null, content: { not: null } },
    include: { inquiryLine: { include: { inquiry: { select: { customerId: true, customerMasterId: true } } } } },
  });
  for (const row of lineRows) {
    if (!row.content?.length) continue;
    const stored = await writeStoredFile(actor, {
      fileName: row.fileName,
      mimeType: row.mimeType,
      content: Buffer.from(row.content),
      ownerCustomerId: row.inquiryLine.inquiry.customerMasterId || row.inquiryLine.inquiry.customerId,
    });
    await prisma.commercialInquiryLineAttachment.update({ where: { id: row.id }, data: { storedFileId: stored.id, content: null } });
    migrated += 1;
  }

  const inquiryRows = await prisma.commercialInquiryAttachment.findMany({ where: { storedFileId: null, content: { not: null } }, include: { inquiry: { select: { customerId: true, customerMasterId: true } } } });
  for (const row of inquiryRows) {
    if (!row.content?.length) continue;
    const stored = await writeStoredFile(actor, { fileName: row.fileName, mimeType: row.mimeType, content: Buffer.from(row.content), ownerCustomerId: row.inquiry.customerMasterId || row.inquiry.customerId });
    await prisma.commercialInquiryAttachment.update({ where: { id: row.id }, data: { storedFileId: stored.id, content: null } });
    migrated += 1;
  }

  const caseRows = await prisma.caseAttachment.findMany({ where: { storedFileId: null, content: { not: null } }, include: { case: { select: { customerId: true } } } });
  for (const row of caseRows) {
    if (!row.content?.length) continue;
    const stored = await writeStoredFile(actor, { fileName: row.fileName, mimeType: row.mimeType, content: Buffer.from(row.content), ownerCustomerId: row.case.customerId });
    await prisma.caseAttachment.update({ where: { id: row.id }, data: { storedFileId: stored.id, content: null } });
    migrated += 1;
  }

  const cableRows = await prisma.cableMasterAttachment.findMany({ where: { storedFileId: null, content: { not: null } } });
  for (const row of cableRows) {
    if (!row.content?.length) continue;
    const stored = await writeStoredFile(actor, { fileName: row.fileName, mimeType: row.mimeType, content: Buffer.from(row.content) });
    await prisma.cableMasterAttachment.update({ where: { id: row.id }, data: { storedFileId: stored.id, content: null } });
    migrated += 1;
  }

  const marketRows = await prisma.marketMetalImportBatch.findMany({ where: { storedFileId: null, image: { not: null } } });
  for (const row of marketRows) {
    if (!row.image?.length) continue;
    const stored = await writeStoredFile(actor, { fileName: row.sourceFileName || 'market-metal-import.bin', mimeType: row.mimeType || 'application/octet-stream', content: Buffer.from(row.image) });
    await prisma.marketMetalImportBatch.update({ where: { id: row.id }, data: { storedFileId: stored.id, image: null } });
    migrated += 1;
  }
  console.log(JSON.stringify({ migrated }));
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => disconnectPrisma());
