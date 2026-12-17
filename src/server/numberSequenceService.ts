import { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import {
  allocateNextCostingDocumentCode,
  COSTING_FORMULA_SEQUENCE_PREFIX,
  COSTING_FX_SEQUENCE_PREFIX,
  COSTING_SCRAP_SEQUENCE_PREFIX,
} from './costingDocumentSequence';
import { appendServerAudit } from './serverAudit';
import type { RequestActor } from './auth';
import {
  isVipInquirySequenceCode,
} from '../domain/vipInquiryNumber';
import {
  isQuotationNumberSpace,
  SALES_QUOTATION_FORMAT,
  SALES_QUOTATION_PREFIX,
  SALES_QUOTATION_SEQUENCE_CODE,
  sequenceCounterCode,
} from '../domain/salesQuotationNumber';
import { randomUUID } from 'crypto';

export const COSTING_WRAPPED_PREFIXES = new Set([
  COSTING_SCRAP_SEQUENCE_PREFIX,
  COSTING_FORMULA_SEQUENCE_PREFIX,
  COSTING_FX_SEQUENCE_PREFIX,
]);

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

export function formatSequenceValue(
  format: string,
  prefix: string,
  serial: number,
  now = new Date(),
  timeZone = 'Africa/Cairo'
): string {
  const parts = calendarParts(now, timeZone);
  const yyyy = parts.year;
  const yy = yyyy.slice(-2);
  const mm = parts.month;
  return format
    .replace(/\{PREFIX\}/gi, prefix)
    .replace(/\{YYYY\}/g, yyyy)
    .replace(/\{YY\}/g, yy)
    .replace(/\{MM\}/g, mm)
    .replace(/\{(#+)\}/g, (_m, hashes: string) => String(serial).padStart(hashes.length, '0'));
}

export const SEQUENCE_COLLISION_STEP_CAP = 10_000;

/**
 * Returns the first formatted serial that `isTaken` says is free, starting at nextSerial.
 * Stops after SEQUENCE_COLLISION_STEP_CAP checks so a full table cannot hang allocation.
 */
export async function resolveUniqueSequenceValue(
  seq: { format: string; prefix: string; nextSerial: number },
  isTaken: (candidate: string) => Promise<boolean>,
  now = new Date(),
  timeZone = 'Africa/Cairo'
): Promise<{ value: string; serial: number }> {
  let serial = seq.nextSerial;
  for (let steps = 0; steps < SEQUENCE_COLLISION_STEP_CAP; steps += 1) {
    const value = formatSequenceValue(seq.format, seq.prefix, serial, now, timeZone);
    if (!(await isTaken(value))) return { value, serial };
    serial += 1;
  }
  throw new Error(
    `Number sequence could not find a free value after ${SEQUENCE_COLLISION_STEP_CAP} steps starting at ${seq.nextSerial}.`
  );
}

async function sequenceValueIsTaken(
  tx: Prisma.TransactionClient,
  key: string,
  candidate: string
): Promise<boolean> {
  if (isVipInquirySequenceCode(key)) {
    const found = await tx.commercialInquiry.findFirst({
      where: { inquiryNumber: candidate },
      select: { id: true },
    });
    return Boolean(found);
  }
  // Item 6: commercial offer numbers and Sales quotation numbers share one QUO number space, so a
  // candidate is free only when neither an offer nor a quotation (Sales or renumbered) carries it.
  if (isQuotationNumberSpace(key)) {
    const [offer, quotation] = await Promise.all([
      tx.commercialQuotation.findFirst({ where: { quotationNumber: candidate }, select: { id: true } }),
      tx.commercialInquiry.findFirst({ where: { inquiryNumber: candidate }, select: { id: true } }),
    ]);
    return Boolean(offer || quotation);
  }
  switch (key) {
    case 'INQ_COMMERCIAL':
    case 'INQ_PORTAL': {
      const found = await tx.commercialInquiry.findFirst({
        where: { inquiryNumber: candidate },
        select: { id: true },
      });
      return Boolean(found);
    }
    case 'CONTAINER_STUDY': {
      const found = await tx.containerStudy.findFirst({
        where: { studyNumber: candidate },
        select: { id: true },
      });
      return Boolean(found);
    }
    case 'SALES_ORDER':
    case 'SO_PORTAL': {
      const found = await tx.epcSalesOrder.findFirst({
        where: { salesOrderNumber: candidate },
        select: { id: true },
      });
      return Boolean(found);
    }
    case 'TCR': {
      const found = await tx.technicalOfficeRequest.findFirst({
        where: { requestNumber: candidate },
        select: { id: true },
      });
      return Boolean(found);
    }
    case 'CUSTOMER_SERVICE_CASE': {
      const found = await tx.customerServiceCase.findFirst({
        where: { caseNumber: candidate },
        select: { id: true },
      });
      return Boolean(found);
    }
    case 'COMMERCIAL_COMMITMENT': {
      const found = await tx.commercialCommitment.findFirst({ where: { commitmentNumber: candidate }, select: { id: true } });
      return Boolean(found);
    }
    case 'SALES_AGREEMENT': {
      const found = await tx.salesAgreement.findFirst({ where: { agreementNumber: candidate }, select: { id: true } });
      return Boolean(found);
    }
    case 'AGREEMENT_RELEASE': {
      const found = await tx.agreementRelease.findFirst({ where: { releaseNumber: candidate }, select: { id: true } });
      return Boolean(found);
    }
    case 'COSTING_CALCULATION': {
      const found = await tx.costingCalculation.findFirst({ where: { calculationNumber: candidate }, select: { id: true } });
      return Boolean(found);
    }
    case 'COSTING_RUN': {
      const found = await tx.costingRun.findFirst({ where: { costingRunNumber: candidate }, select: { id: true } });
      return Boolean(found);
    }
    case 'PRICING_RULE': {
      const found = await tx.commercialPricingRule.findFirst({ where: { ruleCode: candidate }, select: { id: true } });
      return Boolean(found);
    }
    default:
      return false;
  }
}

export async function listNumberSequences(filter?: { moduleId?: string; active?: boolean }) {
  const prisma = requirePrisma();
  return prisma.numberSequence.findMany({
    where: {
      ...(filter?.moduleId ? { moduleId: filter.moduleId } : {}),
      ...(filter?.active != null ? { active: filter.active } : {}),
    },
    orderBy: [{ moduleId: 'asc' }, { code: 'asc' }],
  });
}

export async function upsertNumberSequence(
  input: {
    code: string;
    name: string;
    prefix: string;
    format?: string;
    nextSerial?: number;
    active?: boolean;
    scopeType?: string;
    scopeValue?: string | null;
    resetPolicy?: string;
    periodTimeZone?: string;
    branchCode?: string | null;
    departmentCode?: string | null;
    startingNumber?: number;
    moduleId?: string | null;
    description?: string | null;
    reason?: string;
  },
  actor?: RequestActor
) {
  const prisma = requirePrisma();
  const code = input.code.trim().toUpperCase();
  const prefix = input.prefix.trim().toUpperCase();
  const resetPolicy = normalizeResetPolicy(input.resetPolicy || 'NEVER');
  if (!['NEVER', 'YEARLY', 'MONTHLY'].includes(resetPolicy)) {
    throw Object.assign(new Error('resetPolicy must be NEVER, YEARLY, or MONTHLY.'), { code: 'VALIDATION_FAILED' });
  }
  if (COSTING_WRAPPED_PREFIXES.has(prefix)) {
    throw new Error(
      `Prefix ${prefix} is owned by CostingDocumentSequence. Use allocate with costing codes SC/FM/FX wrappers.`
    );
  }
  const previous = await prisma.numberSequence.findUnique({ where: { code } });
  const row = await prisma.numberSequence.upsert({
    where: { code },
    create: {
      code,
      name: input.name.trim(),
      prefix,
      format: input.format || '{PREFIX}{YY}-{#####}',
      nextSerial: input.nextSerial ?? 1,
      active: input.active ?? true,
      scopeType: input.scopeType || 'GLOBAL',
      scopeValue: input.scopeValue ?? null,
      resetPolicy,
      periodTimeZone: input.periodTimeZone || 'Africa/Cairo',
      branchCode: input.branchCode ?? null,
      departmentCode: input.departmentCode ?? null,
      startingNumber: input.startingNumber ?? 1,
      moduleId: input.moduleId ?? null,
      description: input.description ?? null,
      createdBy: actor?.id || actor?.email || null,
      updatedBy: actor?.id || actor?.email || null,
    },
    update: {
      name: input.name.trim(),
      prefix,
      format: input.format || '{PREFIX}{YY}-{#####}',
      ...(input.nextSerial != null ? { nextSerial: input.nextSerial } : {}),
      ...(input.active != null ? { active: input.active } : {}),
      scopeType: input.scopeType || 'GLOBAL',
      scopeValue: input.scopeValue ?? null,
      resetPolicy,
      periodTimeZone: input.periodTimeZone || 'Africa/Cairo',
      branchCode: input.branchCode ?? null,
      departmentCode: input.departmentCode ?? null,
      ...(input.startingNumber != null ? { startingNumber: input.startingNumber } : {}),
      moduleId: input.moduleId ?? null,
      description: input.description ?? null,
      updatedBy: actor?.id || actor?.email || null,
    },
  });
  if (previous) {
    await prisma.numberSequenceRevision.create({
      data: {
        sequenceCode: row.code,
        reason: input.reason?.trim() || 'Number sequence configuration update',
        changedById: actor?.id || actor?.email || null,
        snapshot: {
          code: row.code,
          name: row.name,
          prefix: row.prefix,
          format: row.format,
          resetPolicy: row.resetPolicy,
          periodTimeZone: row.periodTimeZone,
          startingNumber: row.startingNumber,
          active: row.active,
        },
      },
    });
  }
  await appendServerAudit({
    actorId: actor?.id,
    actorName: actor?.name || actor?.email,
    entity: 'NumberSequence',
    entityId: row.code,
    action: 'UPSERT',
    newValue: { code: row.code, prefix: row.prefix, nextSerial: row.nextSerial, active: row.active },
    message: `Number sequence ${row.code} upserted`,
  });
  return row;
}

/**
 * Concurrency-safe allocate.
 * - Costing SC/FM/FX: delegates to CostingDocumentSequence (no dual cursor).
 * - Other codes: transactional increment on NumberSequence.
 */
export async function allocateNextNumber(
  codeOrPrefix: string,
  actor?: RequestActor,
  now = new Date()
): Promise<{ value: string; code: string; serial: number; source: 'PLATFORM' | 'COSTING' }> {
  const key = codeOrPrefix.trim().toUpperCase();

  if (COSTING_WRAPPED_PREFIXES.has(key)) {
    const value = await allocateNextCostingDocumentCode(key, now);
    await appendServerAudit({
      actorId: actor?.id,
      actorName: actor?.name || actor?.email,
      entity: 'NumberSequence',
      entityId: `COSTING:${key}`,
      action: 'ALLOCATE',
      newValue: { value, source: 'COSTING' },
      message: `Allocated costing sequence ${value}`,
    });
    const serial = Number(value.split('-').pop() || 0);
    return { value, code: `COSTING_${key}`, serial, source: 'COSTING' };
  }

  const prisma = requirePrisma();
  const result = await prisma.$transaction((tx: Prisma.TransactionClient) => allocateNextNumberTx(tx, key, now));

  await appendServerAudit({
    actorId: actor?.id,
    actorName: actor?.name || actor?.email,
    entity: 'NumberSequence',
    entityId: result.code,
    action: 'ALLOCATE',
    newValue: { value: result.value, serial: result.serial, source: 'PLATFORM' },
    message: `Allocated ${result.value}`,
  });

  return result;
}

/**
 * Allocate inside the caller's transaction. Document creation paths must use this
 * variant so a failed insert rolls the counter back and cannot leave a gap.
 */
export async function allocateNextNumberTx(
  tx: Prisma.TransactionClient,
  codeOrPrefix: string,
  now = new Date()
): Promise<{ value: string; code: string; serial: number; source: 'PLATFORM' }> {
  const key = codeOrPrefix.trim().toUpperCase();
  if (COSTING_WRAPPED_PREFIXES.has(key)) {
    throw new Error(`Costing sequence ${key} cannot be allocated through a caller transaction.`);
  }
  if (key === SALES_QUOTATION_SEQUENCE_CODE) await ensureSalesQuotationSequenceTx(tx);
  // A sequence that shares another's counter (QUO_SALES → QUO_COMMERCIAL) locks and advances that counter,
  // so the two never hand out the same serial; its own row gives the name, prefix and format.
  const counterKey = sequenceCounterCode(key);
  const result = await (async () => {
    const locked = await tx.$queryRaw<
      Array<{ code: string; prefix: string; format: string; nextSerial: number; active: boolean; resetPolicy: string; periodTimeZone: string; startingNumber: number }>
    >`
      SELECT code, prefix, format, "nextSerial", active, "resetPolicy", "periodTimeZone", "startingNumber"
      FROM "NumberSequence"
      WHERE code = ${counterKey}
      FOR UPDATE
    `;
    const counterSeq = locked[0];
    if (!counterSeq) {
      throw new Error(`Number sequence '${counterKey}' not found.`);
    }
    const own =
      counterKey === key
        ? counterSeq
        : await tx.numberSequence.findUnique({ where: { code: key }, select: { code: true, prefix: true, format: true, active: true } });
    if (!own) {
      throw new Error(`Number sequence '${key}' not found.`);
    }
    if (!own.active || !counterSeq.active) {
      throw new Error(`Number sequence '${own.active ? counterKey : key}' is inactive.`);
    }
    const seq = { ...counterSeq, code: own.code, prefix: own.prefix, format: own.format };
    const periodKey = sequencePeriodKey(seq.resetPolicy, now, seq.periodTimeZone);
    let nextSerial = Number(seq.nextSerial);
    if (seq.resetPolicy !== 'NEVER') {
      const counter = await tx.numberSequenceCounter.upsert({
        where: { sequenceCode_periodKey: { sequenceCode: counterKey, periodKey } },
        create: { sequenceCode: counterKey, periodKey, nextSerial: Number(seq.startingNumber) || 1 },
        update: {},
      });
      nextSerial = counter.nextSerial;
    }
    const resolved = await resolveUniqueSequenceValue(
      { format: seq.format, prefix: seq.prefix, nextSerial },
      (candidate) => sequenceValueIsTaken(tx, key, candidate),
      now,
      seq.periodTimeZone
    );
    if (seq.resetPolicy === 'NEVER') {
      await tx.numberSequence.update({ where: { code: counterKey }, data: { nextSerial: resolved.serial + 1 } });
    } else {
      await tx.numberSequenceCounter.update({
        where: { sequenceCode_periodKey: { sequenceCode: counterKey, periodKey } },
        data: { nextSerial: resolved.serial + 1 },
      });
    }
    return { value: resolved.value, code: seq.code, serial: resolved.serial, source: 'PLATFORM' as const };
  })();
  return result;
}

/**
 * Item 6: the Sales quotation sequence row (QUO_SALES), created on first use so a database seeded before
 * it existed still numbers Sales quotations. ON CONFLICT keeps two first uses from failing the transaction.
 */
export async function ensureSalesQuotationSequenceTx(tx: Prisma.TransactionClient): Promise<void> {
  // Once the row exists (every call after the first) a read is enough.
  if (await tx.numberSequence.findUnique({ where: { code: SALES_QUOTATION_SEQUENCE_CODE }, select: { id: true } })) return;
  await tx.$executeRaw`
    INSERT INTO "NumberSequence" (id, code, name, prefix, format, "nextSerial", active, "scopeType", "resetPolicy", "periodTimeZone", "startingNumber", "moduleId", description, "createdAt", "updatedAt")
    VALUES (${randomUUID()}, ${SALES_QUOTATION_SEQUENCE_CODE}, 'Sales quotation', ${SALES_QUOTATION_PREFIX}, ${SALES_QUOTATION_FORMAT}, 1, true, 'GLOBAL', 'YEARLY', 'Africa/Cairo', 1, 'INQUIRY_QUOTATION',
      'Numbers of quotations Sales creates (QUO26-00019). Serials come from the QUO_COMMERCIAL counter, so they never match a commercial offer number.', NOW(), NOW())
    ON CONFLICT (code) DO NOTHING
  `;
}

function calendarParts(now: Date, timeZone: string) {
  const values = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = (type: string) => values.find((entry) => entry.type === type)?.value || '';
  return { year: part('year'), month: part('month'), day: part('day') };
}

function normalizeResetPolicy(resetPolicy: string): 'NEVER' | 'YEARLY' | 'MONTHLY' {
  const normalized = resetPolicy.toUpperCase();
  if (normalized === 'YEAR') return 'YEARLY';
  if (normalized === 'MONTH') return 'MONTHLY';
  if (normalized === 'NEVER' || normalized === 'YEARLY' || normalized === 'MONTHLY') return normalized;
  return normalized as 'NEVER' | 'YEARLY' | 'MONTHLY';
}

function sequencePeriodKey(resetPolicy: string, now: Date, timeZone = 'Africa/Cairo'): string {
  const normalized = normalizeResetPolicy(resetPolicy);
  const parts = calendarParts(now, timeZone);
  if (normalized === 'MONTHLY') return `${parts.year}-${parts.month}`;
  if (normalized === 'YEARLY') return parts.year;
  return 'ALL';
}

/**
 * VIP Fast Track inquiry number. VIP uses the same canonical yearly inquiry
 * sequence as Standard; the process tier changes workflow, not numbering.
 *
 * Uniqueness / concurrency:
 *  1. One NumberSequence row per month (INQ_VIP_YYMM), created on first use (P2002-safe).
 *  2. allocateNextNumber locks that row with SELECT ... FOR UPDATE inside a transaction,
 *     so concurrent creates are serialised and never read the same serial.
 *  3. Every candidate is checked against CommercialInquiry.inquiryNumber (skips taken values).
 *  4. CommercialInquiry.inquiryNumber is @unique in the database as the last guard.
 *
 * Throws on failure — VIP never falls back to a random or differently formatted number.
 */
export async function allocateVipInquiryNumber(
  actor?: RequestActor,
  now: Date = new Date()
): Promise<string> {
  return (await allocateNextNumber('INQ_COMMERCIAL', actor, now)).value;
}
