/**
 * Live refresh publisher (feedback item 8): the one place where writes become change notes.
 *
 * It hooks the data layer once (a Prisma query extension installed by getPrisma), so every service that
 * writes a quotation, a line, its Technical Office path, a request, an order or a notification publishes
 * without a line of code in the routes or services. Writes inside an interactive transaction are held until
 * the transaction commits (a rolled-back write publishes nothing, and no page refetches before the commit).
 *
 * Limits, by design:
 * - Raw SQL (`$executeRaw`, `$queryRaw`) bypasses publishing: a service that writes a live model with raw SQL
 *   must publish itself (`liveHub.publish`), or its pages catch the change at their slow resync poll.
 * - A write made through the outer client inside a `$transaction(fn)` callback is not part of that
 *   transaction (Prisma has no nested transactions) but runs in its async context: it is held with the
 *   transaction's changes and dropped if the transaction rolls back (the pages' resync poll catches it).
 * - A `$transaction(fn)` started inside another one is its own transaction: it publishes on its own commit,
 *   whatever the outer one does later.
 * - Work left running after the transaction settled (fire and forget) publishes directly.
 *
 * `describeWrite` is pure: model + operation + arguments + result -> pending changes.
 */

// Namespace import, created lazily: this module is reachable from the browser bundle through
// server/db.ts (some shared services still import it), where node:async_hooks is an empty stub.
// A named import breaks the Vite build and a top-level `new` crashes the page on load.
import * as asyncHooks from 'node:async_hooks';
import type { PrismaClient } from '@prisma/client';
import { liveHub, type LiveHub, type LiveReferenceResolver, type PendingChange } from './liveHub';

