import { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import { allocateNextNumberTx, ensureSalesQuotationSequenceTx } from './numberSequenceService';
import { appendServerAuditTx } from './serverAudit';
import {
  INQUIRY_SEQUENCE_CODE,
  LEGACY_INQUIRY_NUMBERS_META_KEY,
  SALES_QUOTATION_COUNTER_CODE,
  SALES_QUOTATION_FORMAT,
  SALES_QUOTATION_SEQUENCE_CODE,
  isSalesQuotationRecord,
  legacyInquiryNumbers,
  parseStandardNumber,
  quotationNumberForLegacy,
  versionStoredNumber,
} from '../domain/salesQuotationNumber';

/**
 * Item 6 (owner confirmed 17 Dec 08:24): Sales quotations numbered INQ… before the QUO numbering are
 * renumbered to QUO…, with every version. Eland / VIP customer inquiries are never touched.
 *
 * Safe and idempotent:
 * - Only families whose first version is a Sales quotation (CREATED_BY_SALES) with a standard INQ number
 *   are picked; once renumbered their first number is QUO…, so a second run finds nothing to do.
 * - The same serial is kept (INQ26-00019 → QUO26-00019) when that number is free as a quotation number and
 *   as a commercial offer number; otherwise the next number of the shared QUO counter is taken. The shared
 *   counter (QUO_COMMERCIAL) is locked for the batch and moved past every kept serial, so later offers and
 *   quotations skip them.
 * - Every version keeps its old numbers under commercialMetadata.legacyInquiryNumbers (its own old number
 *   first, then the quotation's old first number). Searches and old links use them (legacyInquiryNumber.ts),
 *   and the reference pass rebuilds its old → new map from them, so a run stopped half way finishes on the
 *   next run.
 * - References: the version rows (number, group key, display number), the Technical Office path rows and
 *   events (group key), "copied from" numbers on other quotations, audit events, in-app notifications, mails
 *   not yet sent and workflow instances (the key and the text). Sent mails stay as they were sent.
 */

export interface RenumberReport {
  dryRun: boolean;
  families: number;
  renumbered: Array<{ from: string; to: string; versions: number; keptSerial: boolean }>;
  skipped: Array<{ number: string; reason: string }>;
  keptOldStoredNumber: string[];
  references: { auditEvents: number; notifications: number; emails: number; workflowInstances: number; copiedFrom: number };
}

type Tx = Prisma.TransactionClient;

interface FamilyRow {
  id: string;
  inquiryNumber: string;
  inquiryGroupKey: string | null;
  customerId: string;
  versionNo: number;
  commercialMetadata: Prisma.JsonValue;
  updatedAt: Date;
}

const BATCH_SIZE = 100;

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

function meta(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
}

function displayOf(row: { inquiryNumber: string; commercialMetadata: unknown }): string {
  const stored = meta(row.commercialMetadata).displayInquiryNumber;
  return typeof stored === 'string' && stored.trim() ? stored.trim() : row.inquiryNumber;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function inquiryPrefix(db: Tx | ReturnType<typeof requirePrisma>): Promise<string> {
  const row = await db.numberSequence.findUnique({ where: { code: INQUIRY_SEQUENCE_CODE }, select: { prefix: true } });
  return (row?.prefix || 'INQ').toUpperCase();
}

/** First version rows of Sales quotations that still carry an INQ number. */
async function findFamilyHeads(db: ReturnType<typeof requirePrisma>, prefix: string) {
  const rows = await db.commercialInquiry.findMany({
    where: {
      commercialMetadata: { path: ['inquiryProcessSource'], equals: 'CREATED_BY_SALES' },
      OR: [
        { inquiryNumber: { startsWith: prefix } },
        { commercialMetadata: { path: ['displayInquiryNumber'], string_starts_with: prefix } },
      ],
    },
    select: { inquiryNumber: true, inquiryGroupKey: true, customerId: true, commercialMetadata: true },
    orderBy: { createdAt: 'asc' },
  });
  const heads = new Map<string, { groupKey: string; customerId: string }>();
  for (const row of rows) {
    const groupKey = row.inquiryGroupKey || row.inquiryNumber;
    heads.set(`${row.customerId}\u0000${groupKey}`, { groupKey, customerId: row.customerId });
  }
  return [...heads.values()];
}

async function numberIsFree(tx: Tx, candidate: string, familyIds: string[]): Promise<boolean> {
  const [quotation, offer] = await Promise.all([
    tx.commercialInquiry.findFirst({ where: { inquiryNumber: candidate, id: { notIn: familyIds } }, select: { id: true } }),
    tx.commercialQuotation.findFirst({ where: { quotationNumber: candidate }, select: { id: true } }),
  ]);
  return !quotation && !offer;
}

/** The QUO counter period of a kept number, or null when it cannot be told from the number (monthly reset). */
function counterPeriod(resetPolicy: string, yy: string): string | null {
  const policy = resetPolicy.toUpperCase();
  if (policy === 'NEVER') return 'ALL';
  if (policy === 'YEARLY' || policy === 'YEAR') return `20${yy}`;
  return null;
}

async function bumpCounterPast(tx: Tx, startingNumber: number, kept: Map<string, number>) {
  for (const [period, serial] of kept) {
    if (period === 'ALL') {
      await tx.$executeRaw`UPDATE "NumberSequence" SET "nextSerial" = GREATEST("nextSerial", ${serial + 1}), "updatedAt" = NOW() WHERE code = ${SALES_QUOTATION_COUNTER_CODE}`;
      continue;
    }
    const counter = await tx.numberSequenceCounter.upsert({
      where: { sequenceCode_periodKey: { sequenceCode: SALES_QUOTATION_COUNTER_CODE, periodKey: period } },
      create: { sequenceCode: SALES_QUOTATION_COUNTER_CODE, periodKey: period, nextSerial: Math.max(startingNumber || 1, serial + 1) },
      update: {},
    });
    if (counter.nextSerial <= serial) {
      await tx.numberSequenceCounter.update({ where: { id: counter.id }, data: { nextSerial: serial + 1 } });
    }
  }
}

async function renumberFamily(
  tx: Tx,
  head: { groupKey: string; customerId: string },
  ctx: { prefix: string; counter: { resetPolicy: string; startingNumber: number }; salesFormat: string; kept: Map<string, number>; report: RenumberReport; dryRun: boolean }
) {
  await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE "inquiryGroupKey" = ${head.groupKey} OR "inquiryNumber" = ${head.groupKey} ORDER BY id FOR UPDATE`;
  const family: FamilyRow[] = await tx.commercialInquiry.findMany({
    where: { customerId: head.customerId, OR: [{ inquiryGroupKey: head.groupKey }, { inquiryNumber: head.groupKey }] },
    select: { id: true, inquiryNumber: true, inquiryGroupKey: true, customerId: true, versionNo: true, commercialMetadata: true, updatedAt: true },
    orderBy: [{ versionNo: 'asc' }, { createdAt: 'asc' }],
  });
  if (family.length === 0) return;
  const first = family[0];
  const firstNumber = displayOf(first);
  if (!isSalesQuotationRecord(first.commercialMetadata)) {
    ctx.report.skipped.push({ number: firstNumber, reason: 'first version is not a Sales quotation' });
    return;
  }
  const parsed = parseStandardNumber(firstNumber);
  if (!parsed || parsed.prefix !== ctx.prefix) return; // already QUO…, or not a standard INQ number
  const familyIds = family.map((row) => row.id);

  // The same serial under QUO when it is free and its year's counter can be moved past it; otherwise a new number.
  let newFirst: string | null = null;
  let keptSerial = false;
  const sameSerial = quotationNumberForLegacy(firstNumber);
  const period = counterPeriod(ctx.counter.resetPolicy, parsed.yy);
  if (sameSerial && period && ctx.salesFormat === SALES_QUOTATION_FORMAT && parsed.digits.length === 5) {
    const candidates = [sameSerial, ...family.filter((r) => (r.versionNo ?? 1) > 1).map((r) => versionStoredNumber(sameSerial, r.versionNo))];
    const free = await Promise.all(candidates.map((c) => numberIsFree(tx, c, familyIds)));
    if (free.every(Boolean)) {
      newFirst = sameSerial;
      keptSerial = true;
      ctx.kept.set(period, Math.max(ctx.kept.get(period) ?? 0, parsed.serial));
    }
  }
  if (!newFirst) {
    if (ctx.dryRun) newFirst = `QUO (next number)`;
    else {
      // Move the counter past serials kept earlier in this batch before taking a new one.
      await bumpCounterPast(tx, ctx.counter.startingNumber, ctx.kept);
      newFirst = (await allocateNextNumberTx(tx, SALES_QUOTATION_SEQUENCE_CODE, new Date())).value;
    }
  }
  ctx.report.renumbered.push({ from: firstNumber, to: newFirst, versions: family.length, keptSerial });
  if (ctx.dryRun) return;

  const used = new Set<string>();
  for (const row of family) {
    const oldStored = row.inquiryNumber;
    let newStored = oldStored.startsWith(firstNumber) ? `${newFirst}${oldStored.slice(firstNumber.length)}` : versionStoredNumber(newFirst, row.versionNo);
    if (used.has(newStored) || !(await numberIsFree(tx, newStored, familyIds))) {
      // Two rows would share a number (for example a history snapshot): this row keeps its old stored key.
      newStored = oldStored;
      ctx.report.keptOldStoredNumber.push(oldStored);
    }
    used.add(newStored);
    const metadata = meta(row.commercialMetadata);
    const display = typeof metadata.displayInquiryNumber === 'string' ? metadata.displayInquiryNumber.trim() : '';
    if (display === firstNumber || !display) metadata.displayInquiryNumber = newFirst;
    else if (display.startsWith(firstNumber)) metadata.displayInquiryNumber = `${newFirst}${display.slice(firstNumber.length)}`;
    const legacy = [oldStored, firstNumber, ...legacyInquiryNumbers(row.commercialMetadata)];
    metadata[LEGACY_INQUIRY_NUMBERS_META_KEY] = [...new Set(legacy.map((v) => v.toUpperCase()))];
    metadata.salesQuotationRenumberedAt = new Date().toISOString();
    const groupKey = row.inquiryGroupKey === firstNumber || !row.inquiryGroupKey ? newFirst : row.inquiryGroupKey;
    await tx.commercialInquiry.update({
      where: { id: row.id },
      // updatedAt is kept: a renumber is not activity, so lists ordered by latest activity do not move.
      data: { inquiryNumber: newStored, inquiryGroupKey: groupKey, commercialMetadata: metadata as Prisma.InputJsonValue, updatedAt: row.updatedAt },
    });
  }
  // Raw updates keep the path rows' updatedAt (a renumber is not activity on the path).
  await tx.$executeRaw`UPDATE "QuotationFlow" SET "inquiryGroupKey" = ${newFirst} WHERE "inquiryId" = ANY(${familyIds}) AND "inquiryGroupKey" = ${firstNumber}`;
  await tx.$executeRaw`UPDATE "QuotationFlowEvent" SET "inquiryGroupKey" = ${newFirst} WHERE "inquiryId" = ANY(${familyIds}) AND "inquiryGroupKey" = ${firstNumber}`;
  await appendServerAuditTx(tx, {
    actorId: 'system',
    actorName: 'sales-quotation-renumber',
    entity: 'CommercialInquiry',
    entityId: newFirst,
    action: 'SALES_QUOTATION_RENUMBERED',
    oldValue: { inquiryNumber: firstNumber },
    newValue: { inquiryNumber: newFirst, versions: family.length, keptSerial },
    message: `Renumbered Sales quotation ${firstNumber} as ${newFirst} (${family.length} version${family.length === 1 ? '' : 's'})`,
  });
}

const REFERENCES_DONE_KEY = 'salesQuotationReferencesAt';

/**
 * Old → new number of every renumbered row whose references are not yet rewritten, rebuilt from the rows
 * themselves (their legacyInquiryNumbers), so a run stopped half way finishes on the next run.
 */
async function pendingRenumberMap(db: ReturnType<typeof requirePrisma>): Promise<{ map: Map<string, string>; ids: string[] }> {
  const rows = await db.commercialInquiry.findMany({
    where: {
      commercialMetadata: { path: ['salesQuotationRenumberedAt'], not: Prisma.AnyNull },
      NOT: { commercialMetadata: { path: [REFERENCES_DONE_KEY], not: Prisma.AnyNull } },
    },
    select: { id: true, inquiryNumber: true, commercialMetadata: true },
  });
  const map = new Map<string, string>();
  for (const row of rows) {
    const [ownOld, firstOld] = legacyInquiryNumbers(row.commercialMetadata);
    if (ownOld && ownOld !== row.inquiryNumber) map.set(ownOld.toUpperCase(), row.inquiryNumber);
    if (firstOld) map.set(firstOld.toUpperCase(), displayOf(row).replace(/-V\d+$/i, ''));
  }
  return { map, ids: rows.map((row) => row.id) };
}

function replaceNumbers(text: string | null, pattern: RegExp, map: Map<string, string>): string | null {
  if (!text) return text;
  return text.replace(pattern, (token) => map.get(token.toUpperCase()) ?? token);
}

/** Rewrites keys and text that still name an old number. Safe to run again: replaced text no longer matches. */
async function renumberReferences(db: ReturnType<typeof requirePrisma>, prefix: string, report: RenumberReport) {
  const { map, ids } = await pendingRenumberMap(db);
  if (map.size === 0) return;
  const pattern = new RegExp(`\\b${escapeRegex(prefix)}\\d{2}-\\d+(?!\\d)`, 'gi');
  const sqlPattern = `${prefix}[0-9]{2}-[0-9]`;
  const olds = [...map.keys()];

  // "Copied from" on other quotations.
  const copied = await db.commercialInquiry.findMany({
    where: { commercialMetadata: { path: ['copiedFromInquiryNumber'], string_starts_with: prefix } },
    select: { id: true, commercialMetadata: true, updatedAt: true },
  });
  for (const row of copied) {
    const metadata = meta(row.commercialMetadata);
    const next = map.get(String(metadata.copiedFromInquiryNumber).toUpperCase());
    if (!next) continue;
    metadata.copiedFromInquiryNumber = next;
    await db.commercialInquiry.update({ where: { id: row.id }, data: { commercialMetadata: metadata as Prisma.InputJsonValue, updatedAt: row.updatedAt } });
    report.references.copiedFrom += 1;
  }

  // Audit events: the key the activity tab reads by, and the text.
  const audits = await db.$queryRaw<Array<{ id: string; entityId: string; message: string | null; oldValue: unknown; newValue: unknown }>>`
    SELECT id, "entityId", message, "oldValue", "newValue" FROM "AuditEvent"
    WHERE "entityId" = ANY(${olds}) OR message ~* ${sqlPattern} OR "newValue"::text ~* ${sqlPattern} OR "oldValue"::text ~* ${sqlPattern}`;
  for (const row of audits) {
    const entityId = map.get(row.entityId.toUpperCase()) ?? row.entityId;
    const message = replaceNumbers(row.message, pattern, map);
    const oldText = row.oldValue == null ? null : JSON.stringify(row.oldValue);
    const newText = row.newValue == null ? null : JSON.stringify(row.newValue);
    const oldValue = replaceNumbers(oldText, pattern, map);
    const newValue = replaceNumbers(newText, pattern, map);
    if (entityId === row.entityId && message === row.message && oldValue === oldText && newValue === newText) continue;
    await db.auditEvent.update({
      where: { id: row.id },
      data: {
        entityId,
        message,
        oldValue: oldValue == null ? Prisma.DbNull : (JSON.parse(oldValue) as Prisma.InputJsonValue),
        newValue: newValue == null ? Prisma.DbNull : (JSON.parse(newValue) as Prisma.InputJsonValue),
      },
    });
    report.references.auditEvents += 1;
  }

  // In-app notifications: title, message and link.
  const notices = await db.$queryRaw<Array<{ id: string; title: string; message: string; link: string | null; entityId: string | null }>>`
    SELECT id, title, message, link, "entityId" FROM "UserNotification"
    WHERE title ~* ${sqlPattern} OR message ~* ${sqlPattern} OR link ~* ${sqlPattern} OR "entityId" = ANY(${olds})`;
  for (const row of notices) {
    const data = {
      title: replaceNumbers(row.title, pattern, map) ?? row.title,
      message: replaceNumbers(row.message, pattern, map) ?? row.message,
      link: replaceNumbers(row.link, pattern, map),
      entityId: row.entityId ? map.get(row.entityId.toUpperCase()) ?? row.entityId : row.entityId,
    };
    if (data.title === row.title && data.message === row.message && data.link === row.link && data.entityId === row.entityId) continue;
    await db.userNotification.update({ where: { id: row.id }, data });
    report.references.notifications += 1;
  }

  // Mails not yet sent (a sent mail stays as it was sent).
  const mails = await db.$queryRaw<Array<{ id: string; subject: string; bodyText: string; bodyHtml: string | null; entityId: string | null }>>`
    SELECT id, subject, "bodyText", "bodyHtml", "entityId" FROM "EmailOutbox"
    WHERE status::text <> 'SENT' AND (subject ~* ${sqlPattern} OR "bodyText" ~* ${sqlPattern} OR "bodyHtml" ~* ${sqlPattern} OR "entityId" = ANY(${olds}))`;
  for (const row of mails) {
    const data = {
      subject: replaceNumbers(row.subject, pattern, map) ?? row.subject,
      bodyText: replaceNumbers(row.bodyText, pattern, map) ?? row.bodyText,
      bodyHtml: replaceNumbers(row.bodyHtml, pattern, map),
      entityId: row.entityId ? map.get(row.entityId.toUpperCase()) ?? row.entityId : row.entityId,
    };
    if (data.subject === row.subject && data.bodyText === row.bodyText && data.bodyHtml === row.bodyHtml && data.entityId === row.entityId) continue;
    await db.emailOutbox.update({ where: { id: row.id }, data });
    report.references.emails += 1;
  }

  // Workflow instances keyed by the number.
  const instances = await db.workflowInstance.findMany({ where: { entityId: { in: olds } }, select: { id: true, entityId: true } });
  for (const row of instances) {
    const next = map.get(row.entityId.toUpperCase());
    if (!next) continue;
    await db.workflowInstance.update({ where: { id: row.id }, data: { entityId: next } });
    report.references.workflowInstances += 1;
  }

  // Done: the next run does not scan for these numbers again.
  const doneAt = new Date().toISOString();
  for (const id of ids) {
    await db.$executeRaw`UPDATE "CommercialInquiry" SET "commercialMetadata" = jsonb_set("commercialMetadata"::jsonb, ${'{' + REFERENCES_DONE_KEY + '}'}::text[], to_jsonb(${doneAt}::text)) WHERE id = ${id}`;
  }
}

export async function renumberSalesQuotations(options: { dryRun?: boolean } = {}): Promise<RenumberReport> {
  const prisma = requirePrisma();
  const dryRun = options.dryRun === true;
  const report: RenumberReport = {
    dryRun,
    families: 0,
    renumbered: [],
    skipped: [],
    keptOldStoredNumber: [],
    references: { auditEvents: 0, notifications: 0, emails: 0, workflowInstances: 0, copiedFrom: 0 },
  };
  const prefix = await inquiryPrefix(prisma);
  const heads = await findFamilyHeads(prisma, prefix);
  report.families = heads.length;

  for (let i = 0; i < heads.length; i += BATCH_SIZE) {
    const batch = heads.slice(i, i + BATCH_SIZE);
    const run = async (tx: Tx) => {
      if (!dryRun) await ensureSalesQuotationSequenceTx(tx);
      // Hold the shared QUO counter for the batch so no offer or quotation is numbered meanwhile.
      const [counter] = await tx.$queryRaw<Array<{ resetPolicy: string; startingNumber: number }>>`
        SELECT "resetPolicy", "startingNumber" FROM "NumberSequence" WHERE code = ${SALES_QUOTATION_COUNTER_CODE} FOR UPDATE`;
      if (!counter) throw new Error(`Number sequence '${SALES_QUOTATION_COUNTER_CODE}' not found.`);
      const sales = await tx.numberSequence.findUnique({ where: { code: SALES_QUOTATION_SEQUENCE_CODE }, select: { format: true } });
      const kept = new Map<string, number>();
      const ctx = { prefix, counter, salesFormat: sales?.format || SALES_QUOTATION_FORMAT, kept, report, dryRun };
      for (const head of batch) await renumberFamily(tx, head, ctx);
      if (!dryRun) await bumpCounterPast(tx, Number(counter.startingNumber) || 1, kept);
    };
    await prisma.$transaction(run, { timeout: 300_000, maxWait: 60_000 });
  }
  if (!dryRun) await renumberReferences(prisma, prefix, report);
  return report;
}
