import { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import { allocateNextNumberTx, ensureSalesQuotationSequenceTx } from './numberSequenceService';
import { appendServerAuditTx } from './serverAudit';
import {
  INQUIRY_SEQUENCE_CODE,
  LEGACY_INQUIRY_NUMBERS_META_KEY,
  SALES_QUOTATION_COUNTER_CODE,
  SALES_QUOTATION_FORMAT,
  SALES_QUOTATION_REFERENCES_AT_META_KEY,
  SALES_QUOTATION_RENUMBERED_AT_META_KEY,
  SALES_QUOTATION_SEQUENCE_CODE,
  isSalesQuotationRecord,
  legacyInquiryNumbers,
  parseStandardNumber,
  quotationNumberForLegacy,
  splitVersionedNumber,
  versionStoredNumber,
} from '../domain/salesQuotationNumber';

/**
 * Item 6 (owner confirmed 17 Dec 08:24): Sales quotations numbered INQ… before the QUO numbering are
 * renumbered to QUO…, with every version. Eland / VIP customer inquiries are never touched.
 *
 * Families (one quotation and its versions) are built from the version chain, not from the group key:
 * before fee6b0d the group key was the customer reference, so two different quotations of one customer
 * can share a key. Inside one (customer, group key) bucket every V1 is its own quotation, and a later
 * version joins the V1 whose number it carries (stored "<first>-V<n>" or display number), otherwise the
 * V1 its copy links lead to (revisionOfInquiryId, supersedesInquiryId, previousCurrentInquiryId). A version
 * that fits no V1 is left as it is and reported.
 *
 * Safe and idempotent:
 * - Only families whose first version is a Sales quotation (CREATED_BY_SALES) with a standard INQ number
 *   are renumbered; once renumbered their first number is QUO…, so a second run finds nothing to do.
 * - The same serial is kept (INQ26-00019 → QUO26-00019) when that number is free as a quotation number and
 *   as a commercial offer number; otherwise the next number of the shared QUO counter is taken. The shared
 *   counter (QUO_COMMERCIAL) is locked for the batch and moved past every kept serial, so later offers and
 *   quotations skip them.
 * - Every renumbered version keeps its old numbers under commercialMetadata.legacyInquiryNumbers (its own old
 *   number first, then the quotation's old first number). Searches and old links use them
 *   (legacyInquiryNumber.ts), and the reference pass rebuilds its old → new map from them, so a run stopped
 *   half way finishes on the next run. An old number that would map to two new numbers is not rewritten.
 * - References: the version rows (number, group key, display number), the Technical Office path rows and
 *   events (group key), "copied from" numbers on other quotations, the key audit events are read by
 *   (entityId only: what an audit row says is history and is not rewritten), in-app notifications, mails not
 *   yet sent and workflow instances. Sent mails stay as they were sent.
 * - Rolling deploys: the pass runs before this instance's web server starts, but instances of the previous
 *   release may still serve requests while it runs and until they stop. They can create a Sales quotation
 *   numbered INQ…, copy a renumbered quotation to a version numbered INQ…, or write a notification or audit
 *   row naming an old number. The next run (every deploy start, or by hand) renumbers the first two: any
 *   Sales row with an INQ number that was not renumbered yet is picked up, and a late version of a
 *   quotation that is already QUO… is renumbered into it. A reference written late to an old number is not
 *   rewritten; the old number still finds the quotation, and the activity tab also reads audit rows by it.
 *
 * Intentionally kept (not renumbered): Technical Office request numbers made from the inquiry number
 * (TCR-INQ…-L<n>, v2InquiryConfigurationRepository) and CRM opportunity names ("Inquiry INQ…",
 * crmModuleRoutes). Both are their own records' numbers or names, already shared with people; renaming them
 * would break their links and searches.
 */

export interface RenumberReport {
  dryRun: boolean;
  families: number;
  renumbered: Array<{ from: string; to: string; versions: number; keptSerial: boolean }>;
  /** Versions numbered INQ… by an older release after their quotation was renumbered, now renumbered into it. */
  lateVersions: Array<{ from: string; to: string }>;
  skipped: Array<{ number: string; reason: string }>;
  keptOldStoredNumber: string[];
  /** Old numbers that would map to two new numbers: references naming them are left as they are. */
  ambiguousOldNumbers: string[];
  references: { auditEvents: number; notifications: number; emails: number; workflowInstances: number; copiedFrom: number };
  /** How long each pass took, for the deploy log. */
  timingsMs: { renumber: number; references: number };
}

type Tx = Prisma.TransactionClient;
type Db = ReturnType<typeof requirePrisma>;

export interface FamilyRow {
  id: string;
  inquiryNumber: string;
  inquiryGroupKey: string | null;
  customerId: string;
  versionNo: number;
  supersedesInquiryId: string | null;
  commercialMetadata: Prisma.JsonValue;
  updatedAt: Date;
  createdAt: Date;
}

const FAMILY_SELECT = {
  id: true,
  inquiryNumber: true,
  inquiryGroupKey: true,
  customerId: true,
  versionNo: true,
  supersedesInquiryId: true,
  commercialMetadata: true,
  updatedAt: true,
  createdAt: true,
} as const;

/** Buckets per transaction. */
const BATCH_SIZE = 100;
/** Old numbers per reference query, and rows per reference page. */
const OLD_NUMBER_CHUNK = 500;
const PAGE_SIZE = 500;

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

/** The quotation number a row shows, without its version suffix. */
function firstNumberOf(row: { inquiryNumber: string; commercialMetadata: unknown }): string {
  return splitVersionedNumber(displayOf(row)).first.toUpperCase();
}

/** True when value is the number itself or the number with a suffix ("INQ26-00019-V2"), never "INQ26-000190". */
function isNumberOrSuffixed(value: string, number: string): boolean {
  const v = value.toUpperCase();
  const n = number.toUpperCase();
  return v === n || v.startsWith(`${n}-`);
}

function hasPrefix(value: string, prefix: string): boolean {
  return parseStandardNumber(splitVersionedNumber(value).first)?.prefix === prefix.toUpperCase();
}

/**
 * True when the renumber rewrote this row itself. The mark alone is not enough: a version an older release
 * copied from a renumbered one (rolling deploy) inherits the mark and the old-number list but carries a new
 * INQ number of its own. A row counts as renumbered only when its own stored number lost the INQ prefix, or
 * when it kept its old stored number on a clash (its old-number list then starts with that same number).
 *
 * Takes only the two metadata values it needs (the renumber mark and the first old number), so the bucket
 * scan reads those from the database instead of every row's whole metadata.
 */
export function isRenumberedRow(
  row: { inquiryNumber: string; renumberedAt: unknown; firstLegacyNumber: string | null | undefined },
  prefix: string
): boolean {
  if (typeof row.renumberedAt !== 'string' || row.renumberedAt === '') return false;
  if (!hasPrefix(row.inquiryNumber, prefix)) return true;
  const ownOld = row.firstLegacyNumber;
  return typeof ownOld === 'string' && ownOld.toUpperCase() === row.inquiryNumber.toUpperCase();
}

/** isRenumberedRow for a row read with its whole metadata. */
export function isRenumbered(row: { inquiryNumber: string; commercialMetadata: unknown }, prefix: string): boolean {
  const [firstLegacyNumber] = legacyInquiryNumbers(row.commercialMetadata);
  return isRenumberedRow(
    { inquiryNumber: row.inquiryNumber, renumberedAt: meta(row.commercialMetadata)[SALES_QUOTATION_RENUMBERED_AT_META_KEY], firstLegacyNumber },
    prefix
  );
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function inquiryPrefix(db: Tx | Db): Promise<string> {
  const row = await db.numberSequence.findUnique({ where: { code: INQUIRY_SEQUENCE_CODE }, select: { prefix: true } });
  return (row?.prefix || 'INQ').toUpperCase();
}

/**
 * Splits the rows of one (customer, group key) bucket into quotations: every V1 is its own quotation and
 * each later version joins one V1 (see the header). Pure, so the rules are tested without a database.
 */
export function buildFamilies<T extends { id: string; inquiryNumber: string; versionNo: number | null; supersedesInquiryId?: string | null; commercialMetadata: unknown }>(
  rows: T[]
): { families: Array<{ root: T; rows: T[] }>; unresolved: T[] } {
  if (rows.length === 0) return { families: [], unresolved: [] };
  const byId = new Map(rows.map((row) => [row.id, row]));
  let roots = rows.filter((row) => (row.versionNo ?? 1) <= 1);
  if (roots.length === 0) {
    // No V1 left (deleted): the lowest version stands for the quotation.
    const lowest = rows.reduce((a, b) => ((b.versionNo ?? 1) < (a.versionNo ?? 1) ? b : a));
    roots = [lowest];
  }
  const rootIds = new Set(roots.map((root) => root.id));
  const rootByNumber = new Map<string, T | null>();
  for (const root of roots) {
    for (const number of new Set([firstNumberOf(root), root.inquiryNumber.toUpperCase()])) {
      // Two V1s that show the same number cannot be told apart by number.
      rootByNumber.set(number, rootByNumber.has(number) && rootByNumber.get(number) !== root ? null : root);
    }
  }
  const links = (row: T): string[] => {
    const m = meta(row.commercialMetadata);
    return [m.revisionOfInquiryId, row.supersedesInquiryId, m.previousCurrentInquiryId].filter(
      (id): id is string => typeof id === 'string' && id !== '' && id !== row.id
    );
  };
  const memo = new Map<string, T | null>();
  const resolve = (row: T, seen: Set<string>): T | null => {
    if (rootIds.has(row.id)) return row;
    if (memo.has(row.id)) return memo.get(row.id)!;
    let found: T | null = null;
    for (const number of [firstNumberOf(row), splitVersionedNumber(row.inquiryNumber).first.toUpperCase()]) {
      const root = rootByNumber.get(number);
      if (root) {
        found = root;
        break;
      }
    }
    if (!found) {
      for (const id of links(row)) {
        const parent = byId.get(id);
        if (!parent || seen.has(parent.id)) continue;
        found = resolve(parent, new Set([...seen, row.id]));
        if (found) break;
      }
    }
    if (!found && roots.length === 1) found = roots[0];
    memo.set(row.id, found);
    return found;
  };
  const families = new Map<string, { root: T; rows: T[] }>(roots.map((root) => [root.id, { root, rows: [] as T[] }]));
  const unresolved: T[] = [];
  for (const row of rows) {
    const root = resolve(row, new Set());
    if (root) families.get(root.id)!.rows.push(row);
    else unresolved.push(row);
  }
  return { families: [...families.values()], unresolved };
}

/**
 * (customer, group key) buckets holding a Sales quotation row that still carries an INQ number.
 * Reads only what the bucket and isRenumberedRow need: on a first run every Sales INQ row matches, and
 * loading each one's whole metadata cost seconds and hundreds of MB at ~100k rows.
 * The JSON reads mirror legacyInquiryNumbers (first non-empty string of an array) and the string-only mark.
 */
export async function findRenumberBuckets(db: Db | Tx, prefix: string) {
  const rows = await db.$queryRaw<
    Array<{ inquiryNumber: string; inquiryGroupKey: string | null; customerId: string; renumberedAt: string | null; firstLegacyNumber: string | null }>
  >`
    SELECT "inquiryNumber", "inquiryGroupKey", "customerId",
      CASE WHEN jsonb_typeof("commercialMetadata"::jsonb -> ${SALES_QUOTATION_RENUMBERED_AT_META_KEY}) = 'string'
        THEN "commercialMetadata"::jsonb ->> ${SALES_QUOTATION_RENUMBERED_AT_META_KEY} END AS "renumberedAt",
      jsonb_path_query_first(
        "commercialMetadata"::jsonb,
        ${`strict $.${LEGACY_INQUIRY_NUMBERS_META_KEY}[*] ? (@.type() == "string" && @ like_regex "[^[:space:]]")`}::jsonpath,
        '{}'::jsonb,
        true
      ) #>> '{}' AS "firstLegacyNumber"
    FROM "CommercialInquiry"
    WHERE "commercialMetadata"::jsonb -> 'inquiryProcessSource' = '"CREATED_BY_SALES"'::jsonb
      AND (
        starts_with("inquiryNumber", ${prefix})
        OR (
          jsonb_typeof("commercialMetadata"::jsonb -> 'displayInquiryNumber') = 'string'
          AND starts_with("commercialMetadata"::jsonb ->> 'displayInquiryNumber', ${prefix})
        )
      )
    ORDER BY "createdAt" ASC, id ASC
  `;
  const buckets = new Map<string, { groupKey: string; customerId: string }>();
  for (const row of rows) {
    // A row renumbered earlier that kept its old stored number (a clash) is not looked at again; a row that
    // only inherited the mark from the version it was copied from still is.
    if (isRenumberedRow(row, prefix)) continue;
    const groupKey = row.inquiryGroupKey || row.inquiryNumber;
    buckets.set(`${row.customerId}\u0000${groupKey}`, { groupKey, customerId: row.customerId });
  }
  return [...buckets.values()];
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

interface BatchContext {
  prefix: string;
  counter: { resetPolicy: string; startingNumber: number };
  salesFormat: string;
  kept: Map<string, number>;
  report: RenumberReport;
  dryRun: boolean;
}

/**
 * Writes the new numbers onto rows of one quotation: `firstOld` is the quotation's old first number (null
 * for a quotation that was QUO… from the start), `newFirst` its QUO number.
 */
async function writeNewNumbers(
  tx: Tx,
  rows: FamilyRow[],
  firstOld: string | null,
  newFirst: string,
  familyIds: string[],
  ctx: BatchContext,
  knownFree: Set<string> = new Set()
) {
  const used = new Set<string>();
  const changed: Array<{ from: string; to: string }> = [];
  for (const row of rows) {
    const oldStored = row.inquiryNumber;
    let newStored =
      firstOld && isNumberOrSuffixed(oldStored, firstOld) ? `${newFirst}${oldStored.slice(firstOld.length)}` : versionStoredNumber(newFirst, row.versionNo);
    if (used.has(newStored) || (!knownFree.has(newStored) && !(await numberIsFree(tx, newStored, familyIds)))) {
      // Two rows would share a number (for example a history snapshot): this row keeps its old stored key.
      newStored = oldStored;
      ctx.report.keptOldStoredNumber.push(oldStored);
    }
    used.add(newStored);
    const metadata = meta(row.commercialMetadata);
    const display = typeof metadata.displayInquiryNumber === 'string' ? metadata.displayInquiryNumber.trim() : '';
    if (!display) metadata.displayInquiryNumber = newFirst;
    else if (firstOld && isNumberOrSuffixed(display, firstOld)) metadata.displayInquiryNumber = `${newFirst}${display.slice(firstOld.length)}`;
    // An old-number list this row did not earn itself (copied from another version) is dropped.
    const ownLegacy = isRenumbered(row, ctx.prefix) ? legacyInquiryNumbers(row.commercialMetadata) : [];
    const legacy = [oldStored, ...(firstOld ? [firstOld] : []), ...ownLegacy];
    metadata[LEGACY_INQUIRY_NUMBERS_META_KEY] = [...new Set(legacy.map((v) => v.toUpperCase()))];
    metadata[SALES_QUOTATION_RENUMBERED_AT_META_KEY] = new Date().toISOString();
    // The places naming this row's old number are still to be rewritten (a copied mark says otherwise).
    delete metadata[SALES_QUOTATION_REFERENCES_AT_META_KEY];
    // A group key that named the old first number follows it; a customer-reference key from before fee6b0d stays.
    const groupKey = !row.inquiryGroupKey || (firstOld && row.inquiryGroupKey.toUpperCase() === firstOld.toUpperCase()) ? newFirst : row.inquiryGroupKey;
    await tx.commercialInquiry.update({
      where: { id: row.id },
      // updatedAt is kept: a renumber is not activity, so lists ordered by latest activity do not move.
      data: { inquiryNumber: newStored, inquiryGroupKey: groupKey, commercialMetadata: metadata as Prisma.InputJsonValue, updatedAt: row.updatedAt },
    });
    changed.push({ from: oldStored, to: newStored });
  }
  if (firstOld) {
    // Raw updates keep the path rows' updatedAt (a renumber is not activity on the path).
    await tx.$executeRaw`UPDATE "QuotationFlow" SET "inquiryGroupKey" = ${newFirst} WHERE "inquiryId" = ANY(${familyIds}) AND "inquiryGroupKey" = ${firstOld}`;
    await tx.$executeRaw`UPDATE "QuotationFlowEvent" SET "inquiryGroupKey" = ${newFirst} WHERE "inquiryId" = ANY(${familyIds}) AND "inquiryGroupKey" = ${firstOld}`;
  }
  return changed;
}

/** One quotation whose first version still carries an INQ number: every version becomes QUO…. */
async function renumberFamily(tx: Tx, family: { root: FamilyRow; rows: FamilyRow[] }, ctx: BatchContext) {
  const firstNumber = firstNumberOf(family.root);
  const parsed = parseStandardNumber(firstNumber);
  if (!parsed || parsed.prefix !== ctx.prefix) return;
  const rows = [...family.rows].sort((a, b) => (a.versionNo ?? 1) - (b.versionNo ?? 1) || a.createdAt.getTime() - b.createdAt.getTime());
  const familyIds = rows.map((row) => row.id);
  ctx.report.families += 1;

  // The same serial under QUO when it is free and its year's counter can be moved past it; otherwise a new number.
  let newFirst: string | null = null;
  let keptSerial = false;
  const knownFree = new Set<string>();
  const sameSerial = quotationNumberForLegacy(firstNumber);
  const period = counterPeriod(ctx.counter.resetPolicy, parsed.yy);
  if (sameSerial && period && ctx.salesFormat === SALES_QUOTATION_FORMAT && parsed.digits.length === 5) {
    const candidates = [sameSerial, ...rows.filter((r) => (r.versionNo ?? 1) > 1).map((r) => versionStoredNumber(sameSerial, r.versionNo))];
    const free = await Promise.all(candidates.map((c) => numberIsFree(tx, c, familyIds)));
    if (free.every(Boolean)) {
      newFirst = sameSerial;
      keptSerial = true;
      for (const candidate of candidates) knownFree.add(candidate);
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
  ctx.report.renumbered.push({ from: firstNumber, to: newFirst, versions: rows.length, keptSerial });
  if (ctx.dryRun) return;

  await writeNewNumbers(tx, rows, firstNumber, newFirst, familyIds, ctx, knownFree);
  await appendServerAuditTx(tx, {
    actorId: 'system',
    actorName: 'sales-quotation-renumber',
    entity: 'CommercialInquiry',
    entityId: newFirst,
    action: RENUMBER_AUDIT_ACTION,
    oldValue: { inquiryNumber: firstNumber },
    newValue: { inquiryNumber: newFirst, versions: rows.length, keptSerial },
    message: `Renumbered Sales quotation ${firstNumber} as ${newFirst} (${rows.length} version${rows.length === 1 ? '' : 's'})`,
  });
}

/**
 * A quotation already numbered QUO… with versions an older release numbered INQ… (rolling deploy, see the
 * header): those versions take the quotation's number.
 */
async function renumberLateVersions(tx: Tx, family: { root: FamilyRow; rows: FamilyRow[] }, ctx: BatchContext) {
  const newFirst = firstNumberOf(family.root);
  if (hasPrefix(newFirst, ctx.prefix) || !parseStandardNumber(newFirst)) return;
  const late = family.rows.filter(
    (row) => row.id !== family.root.id && !isRenumbered(row, ctx.prefix) && (hasPrefix(row.inquiryNumber, ctx.prefix) || hasPrefix(displayOf(row), ctx.prefix))
  );
  if (late.length === 0) return;
  const rootLegacy = legacyInquiryNumbers(family.root.commercialMetadata);
  const firstOld = rootLegacy[1] ?? rootLegacy[0] ?? null;
  if (ctx.dryRun) {
    for (const row of late) ctx.report.lateVersions.push({ from: row.inquiryNumber, to: versionStoredNumber(newFirst, row.versionNo) });
    return;
  }
  const changed = await writeNewNumbers(tx, late, firstOld, newFirst, family.rows.map((row) => row.id), ctx);
  ctx.report.lateVersions.push(...changed);
  await appendServerAuditTx(tx, {
    actorId: 'system',
    actorName: 'sales-quotation-renumber',
    entity: 'CommercialInquiry',
    entityId: newFirst,
    action: RENUMBER_AUDIT_ACTION,
    oldValue: { inquiryNumbers: changed.map((c) => c.from) },
    newValue: { inquiryNumbers: changed.map((c) => c.to) },
    message: `Renumbered ${changed.length} later version${changed.length === 1 ? '' : 's'} of Sales quotation ${newFirst}: ${changed.map((c) => `${c.from} as ${c.to}`).join(', ')}`,
  });
}

/** Every quotation of one (customer, group key) bucket, each renumbered on its own. */
async function renumberBucket(tx: Tx, bucket: { groupKey: string; customerId: string }, ctx: BatchContext) {
  const where = { customerId: bucket.customerId, OR: [{ inquiryGroupKey: bucket.groupKey }, { inquiryNumber: bucket.groupKey }] };
  await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE "customerId" = ${bucket.customerId} AND ("inquiryGroupKey" = ${bucket.groupKey} OR "inquiryNumber" = ${bucket.groupKey}) ORDER BY id FOR UPDATE`;
  const rows: FamilyRow[] = await tx.commercialInquiry.findMany({ where, select: FAMILY_SELECT, orderBy: [{ versionNo: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] });
  const { families, unresolved } = buildFamilies(rows);
  for (const row of unresolved) {
    if (isSalesQuotationRecord(row.commercialMetadata) && hasPrefix(row.inquiryNumber, ctx.prefix)) {
      ctx.report.skipped.push({ number: row.inquiryNumber, reason: 'a later version that matches none of the first versions sharing its group key' });
    }
  }
  for (const family of families) {
    if (!isSalesQuotationRecord(family.root.commercialMetadata)) {
      if (family.rows.some((row) => row.id !== family.root.id && isSalesQuotationRecord(row.commercialMetadata) && hasPrefix(row.inquiryNumber, ctx.prefix))) {
        ctx.report.skipped.push({ number: firstNumberOf(family.root), reason: 'first version is not a Sales quotation' });
      }
      continue;
    }
    if (hasPrefix(firstNumberOf(family.root), ctx.prefix)) await renumberFamily(tx, family, ctx);
    else await renumberLateVersions(tx, family, ctx);
  }
}

const RENUMBER_AUDIT_ACTION = 'SALES_QUOTATION_RENUMBERED';

/**
 * Old → new number of every renumbered row whose references are not yet rewritten, rebuilt from the rows
 * themselves (their legacyInquiryNumbers), so a run stopped half way finishes on the next run. The
 * quotation's old first number is mapped only from rows whose shown number did change to the new prefix,
 * and an old number that would map to two new numbers is not mapped at all.
 */
export async function pendingRenumberMap(db: Db, prefix: string): Promise<{ map: Map<string, string>; ids: string[]; ambiguous: string[] }> {
  const rows = await db.commercialInquiry.findMany({
    where: {
      commercialMetadata: { path: [SALES_QUOTATION_RENUMBERED_AT_META_KEY], not: Prisma.AnyNull },
      NOT: { commercialMetadata: { path: [SALES_QUOTATION_REFERENCES_AT_META_KEY], not: Prisma.AnyNull } },
    },
    select: { id: true, inquiryNumber: true, commercialMetadata: true },
    orderBy: { id: 'asc' },
  });
  const map = new Map<string, string>();
  const ambiguous = new Set<string>();
  const put = (oldNumber: string, next: string) => {
    const key = oldNumber.toUpperCase();
    if (ambiguous.has(key) || key === next.toUpperCase()) return;
    const existing = map.get(key);
    if (existing !== undefined && existing !== next) {
      map.delete(key);
      ambiguous.add(key);
      return;
    }
    map.set(key, next);
  };
  for (const row of rows) {
    if (!isRenumbered(row, prefix)) continue;
    const [ownOld, firstOld] = legacyInquiryNumbers(row.commercialMetadata);
    if (ownOld && !hasPrefix(row.inquiryNumber, prefix)) put(ownOld, row.inquiryNumber);
    const shownFirst = firstNumberOf(row);
    if (firstOld && !hasPrefix(shownFirst, prefix)) put(firstOld, shownFirst);
  }
  return { map, ids: rows.map((row) => row.id), ambiguous: [...ambiguous] };
}

function replaceNumbers(text: string | null, pattern: RegExp, map: Map<string, string>): string | null {
  if (!text) return text;
  return text.replace(pattern, (token) => map.get(token.toUpperCase()) ?? token);
}

/**
 * Rewrites what still names an old number, filtered on the actual old numbers: keys by set-based updates
 * per chunk of old numbers, text in pages by id with one statement per page. Safe to run again: replaced
 * text no longer matches.
 */
async function renumberReferences(db: Db, prefix: string, report: RenumberReport) {
  const { map, ids, ambiguous } = await pendingRenumberMap(db, prefix);
  report.ambiguousOldNumbers.push(...ambiguous);
  const pattern = new RegExp(`\\b${escapeRegex(prefix)}\\d{2}-\\d+(?!\\d)`, 'gi');

  for (const chunk of chunks([...map.entries()], OLD_NUMBER_CHUNK)) {
    const olds = chunk.map(([oldNumber]) => oldNumber);
    const news = chunk.map(([, next]) => next);

    // Audit events: only the key the activity tab reads by. What an audit row says stays as it was written,
    // and the renumber's own rows (which name the old number on purpose) are left alone.
    report.references.auditEvents += await db.$executeRaw`
      UPDATE "AuditEvent" AS a SET "entityId" = m.next
      FROM unnest(${olds}::text[], ${news}::text[]) AS m(old, next)
      WHERE a."entityId" = m.old AND a.action <> ${RENUMBER_AUDIT_ACTION}`;

    // Workflow instances keyed by the number.
    report.references.workflowInstances += await db.$executeRaw`
      UPDATE "WorkflowInstance" AS w SET "entityId" = m.next
      FROM unnest(${olds}::text[], ${news}::text[]) AS m(old, next)
      WHERE w."entityId" = m.old`;

    // "Copied from" on other quotations (updatedAt kept: not activity).
    const copied = await db.$queryRaw<Array<{ id: string; commercialMetadata: unknown }>>`
      SELECT id, "commercialMetadata" FROM "CommercialInquiry"
      WHERE upper("commercialMetadata"->>'copiedFromInquiryNumber') = ANY(${olds}::text[])`;
    for (const page of chunks(copied, PAGE_SIZE)) {
      await db.$transaction(
        page.map((row) => {
          const metadata = meta(row.commercialMetadata);
          metadata.copiedFromInquiryNumber = map.get(String(metadata.copiedFromInquiryNumber).toUpperCase()) ?? metadata.copiedFromInquiryNumber;
          return db.$executeRaw`UPDATE "CommercialInquiry" SET "commercialMetadata" = ${JSON.stringify(metadata)}::jsonb WHERE id = ${row.id}`;
        })
      );
      report.references.copiedFrom += page.length;
    }
  }

  // Text that names an old number: one pass over each table for all old numbers, in pages by id. Each row's
  // numbers are taken out with a plain pattern and looked up in the old-number list (a long alternation
  // regex is several times slower).
  const allOlds = [...map.keys()];
  if (allOlds.length > 0) {
    const tokenRegex = `\\m${escapeRegex(prefix)}[0-9]{2}-[0-9]+`;

    // In-app notifications: title, message, link and key.
    let cursor = '';
    for (;;) {
      const rows = await db.$queryRaw<Array<{ id: string; title: string; message: string; link: string | null; entityId: string | null }>>`
        SELECT n.id, n.title, n.message, n.link, n."entityId" FROM "UserNotification" AS n
        WHERE n.id > ${cursor}
          AND (n."entityId" = ANY(${allOlds}::text[]) OR EXISTS (
            SELECT 1 FROM regexp_matches(n.title || ' ' || n.message || ' ' || coalesce(n.link, ''), ${tokenRegex}, 'gi') AS m
            WHERE upper(m[1]) = ANY(${allOlds}::text[])))
        ORDER BY n.id LIMIT ${PAGE_SIZE}`;
      if (rows.length === 0) break;
      cursor = rows[rows.length - 1].id;
      const changed = rows.flatMap((row) => {
        const next = {
          id: row.id,
          title: replaceNumbers(row.title, pattern, map) ?? row.title,
          message: replaceNumbers(row.message, pattern, map) ?? row.message,
          link: replaceNumbers(row.link, pattern, map),
          entityId: row.entityId ? map.get(row.entityId.toUpperCase()) ?? row.entityId : row.entityId,
        };
        const same = next.title === row.title && next.message === row.message && next.link === row.link && next.entityId === row.entityId;
        return same ? [] : [next];
      });
      // One statement per page (a single statement is its own transaction).
      if (changed.length) {
        await db.$executeRaw`
          UPDATE "UserNotification" AS n SET title = v.title, message = v.message, link = v.link, "entityId" = v."entityId"
          FROM unnest(${changed.map((c) => c.id)}::text[], ${changed.map((c) => c.title)}::text[], ${changed.map((c) => c.message)}::text[],
                      ${changed.map((c) => c.link)}::text[], ${changed.map((c) => c.entityId)}::text[]) AS v(id, title, message, link, "entityId")
          WHERE n.id = v.id`;
      }
      report.references.notifications += changed.length;
    }

    // Mails not yet sent (a sent mail stays as it was sent).
    cursor = '';
    for (;;) {
      const rows = await db.$queryRaw<Array<{ id: string; subject: string; bodyText: string; bodyHtml: string | null; entityId: string | null }>>`
        SELECT e.id, e.subject, e."bodyText", e."bodyHtml", e."entityId" FROM "EmailOutbox" AS e
        WHERE e.id > ${cursor} AND e.status::text <> 'SENT'
          AND (e."entityId" = ANY(${allOlds}::text[]) OR EXISTS (
            SELECT 1 FROM regexp_matches(e.subject || ' ' || e."bodyText" || ' ' || coalesce(e."bodyHtml", ''), ${tokenRegex}, 'gi') AS m
            WHERE upper(m[1]) = ANY(${allOlds}::text[])))
        ORDER BY e.id LIMIT ${PAGE_SIZE}`;
      if (rows.length === 0) break;
      cursor = rows[rows.length - 1].id;
      const changed = rows.flatMap((row) => {
        const next = {
          id: row.id,
          subject: replaceNumbers(row.subject, pattern, map) ?? row.subject,
          bodyText: replaceNumbers(row.bodyText, pattern, map) ?? row.bodyText,
          bodyHtml: replaceNumbers(row.bodyHtml, pattern, map),
          entityId: row.entityId ? map.get(row.entityId.toUpperCase()) ?? row.entityId : row.entityId,
        };
        const same = next.subject === row.subject && next.bodyText === row.bodyText && next.bodyHtml === row.bodyHtml && next.entityId === row.entityId;
        return same ? [] : [next];
      });
      // Only a mail still not sent is rewritten, checked again in the statement (the outbox may send meanwhile).
      if (changed.length) {
        await db.$executeRaw`
          UPDATE "EmailOutbox" AS e SET subject = v.subject, "bodyText" = v."bodyText", "bodyHtml" = v."bodyHtml", "entityId" = v."entityId", "updatedAt" = NOW()
          FROM unnest(${changed.map((c) => c.id)}::text[], ${changed.map((c) => c.subject)}::text[], ${changed.map((c) => c.bodyText)}::text[],
                      ${changed.map((c) => c.bodyHtml)}::text[], ${changed.map((c) => c.entityId)}::text[]) AS v(id, subject, "bodyText", "bodyHtml", "entityId")
          WHERE e.id = v.id AND e.status::text <> 'SENT'`;
      }
      report.references.emails += changed.length;
    }
  }

  // Done: the next run does not scan for these numbers again.
  const doneAt = new Date().toISOString();
  for (const page of chunks(ids, 1000)) {
    await db.$executeRaw`
      UPDATE "CommercialInquiry"
      SET "commercialMetadata" = jsonb_set("commercialMetadata"::jsonb, ${'{' + SALES_QUOTATION_REFERENCES_AT_META_KEY + '}'}::text[], to_jsonb(${doneAt}::text))
      WHERE id = ANY(${page}::text[])`;
  }
}

export async function renumberSalesQuotations(options: { dryRun?: boolean } = {}): Promise<RenumberReport> {
  const prisma = requirePrisma();
  const dryRun = options.dryRun === true;
  const report: RenumberReport = {
    dryRun,
    families: 0,
    renumbered: [],
    lateVersions: [],
    skipped: [],
    keptOldStoredNumber: [],
    ambiguousOldNumbers: [],
    references: { auditEvents: 0, notifications: 0, emails: 0, workflowInstances: 0, copiedFrom: 0 },
    timingsMs: { renumber: 0, references: 0 },
  };
  const startedAt = Date.now();
  const prefix = await inquiryPrefix(prisma);
  const buckets = await findRenumberBuckets(prisma, prefix);

  for (const batch of chunks(buckets, BATCH_SIZE)) {
    const run = async (tx: Tx) => {
      if (!dryRun) await ensureSalesQuotationSequenceTx(tx);
      // Hold the shared QUO counter for the batch so no offer or quotation is numbered meanwhile.
      const [counter] = await tx.$queryRaw<Array<{ resetPolicy: string; startingNumber: number }>>`
        SELECT "resetPolicy", "startingNumber" FROM "NumberSequence" WHERE code = ${SALES_QUOTATION_COUNTER_CODE} FOR UPDATE`;
      if (!counter) throw new Error(`Number sequence '${SALES_QUOTATION_COUNTER_CODE}' not found.`);
      const sales = await tx.numberSequence.findUnique({ where: { code: SALES_QUOTATION_SEQUENCE_CODE }, select: { format: true } });
      const ctx: BatchContext = { prefix, counter, salesFormat: sales?.format || SALES_QUOTATION_FORMAT, kept: new Map(), report, dryRun };
      for (const bucket of batch) await renumberBucket(tx, bucket, ctx);
      if (!dryRun) await bumpCounterPast(tx, Number(counter.startingNumber) || 1, ctx.kept);
    };
    await prisma.$transaction(run, { timeout: 300_000, maxWait: 60_000 });
  }
  report.timingsMs.renumber = Date.now() - startedAt;
  const referencesAt = Date.now();
  if (!dryRun) await renumberReferences(prisma, prefix, report);
  report.timingsMs.references = Date.now() - referencesAt;
  return report;
}