const WRITE_OPERATIONS = new Set(['create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'updateManyAndReturn', 'upsert', 'delete', 'deleteMany']);

type Row = Record<string, unknown>;
const INTERNAL = { kind: 'internal' } as const;

function asRows(value: unknown): Row[] {
  if (Array.isArray(value)) return value.filter((v): v is Row => Boolean(v) && typeof v === 'object');
  return value && typeof value === 'object' ? [value as Row] : [];
}

/** String ids of `key` in a where clause: `{ key: 'x' }`, `{ key: { in: [...] } }`, `{ key: { equals: 'x' } }`. */
function whereValues(where: unknown, key: string): string[] {
  if (!where || typeof where !== 'object') return [];
  const v = (where as Row)[key];
  if (typeof v === 'string') return [v];
  if (v && typeof v === 'object') {
    const o = v as Row;
    if (typeof o.equals === 'string') return [o.equals];
    if (Array.isArray(o.in)) return o.in.filter((x): x is string => typeof x === 'string');
  }
  return [];
}

/** Values of `key` on the written rows: the result first, then the data written, then the where clause. */
function valuesOf(key: string, args: Row, result: unknown): string[] {
  const out = new Set<string>();
  for (const row of asRows(result)) if (typeof row[key] === 'string') out.add(row[key] as string);
  for (const row of asRows(args.data)) if (typeof row[key] === 'string') out.add(row[key] as string);
  for (const row of asRows(args.create)) if (typeof row[key] === 'string') out.add(row[key] as string);
  for (const id of whereValues(args.where, key)) out.add(id);
  return [...out];
}

function touches(args: Row, field: string): boolean {
  return asRows(args.data).some((row) => field in row) || asRows(args.update).some((row) => field in row);
}

type Rule = (args: Row, result: unknown, operation: string) => PendingChange[];

const MODEL_RULES: Record<string, Rule> = {
  CommercialInquiry: (args, result, operation) => {
    const ids = valuesOf('id', args, result);
    const replaced = valuesOf('supersedesInquiryId', args, result);
    const kind = operation.startsWith('create') && replaced.length ? 'version' : 'quotation';
    return [{ kind, scope: INTERNAL, inquiryIds: [...ids, ...replaced] }];
  },
  CommercialInquiryLine: (args, result) => [
    { kind: 'line', scope: INTERNAL, inquiryIds: valuesOf('inquiryId', args, result), lineIds: valuesOf('id', args, result), requestIds: valuesOf('technicalOfficeRequestId', args, result) },
  ],
  CommercialInquiryAttachment: (args, result) => [{ kind: 'quotation', scope: INTERNAL, inquiryIds: valuesOf('inquiryId', args, result) }],
  CommercialInquiryLineAttachment: (args, result) => [{ kind: 'line', scope: INTERNAL, lineIds: valuesOf('inquiryLineId', args, result) }],
  V2DrumPlan: (args, result) => [{ kind: 'line', scope: INTERNAL, lineIds: valuesOf('inquiryLineId', args, result) }],
  InquiryLineCableMatch: (args, result) => [{ kind: 'line', scope: INTERNAL, lineIds: valuesOf('inquiryLineId', args, result) }],
  ContainerStudy: (args, result) => [{ kind: 'quotation', scope: INTERNAL, inquiryIds: valuesOf('inquiryId', args, result) }],
  ContainerShipmentGroup: (args, result) => [{ kind: 'quotation', scope: INTERNAL, inquiryIds: valuesOf('inquiryId', args, result) }],
  QuotationFlow: (args, result) => [{ kind: touches(args, 'holderUserId') ? 'assignment' : 'status', scope: INTERNAL, inquiryIds: valuesOf('inquiryId', args, result) }],
  QuotationFlowEvent: (args, result) => [{ kind: 'status', scope: INTERNAL, inquiryIds: valuesOf('inquiryId', args, result) }],
  CommercialQuotation: (args, result) => [{ kind: 'quotation', scope: INTERNAL, inquiryIds: valuesOf('inquiryId', args, result) }],
  TechnicalOfficeRequest: (args, result) => [
    { kind: touches(args, 'assignedToUserId') ? 'assignment' : 'request', scope: INTERNAL, requestIds: valuesOf('id', args, result), inquiryIds: valuesOf('inquiryId', args, result) },
  ],
  TechnicalOfficeRequestEvent: (args, result) => [{ kind: 'request', scope: INTERNAL, requestIds: valuesOf('requestId', args, result) }],
  ApprovedCustomCable: (args, result) => [
    { kind: 'request', scope: INTERNAL, requestIds: valuesOf('technicalOfficeRequestId', args, result), inquiryIds: valuesOf('inquiryId', args, result) },
  ],
  TechnicalClarificationThread: (args, result) => [
    { kind: 'quotation', scope: INTERNAL, inquiryIds: valuesOf('inquiryId', args, result), requestIds: valuesOf('technicalOfficeRequestId', args, result) },
  ],
  TechnicalClarificationMessage: (args, result) => [{ kind: 'quotation', scope: INTERNAL, threadIds: valuesOf('threadId', args, result) }],
  EpcSalesOrder: (args, result) => [{ kind: 'order', scope: INTERNAL, orderIds: valuesOf('id', args, result), inquiryIds: valuesOf('inquiryId', args, result) }],
  SalesOrderRelease: (args, result) => [{ kind: 'order', scope: INTERNAL, orderIds: valuesOf('salesOrderId', args, result) }],
  UserNotification: (args, result, operation) => {
    // A mark-all (updateMany) rings the reader's own bell only, so their other tabs and devices show it read.
    if (operation === 'updateMany') {
      const where = (args.where ?? {}) as Row;
      const ors = Array.isArray(where.OR) ? (where.OR as unknown[]) : [];
      const userIds = [...new Set([where, ...ors].flatMap((w) => whereValues(w, 'userAccountId')))];
      return userIds.length ? [{ kind: 'notification', scope: { kind: 'users', userIds } }] : [];
    }
    if (operation === 'deleteMany') return [];
    const rows = [...asRows(result), ...asRows(args.data)];
    const userIds = [...new Set(rows.map((r) => r.userAccountId).filter((v): v is string => typeof v === 'string'))];
    const roles = [...new Set(rows.filter((r) => !r.userAccountId).map((r) => r.roleCode).filter((v): v is string => typeof v === 'string'))];
    const out: PendingChange[] = [];
    if (userIds.length) out.push({ kind: 'notification', scope: { kind: 'users', userIds } });
    if (roles.length) out.push({ kind: 'notification', scope: { kind: 'roles', roles } });
    return out;
  },
};

export const LIVE_MODELS: readonly string[] = Object.keys(MODEL_RULES);

/** The change notes of one write (empty for reads and for models no page shows live). */
export function describeWrite(model: string | undefined, operation: string, args: unknown, result: unknown): PendingChange[] {
  if (!model || !WRITE_OPERATIONS.has(operation)) return [];
  const rule = MODEL_RULES[model];
  if (!rule) return [];
  // Writes without ids (an updateMany by status) still name the list topic, so lists refresh.
  return rule((args && typeof args === 'object' ? args : {}) as Row, result, operation);
}

/** Changes written inside an interactive transaction wait here until it commits; once it settled, writes publish directly. */
interface TransactionBuffer {
  changes: PendingChange[];
  closed: boolean;
}
let transactionBufferStore: import('node:async_hooks').AsyncLocalStorage<TransactionBuffer> | null = null;
function transactionBuffers() {
  transactionBufferStore ??= new asyncHooks.AsyncLocalStorage<TransactionBuffer>();
  return transactionBufferStore;
}

function emit(hub: LiveHub, changes: PendingChange[]) {
  if (changes.length === 0) return;
  const buffer = transactionBuffers().getStore();
  if (buffer && !buffer.closed) buffer.changes.push(...changes);
  else hub.publish(changes);
}

/** Line / thread references resolved with the plain client, after the commit. */
export function prismaReferenceResolver(client: PrismaClient): LiveReferenceResolver {
  return {
    async inquiriesOfLines(lineIds) {
      const rows = await client.commercialInquiryLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, inquiryId: true } });
      return new Map(rows.map((r) => [r.id, r.inquiryId]));
    },
    async recordsOfThreads(threadIds) {
      const rows = await client.technicalClarificationThread.findMany({
        where: { id: { in: threadIds } },
        select: { id: true, inquiryId: true, technicalOfficeRequestId: true },
      });
      return new Map(rows.map((r) => [r.id, { inquiryId: r.inquiryId, requestId: r.technicalOfficeRequestId }]));
    },
  };
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * Returns the client with live publishing: every write of a live model publishes its change notes, and an
 * interactive `$transaction(fn)` publishes only after it commits. Publishing never fails a write.
 */
