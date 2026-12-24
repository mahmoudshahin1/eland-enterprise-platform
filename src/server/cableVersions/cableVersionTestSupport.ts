/**
 * Test support (DB tests only): what the engineer's "Use latest" does to a line, without a quotation held by an engineer. A test that changes a
 * Cable Master cable AFTER a line was bound to it, and expects the line to follow, moves the line to the latest version with this (the
 * line keeps its cable version otherwise: that is the rule these helpers step around, not break).
 */
import type { PrismaClient } from '@prisma/client';

export async function repinLinesToLatest(prisma: PrismaClient, materialNumber: string): Promise<void> {
  const current = await prisma.cableVersion.findFirst({ where: { cableMaterialNumber: materialNumber, validTo: null }, select: { id: true } });
  if (!current) return;
  await prisma.commercialInquiryLine.updateMany({ where: { materialNumber }, data: { cableVersionId: current.id } });
  await prisma.commercialQuotationLine.updateMany({ where: { materialNumber }, data: { cableVersionId: current.id } });
}