export function withLivePublishing(base: PrismaClient, hub: LiveHub = liveHub): PrismaClient {
  hub.setResolver(prismaReferenceResolver(base));
  const handler = async ({ model, operation, args, query }: { model?: string; operation: string; args: unknown; query: (a: unknown) => Promise<unknown> }) => {
    const result = await query(args);
    try {
      emit(hub, describeWrite(model, operation, args, result));
    } catch (err) {
      console.warn('[live] publish skipped', err);
    }
    return result;
  };
  // Hooked on write operations only: reads of live models run without the extension.
  const writeHandlers = Object.fromEntries([...WRITE_OPERATIONS].map((op) => [op, handler]));
  const query = Object.fromEntries(LIVE_MODELS.map((m) => [lowerFirst(m), writeHandlers]));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const extended = (base as any).$extends({ name: 'live-refresh', query }) as PrismaClient;
  const originalTransaction = extended.$transaction.bind(extended) as (...a: unknown[]) => Promise<unknown>;
  const transaction = (arg: unknown, options?: unknown) => {
    if (typeof arg !== 'function') return originalTransaction(arg, options);
    // Every interactive transaction has its own buffer, a nested one included (it commits on its own).
    const buffer: TransactionBuffer = { changes: [], closed: false };
    return transactionBuffers().run(buffer, () => originalTransaction(arg, options)).then(
      (value) => {
        buffer.closed = true;
        hub.publish(buffer.changes);
        return value;
      },
      (err: unknown) => {
        buffer.closed = true;
        buffer.changes = [];
        throw err;
      }
    );
  };
  return new Proxy(extended, {
    get(target, prop) {
      if (prop === '$transaction') return transaction;
      // Client methods run against the real client (it may keep private state the proxy does not have).
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
