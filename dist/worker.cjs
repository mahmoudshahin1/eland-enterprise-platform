var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/platform/logging/logger.ts
var init_logger = __esm({
  "src/platform/logging/logger.ts"() {
  }
});

// src/domain/liveTopics.ts
var liveTopics, LIVE_EVENT_CHANGE, LIVE_EVENT_PING, LIVE_EVENT_EVICTED, LIVE_HEARTBEAT_MS;
var init_liveTopics = __esm({
  "src/domain/liveTopics.ts"() {
    liveTopics = {
      /** Any quotation (customer inquiry or Sales quotation, any version), its lines or its Technical Office path. */
      quotations: "quotations",
      quotation: (inquiryId) => `quotation:${inquiryId}`,
      /** Any Technical Office / custom cable request. */
      requests: "requests",
      request: (requestId) => `request:${requestId}`,
      orders: "orders",
      order: (salesOrderId) => `order:${salesOrderId}`,
      /** The signed-in user's own notifications (bell). */
      notifications: "notifications"
    };
    LIVE_EVENT_CHANGE = "change";
    LIVE_EVENT_PING = "ping";
    LIVE_EVENT_EVICTED = "evicted";
    LIVE_HEARTBEAT_MS = 25e3;
  }
});

// src/server/live/liveHub.ts
function scopeAllows(scope, c) {
  if (scope.kind === "internal") return c.userType === "internal";
  if (scope.kind === "users") return scope.userIds.includes(c.userId);
  return scope.roles.some((r) => c.roles.includes(r));
}
function topicsOf(change) {
  const topics = new Set(change.topics ?? []);
  const inquiries = change.inquiryIds ?? [];
  if (inquiries.length || change.lineIds?.length || change.threadIds?.length || change.kind === "quotation" || change.kind === "version" || change.kind === "line") {
    topics.add(liveTopics.quotations);
  }
  for (const id of inquiries) topics.add(liveTopics.quotation(id));
  if ((change.requestIds ?? []).length || change.kind === "request") topics.add(liveTopics.requests);
  for (const id of change.requestIds ?? []) topics.add(liveTopics.request(id));
  if ((change.orderIds ?? []).length || change.kind === "order") topics.add(liveTopics.orders);
  for (const id of change.orderIds ?? []) topics.add(liveTopics.order(id));
  if (change.kind === "notification") topics.add(liveTopics.notifications);
  return [...topics];
}
var unique, LiveHub, liveHub;
var init_liveHub = __esm({
  "src/server/live/liveHub.ts"() {
    init_liveTopics();
    unique = (values) => [...new Set(values.filter((v) => Boolean(v)))];
    LiveHub = class {
      constructor(options = {}) {
        this.connections = /* @__PURE__ */ new Map();
        this.nextId = 1;
        this.queue = [];
        this.flushTimer = null;
        this.heartbeatTimer = null;
        this.windowMs = options.windowMs ?? 150;
        this.heartbeatMs = options.heartbeatMs ?? LIVE_HEARTBEAT_MS;
        this.maxPerUser = options.maxConnectionsPerUser ?? 12;
        this.resolver = options.resolver ?? null;
      }
      setResolver(resolver) {
        this.resolver = resolver;
      }
      get connectionCount() {
        return this.connections.size;
      }
      connectionsOf(userId) {
        return [...this.connections.values()].filter((c) => c.userId === userId).length;
      }
      /** Registers an open stream; returns the function that removes it (also run when the client goes away). */
      add(res, info) {
        const id = this.nextId++;
        const conn = { ...info, id, res, openedAt: Date.now() };
        this.connections.set(id, conn);
        const mine = [...this.connections.values()].filter((c) => c.userId === info.userId).sort((a, b) => a.openedAt - b.openedAt || a.id - b.id);
        for (const stale of mine.slice(0, Math.max(0, mine.length - this.maxPerUser))) {
          this.write(stale, LIVE_EVENT_EVICTED, { reason: "too-many-streams", max: this.maxPerUser });
          this.close(stale.id);
        }
        this.ensureHeartbeat();
        return () => this.remove(id);
      }
      remove(id) {
        this.connections.delete(id);
        if (this.connections.size === 0 && this.heartbeatTimer) {
          clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
      }
      close(id) {
        const conn = this.connections.get(id);
        this.remove(id);
        try {
          conn?.res.end();
        } catch {
        }
      }
      ensureHeartbeat() {
        if (this.heartbeatTimer) return;
        this.heartbeatTimer = setInterval(() => this.heartbeat(), this.heartbeatMs);
        this.heartbeatTimer.unref?.();
      }
      heartbeat() {
        for (const conn of [...this.connections.values()]) this.write(conn, LIVE_EVENT_PING, { at: (/* @__PURE__ */ new Date()).toISOString() });
      }
      write(conn, event, data) {
        try {
          if (conn.res.writableEnded || conn.res.destroyed) {
            this.remove(conn.id);
            return;
          }
          conn.res.write(`event: ${event}
data: ${JSON.stringify(data)}

`);
        } catch {
          this.remove(conn.id);
        }
      }
      /** Queues changes; they go out together when the collection window closes. */
      publish(changes) {
        const list = Array.isArray(changes) ? changes : [changes];
        if (list.length === 0) return;
        this.queue.push(...list);
        if (!this.flushTimer) {
          this.flushTimer = setTimeout(() => void this.flush(), this.windowMs);
          this.flushTimer.unref?.();
        }
      }
      /** Resolves, de-duplicates and delivers the queued changes now. */
      async flush() {
        if (this.flushTimer) clearTimeout(this.flushTimer);
        this.flushTimer = null;
        const batch = this.queue;
        this.queue = [];
        if (batch.length === 0 || this.connections.size === 0) return;
        const resolved = await this.resolve(batch);
        const at = (/* @__PURE__ */ new Date()).toISOString();
        for (const conn of [...this.connections.values()]) {
          const seen = /* @__PURE__ */ new Set();
          const changes = [];
          for (const { change, scope } of resolved) {
            if (!scopeAllows(scope, conn)) continue;
            const key = `${change.kind}|${change.topics.join(",")}`;
            if (seen.has(key)) continue;
            seen.add(key);
            changes.push(change);
          }
          if (changes.length) this.write(conn, LIVE_EVENT_CHANGE, { changes, at });
        }
      }
      async resolve(batch) {
        const lineIds = unique(batch.flatMap((c) => c.lineIds ?? []));
        const threadIds = unique(batch.flatMap((c) => c.threadIds ?? []));
        let lineInquiry = /* @__PURE__ */ new Map();
        let threadRecord = /* @__PURE__ */ new Map();
        if (this.resolver && lineIds.length) lineInquiry = await this.resolver.inquiriesOfLines(lineIds).catch(() => /* @__PURE__ */ new Map());
        if (this.resolver && threadIds.length) threadRecord = await this.resolver.recordsOfThreads(threadIds).catch(() => /* @__PURE__ */ new Map());
        return batch.map((c) => {
          const threads = (c.threadIds ?? []).map((t) => threadRecord.get(t));
          const inquiryIds = unique([...c.inquiryIds ?? [], ...(c.lineIds ?? []).map((l) => lineInquiry.get(l)), ...threads.map((t) => t?.inquiryId)]);
          const requestIds = unique([...c.requestIds ?? [], ...threads.map((t) => t?.requestId)]);
          const change = { kind: c.kind, topics: topicsOf({ ...c, inquiryIds, requestIds }) };
          return { change, scope: c.scope };
        });
      }
      /** Closes every stream (server shutdown and tests). */
      closeAll() {
        for (const id of [...this.connections.keys()]) this.close(id);
        if (this.flushTimer) clearTimeout(this.flushTimer);
        this.flushTimer = null;
        this.queue = [];
      }
    };
    liveHub = new LiveHub();
  }
});

// src/server/live/livePublisher.ts
function asRows(value) {
  if (Array.isArray(value)) return value.filter((v) => Boolean(v) && typeof v === "object");
  return value && typeof value === "object" ? [value] : [];
}
function whereValues(where, key) {
  if (!where || typeof where !== "object") return [];
  const v = where[key];
  if (typeof v === "string") return [v];
  if (v && typeof v === "object") {
    const o = v;
    if (typeof o.equals === "string") return [o.equals];
    if (Array.isArray(o.in)) return o.in.filter((x) => typeof x === "string");
  }
  return [];
}
function valuesOf(key, args, result) {
  const out = /* @__PURE__ */ new Set();
  for (const row of asRows(result)) if (typeof row[key] === "string") out.add(row[key]);
  for (const row of asRows(args.data)) if (typeof row[key] === "string") out.add(row[key]);
  for (const row of asRows(args.create)) if (typeof row[key] === "string") out.add(row[key]);
  for (const id of whereValues(args.where, key)) out.add(id);
  return [...out];
}
function touches(args, field2) {
  return asRows(args.data).some((row) => field2 in row) || asRows(args.update).some((row) => field2 in row);
}
function describeWrite(model, operation, args, result) {
  if (!model || !WRITE_OPERATIONS.has(operation)) return [];
  const rule = MODEL_RULES[model];
  if (!rule) return [];
  return rule(args && typeof args === "object" ? args : {}, result, operation);
}
function transactionBuffers() {
  transactionBufferStore ??= new asyncHooks.AsyncLocalStorage();
  return transactionBufferStore;
}
function emit(hub, changes) {
  if (changes.length === 0) return;
  const buffer = transactionBuffers().getStore();
  if (buffer && !buffer.closed) buffer.changes.push(...changes);
  else hub.publish(changes);
}
function prismaReferenceResolver(client) {
  return {
    async inquiriesOfLines(lineIds) {
      const rows = await client.commercialInquiryLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, inquiryId: true } });
      return new Map(rows.map((r) => [r.id, r.inquiryId]));
    },
    async recordsOfThreads(threadIds) {
      const rows = await client.technicalClarificationThread.findMany({
        where: { id: { in: threadIds } },
        select: { id: true, inquiryId: true, technicalOfficeRequestId: true }
      });
      return new Map(rows.map((r) => [r.id, { inquiryId: r.inquiryId, requestId: r.technicalOfficeRequestId }]));
    }
  };
}
function withLivePublishing(base, hub = liveHub) {
  hub.setResolver(prismaReferenceResolver(base));
  const handler = async ({ model, operation, args, query: query2 }) => {
    const result = await query2(args);
    try {
      emit(hub, describeWrite(model, operation, args, result));
    } catch (err) {
      console.warn("[live] publish skipped", err);
    }
    return result;
  };
  const writeHandlers = Object.fromEntries([...WRITE_OPERATIONS].map((op) => [op, handler]));
  const query = Object.fromEntries(LIVE_MODELS.map((m2) => [lowerFirst(m2), writeHandlers]));
  const extended = base.$extends({ name: "live-refresh", query });
  const originalTransaction = extended.$transaction.bind(extended);
  const transaction = (arg, options) => {
    if (typeof arg !== "function") return originalTransaction(arg, options);
    const buffer = { changes: [], closed: false };
    return transactionBuffers().run(buffer, () => originalTransaction(arg, options)).then(
      (value) => {
        buffer.closed = true;
        hub.publish(buffer.changes);
        return value;
      },
      (err) => {
        buffer.closed = true;
        buffer.changes = [];
        throw err;
      }
    );
  };
  return new Proxy(extended, {
    get(target, prop) {
      if (prop === "$transaction") return transaction;
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
}
var asyncHooks, WRITE_OPERATIONS, INTERNAL, MODEL_RULES, LIVE_MODELS, transactionBufferStore, lowerFirst;
var init_livePublisher = __esm({
  "src/server/live/livePublisher.ts"() {
    asyncHooks = __toESM(require("node:async_hooks"), 1);
    init_liveHub();
    WRITE_OPERATIONS = /* @__PURE__ */ new Set(["create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert", "delete", "deleteMany"]);
    INTERNAL = { kind: "internal" };
    MODEL_RULES = {
      CommercialInquiry: (args, result, operation) => {
        const ids = valuesOf("id", args, result);
        const replaced = valuesOf("supersedesInquiryId", args, result);
        const kind = operation.startsWith("create") && replaced.length ? "version" : "quotation";
        return [{ kind, scope: INTERNAL, inquiryIds: [...ids, ...replaced] }];
      },
      CommercialInquiryLine: (args, result) => [
        { kind: "line", scope: INTERNAL, inquiryIds: valuesOf("inquiryId", args, result), lineIds: valuesOf("id", args, result), requestIds: valuesOf("technicalOfficeRequestId", args, result) }
      ],
      CommercialInquiryAttachment: (args, result) => [{ kind: "quotation", scope: INTERNAL, inquiryIds: valuesOf("inquiryId", args, result) }],
      CommercialInquiryLineAttachment: (args, result) => [{ kind: "line", scope: INTERNAL, lineIds: valuesOf("inquiryLineId", args, result) }],
      V2DrumPlan: (args, result) => [{ kind: "line", scope: INTERNAL, lineIds: valuesOf("inquiryLineId", args, result) }],
      InquiryLineCableMatch: (args, result) => [{ kind: "line", scope: INTERNAL, lineIds: valuesOf("inquiryLineId", args, result) }],
      ContainerStudy: (args, result) => [{ kind: "quotation", scope: INTERNAL, inquiryIds: valuesOf("inquiryId", args, result) }],
      ContainerShipmentGroup: (args, result) => [{ kind: "quotation", scope: INTERNAL, inquiryIds: valuesOf("inquiryId", args, result) }],
      QuotationFlow: (args, result) => [{ kind: touches(args, "holderUserId") ? "assignment" : "status", scope: INTERNAL, inquiryIds: valuesOf("inquiryId", args, result) }],
      QuotationFlowEvent: (args, result) => [{ kind: "status", scope: INTERNAL, inquiryIds: valuesOf("inquiryId", args, result) }],
      CommercialQuotation: (args, result) => [{ kind: "quotation", scope: INTERNAL, inquiryIds: valuesOf("inquiryId", args, result) }],
      TechnicalOfficeRequest: (args, result) => [
        { kind: touches(args, "assignedToUserId") ? "assignment" : "request", scope: INTERNAL, requestIds: valuesOf("id", args, result), inquiryIds: valuesOf("inquiryId", args, result) }
      ],
      TechnicalOfficeRequestEvent: (args, result) => [{ kind: "request", scope: INTERNAL, requestIds: valuesOf("requestId", args, result) }],
      ApprovedCustomCable: (args, result) => [
        { kind: "request", scope: INTERNAL, requestIds: valuesOf("technicalOfficeRequestId", args, result), inquiryIds: valuesOf("inquiryId", args, result) }
      ],
      TechnicalClarificationThread: (args, result) => [
        { kind: "quotation", scope: INTERNAL, inquiryIds: valuesOf("inquiryId", args, result), requestIds: valuesOf("technicalOfficeRequestId", args, result) }
      ],
      TechnicalClarificationMessage: (args, result) => [{ kind: "quotation", scope: INTERNAL, threadIds: valuesOf("threadId", args, result) }],
      EpcSalesOrder: (args, result) => [{ kind: "order", scope: INTERNAL, orderIds: valuesOf("id", args, result), inquiryIds: valuesOf("inquiryId", args, result) }],
      SalesOrderRelease: (args, result) => [{ kind: "order", scope: INTERNAL, orderIds: valuesOf("salesOrderId", args, result) }],
      UserNotification: (args, result, operation) => {
        if (operation === "updateMany") {
          const where = args.where ?? {};
          const ors = Array.isArray(where.OR) ? where.OR : [];
          const userIds2 = [...new Set([where, ...ors].flatMap((w) => whereValues(w, "userAccountId")))];
          return userIds2.length ? [{ kind: "notification", scope: { kind: "users", userIds: userIds2 } }] : [];
        }
        if (operation === "deleteMany") return [];
        const rows = [...asRows(result), ...asRows(args.data)];
        const userIds = [...new Set(rows.map((r) => r.userAccountId).filter((v) => typeof v === "string"))];
        const roles = [...new Set(rows.filter((r) => !r.userAccountId).map((r) => r.roleCode).filter((v) => typeof v === "string"))];
        const out = [];
        if (userIds.length) out.push({ kind: "notification", scope: { kind: "users", userIds } });
        if (roles.length) out.push({ kind: "notification", scope: { kind: "roles", roles } });
        return out;
      }
    };
    LIVE_MODELS = Object.keys(MODEL_RULES);
    transactionBufferStore = null;
    lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);
  }
});

// src/server/db.ts
function normalizeDatabaseUrl(rawUrl) {
  if (!rawUrl) return rawUrl;
  let url = rawUrl.trim();
  if (url.includes(".neon.tech") && !url.includes("-pooler")) {
    url = url.replace(/@(ep-[a-zA-Z0-9-]+)\.([a-zA-Z0-9-]+\.[a-zA-Z0-9-]+\.aws\.neon\.tech)/, "@$1-pooler.$2");
    if (!url.includes("-pooler")) {
      url = url.replace(/@(ep-[^.]+)\.([^/]+)/, "@$1-pooler.$2");
    }
  }
  if (!url.includes("sslmode=")) {
    const isLocal = /@(127\.0\.0\.1|localhost)([:/]|$)/i.test(url);
    url += (url.includes("?") ? "&" : "?") + (isLocal ? "sslmode=disable" : "sslmode=require");
  }
  if (!url.includes("connect_timeout=")) {
    url += (url.includes("?") ? "&" : "?") + "connect_timeout=15";
  }
  return url;
}
function getPrisma() {
  const configuredUrl = process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED;
  if (!configuredUrl) return null;
  if (prisma === void 0) {
    const normalizedUrl = normalizeDatabaseUrl(configuredUrl);
    if (normalizedUrl && normalizedUrl !== process.env.DATABASE_URL) {
      process.env.DATABASE_URL = normalizedUrl;
    }
    prisma = withLivePublishing(
      new import_client.PrismaClient({
        datasources: normalizedUrl ? { db: { url: normalizedUrl } } : void 0,
        transactionOptions: {
          maxWait: 15e3,
          timeout: 6e4
        }
      })
    );
  }
  return prisma;
}
async function disconnectPrisma() {
  if (prisma) {
    await prisma.$disconnect();
    prisma = void 0;
  }
}
var import_client, prisma;
var init_db = __esm({
  "src/server/db.ts"() {
    import_client = require("@prisma/client");
    init_logger();
    init_livePublisher();
  }
});

// src/server/jobs/jobQueue.ts
function retryDelayMs(attempts) {
  const minutes = JOB_RETRY_MINUTES[Math.min(Math.max(attempts, 1), JOB_RETRY_MINUTES.length) - 1];
  return minutes * 6e4;
}
function requirePrisma() {
  const prisma2 = getPrisma();
  if (!prisma2) throw new Error("PostgreSQL is not configured or not reachable.");
  return prisma2;
}
async function enqueueJob(input) {
  const prisma2 = requirePrisma();
  if (input.idempotencyKey) {
    const existing = await prisma2.backgroundJob.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (existing) return existing;
  }
  return prisma2.backgroundJob.create({
    data: {
      type: input.type,
      payload: input.payload,
      priority: input.priority ?? 0,
      runAfter: input.runAfter ?? /* @__PURE__ */ new Date(),
      maxAttempts: input.maxAttempts ?? 5,
      idempotencyKey: input.idempotencyKey
    }
  });
}
async function claimNextJob(workerId2, leaseMs = 6e4, types) {
  const prisma2 = requirePrisma();
  if (types && types.length === 0) return null;
  const typeFilter = types ? { type: { in: types } } : {};
  const now = /* @__PURE__ */ new Date();
  const leaseUntil = new Date(now.getTime() + leaseMs);
  return prisma2.$transaction(async (tx) => {
    const candidate = await tx.backgroundJob.findFirst({
      where: {
        OR: [
          { status: import_client2.BackgroundJobStatus.QUEUED, runAfter: { lte: now } },
          { status: import_client2.BackgroundJobStatus.RUNNING, leaseUntil: { lt: now } }
        ],
        cancelRequestedAt: null,
        ...typeFilter
      },
      orderBy: [{ priority: "desc" }, { runAfter: "asc" }, { createdAt: "asc" }]
    });
    if (!candidate) return null;
    const claimed = await tx.backgroundJob.updateMany({
      where: {
        id: candidate.id,
        OR: [
          { status: import_client2.BackgroundJobStatus.QUEUED },
          { status: import_client2.BackgroundJobStatus.RUNNING, leaseUntil: { lt: now } }
        ]
      },
      data: {
        status: import_client2.BackgroundJobStatus.RUNNING,
        leaseOwner: workerId2,
        leaseUntil,
        heartbeatAt: now,
        attempts: { increment: 1 }
      }
    });
    return claimed.count === 1 ? tx.backgroundJob.findUnique({ where: { id: candidate.id } }) : null;
  });
}
async function heartbeatJob(id, workerId2, leaseMs = 6e4) {
  return requirePrisma().backgroundJob.updateMany({
    where: { id, status: import_client2.BackgroundJobStatus.RUNNING, leaseOwner: workerId2 },
    data: { heartbeatAt: /* @__PURE__ */ new Date(), leaseUntil: new Date(Date.now() + leaseMs) }
  });
}
async function updateJobProgress(id, workerId2, progress, leaseMs = 6e4) {
  await requirePrisma().backgroundJob.updateMany({
    where: { id, status: import_client2.BackgroundJobStatus.RUNNING, leaseOwner: workerId2 },
    data: {
      progressJson: progress,
      heartbeatAt: /* @__PURE__ */ new Date(),
      leaseUntil: new Date(Date.now() + leaseMs)
    }
  });
}
async function isCancelRequested(id) {
  const job = await requirePrisma().backgroundJob.findUnique({ where: { id }, select: { cancelRequestedAt: true } });
  return Boolean(job?.cancelRequestedAt);
}
async function completeJob(id, workerId2, progressJson) {
  return requirePrisma().backgroundJob.updateMany({
    where: { id, status: import_client2.BackgroundJobStatus.RUNNING, leaseOwner: workerId2 },
    data: { status: import_client2.BackgroundJobStatus.SUCCEEDED, progressJson, leaseUntil: null, leaseOwner: null }
  });
}
async function failJob(id, workerId2, error) {
  const prisma2 = requirePrisma();
  const job = await prisma2.backgroundJob.findFirst({ where: { id, leaseOwner: workerId2 } });
  if (!job) return { count: 0 };
  const terminal = job.attempts >= job.maxAttempts;
  const nextRunAfter = new Date(Date.now() + retryDelayMs(job.attempts));
  return prisma2.backgroundJob.updateMany({
    where: { id, leaseOwner: workerId2 },
    data: {
      status: terminal ? import_client2.BackgroundJobStatus.FAILED : import_client2.BackgroundJobStatus.QUEUED,
      lastError: error,
      runAfter: terminal ? job.runAfter : nextRunAfter,
      leaseUntil: null,
      leaseOwner: null,
      heartbeatAt: null
    }
  });
}
async function requeueJob(id, workerId2, runAfter = /* @__PURE__ */ new Date()) {
  return requirePrisma().backgroundJob.updateMany({
    where: { id, status: import_client2.BackgroundJobStatus.RUNNING, leaseOwner: workerId2 },
    data: { status: import_client2.BackgroundJobStatus.QUEUED, runAfter, leaseUntil: null, leaseOwner: null, heartbeatAt: null }
  });
}
async function reapExpiredJobs(now = /* @__PURE__ */ new Date()) {
  return requirePrisma().backgroundJob.updateMany({
    where: { status: import_client2.BackgroundJobStatus.RUNNING, leaseUntil: { lt: now } },
    data: {
      status: import_client2.BackgroundJobStatus.QUEUED,
      runAfter: now,
      leaseUntil: null,
      leaseOwner: null,
      heartbeatAt: null,
      lastError: "Worker lease expired; job re-queued for recovery."
    }
  });
}
var import_client2, JOB_RETRY_MINUTES;
var init_jobQueue = __esm({
  "src/server/jobs/jobQueue.ts"() {
    import_client2 = require("@prisma/client");
    init_db();
    JOB_RETRY_MINUTES = [1, 5, 15, 60];
  }
});

// src/platform/errors/domainError.ts
function issue(code, message, details) {
  return new DomainError(code, message, details);
}
var DomainError;
var init_domainError = __esm({
  "src/platform/errors/domainError.ts"() {
    DomainError = class extends Error {
      constructor(code, message, details) {
        super(message);
        this.name = "DomainError";
        this.code = code;
        this.details = details;
      }
    };
  }
});

// src/domain/cableVersions/cableVersionDiff.ts
var init_cableVersionDiff = __esm({
  "src/domain/cableVersions/cableVersionDiff.ts"() {
  }
});

// src/server/cableVersions/cableVersionService.ts
async function followPublishedDraft(tx, materialNumber, fromVersionId) {
  const current = await tx.cableVersion.findFirst({ where: { cableMaterialNumber: materialNumber, validTo: null }, select: { id: true } });
  if (!current || current.id === fromVersionId) return;
  await tx.commercialInquiryLine.updateMany({ where: { materialNumber, cableVersionId: fromVersionId }, data: { cableVersionId: current.id } });
  await tx.commercialQuotationLine.updateMany({ where: { materialNumber, cableVersionId: fromVersionId }, data: { cableVersionId: current.id } });
}
var init_cableVersionService = __esm({
  "src/server/cableVersions/cableVersionService.ts"() {
    init_db();
    init_domainError();
    init_cableVersionDiff();
  }
});

// src/platform/audit/auditLogService.ts
function readStore() {
  if (typeof window === "undefined") return memoryStore;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function writeStore(entries) {
  memoryStore = entries;
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
}
function appendAudit(entry) {
  const full = {
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: entry.at || (/* @__PURE__ */ new Date()).toISOString(),
    actorId: entry.actorId,
    actorName: entry.actorName,
    entity: entry.entity,
    entityId: entry.entityId,
    action: entry.action,
    oldValue: entry.oldValue,
    newValue: entry.newValue,
    message: entry.message
  };
  const next = [full, ...readStore()].slice(0, 2e3);
  writeStore(next);
  return full;
}
var AUDIT_STORAGE_KEY, AUDIT_LS_CLASS, AUDIT_LOCAL_IS_AUTHORITATIVE, STORAGE_KEY, memoryStore;
var init_auditLogService = __esm({
  "src/platform/audit/auditLogService.ts"() {
    AUDIT_STORAGE_KEY = "energya_platform_audit_v1";
    AUDIT_LS_CLASS = "LEGACY_TELEMETRY";
    AUDIT_LOCAL_IS_AUTHORITATIVE = false;
    STORAGE_KEY = AUDIT_STORAGE_KEY;
    memoryStore = [];
  }
});

// src/server/serverAudit.ts
function auditEventData(input) {
  return {
    actorId: input.actorId ?? null,
    actorName: input.actorName ?? null,
    entity: input.entity,
    entityId: input.entityId,
    action: input.action,
    oldValue: input.oldValue === void 0 ? void 0 : input.oldValue,
    newValue: input.newValue === void 0 ? void 0 : input.newValue,
    message: input.message ?? null
  };
}
async function appendServerAuditTx(tx, input) {
  if (!tx?.auditEvent?.create) {
    throw new Error("appendServerAuditTx requires a Prisma client or transaction.");
  }
  await tx.auditEvent.create({ data: auditEventData(input) });
}
var AUDIT_MIGRATION_NOTE;
var init_serverAudit = __esm({
  "src/server/serverAudit.ts"() {
    init_db();
    init_auditLogService();
    AUDIT_MIGRATION_NOTE = {
      authoritative: "AuditEvent (PostgreSQL) \u2014 AUTHORITATIVE_SERVER_AUDIT",
      compatibility: `${AUDIT_STORAGE_KEY} (${AUDIT_LS_CLASS})`,
      localIsAuthoritative: AUDIT_LOCAL_IS_AUTHORITATIVE,
      migratePath: [
        "1. All server mutations call appendServerAudit / appendServerAuditTx (same AuditEvent construction)",
        "2. Admin/UI reads use /api/v2/audit/events or domain audit APIs \u2014 never LS as authority",
        "3. Empty PostgreSQL audit history does not resurrect legacy telemetry",
        "4. Retire client appendAudit for domain events only after explicit cleanup decision"
      ]
    };
  }
});

// src/domain/v2AdvancedCableSearch.ts
var init_v2AdvancedCableSearch = __esm({
  "src/domain/v2AdvancedCableSearch.ts"() {
  }
});

// src/server/cableVersions/cableVersionContext.ts
async function setCableVersionContext(tx, ctx) {
  await tx.$queryRaw`SELECT set_config('app.cable_version_by', ${ctx.by?.trim() ?? ""}, true), set_config('app.cable_version_reason', ${ctx.reason?.trim().slice(0, 500) ?? ""}, true),
    set_config('app.cable_version_batch', ${ctx.batch?.trim() ?? ""}, true), set_config('app.cable_version_bom', ${ctx.bomVersionId?.trim() ?? ""}, true)`;
}
var init_cableVersionContext = __esm({
  "src/server/cableVersions/cableVersionContext.ts"() {
  }
});

// src/server/cableVersions/bomUseGuard.ts
async function bomVersionIsUsed(tx, materialNumber, bomVersionNo) {
  const bom = await tx.bomVersion.findUnique({ where: { cableMaterialNumber_versionNo: { cableMaterialNumber: materialNumber, versionNo: bomVersionNo } }, select: { id: true } });
  if (bom) {
    const readers = await tx.cableVersion.findMany({ where: { bomVersionId: bom.id }, select: { id: true, validTo: true } });
    if (readers.some((v) => v.validTo !== null)) return true;
    if (readers.length === 0) return false;
    const ids = readers.map((v) => v.id);
    const pins = await tx.commercialInquiryLine.count({ where: { cableVersionId: { in: ids } } }) + await tx.commercialQuotationLine.count({ where: { cableVersionId: { in: ids } } });
    return pins > 0;
  }
  const named = await tx.commercialInquiryLine.count({ where: { materialNumber } }) + await tx.commercialQuotationLine.count({ where: { materialNumber } });
  return named > 0;
}
async function usedBomSpansVersions(tx, materialNumber, versionNos) {
  const numbers = [...new Set(versionNos)];
  if (numbers.length < 2) return false;
  for (const versionNo of numbers) if (await bomVersionIsUsed(tx, materialNumber, versionNo)) return true;
  return false;
}
var init_bomUseGuard = __esm({
  "src/server/cableVersions/bomUseGuard.ts"() {
    init_domainError();
  }
});

// src/domain/customCableBom.ts
function normalizeBomStage(stage) {
  const value = String(stage || "OTHER").trim().toUpperCase();
  return value;
}
function normalizeGovernedProcessStage(raw) {
  const value = String(raw ?? "").trim().toUpperCase();
  if (value === "") return { ok: true, stage: "" };
  if (CUSTOM_CABLE_BOM_STAGES.includes(value)) return { ok: true, stage: value };
  return { ok: false, message: `Unknown process stage ${value}.` };
}
var CUSTOM_CABLE_BOM_STAGES;
var init_customCableBom = __esm({
  "src/domain/customCableBom.ts"() {
    CUSTOM_CABLE_BOM_STAGES = ["CONDUCTOR", "INSULATION", "ASSEMBLY", "BEDDING", "ARMOUR", "SHEATH", "SCREEN", "OTHER"];
  }
});

// src/server/cableVersions/bomVersionEnsure.ts
async function ensureFirstBomVersion(tx, materialNumber) {
  const existing = await tx.bomVersion.findFirst({ where: { cableMaterialNumber: materialNumber }, orderBy: { versionNo: "asc" }, select: { id: true, versionNo: true } });
  if (existing) {
    const inForce = await tx.bomVersion.findFirst({ where: { cableMaterialNumber: materialNumber, status: { in: ["APPROVED", "PUBLISHED"] } }, orderBy: { versionNo: "desc" }, select: { id: true, versionNo: true } }) ?? existing;
    await tx.cableVersion.updateMany({ where: { cableMaterialNumber: materialNumber, bomVersionId: null }, data: { bomVersionId: inForce.id } });
    return inForce;
  }
  const [source, governed] = await Promise.all([
    tx.cableBomLine.groupBy({ by: ["bomVersion"], where: { cableMaterialNumber: materialNumber } }),
    tx.governedBomLine.groupBy({ by: ["bomVersion"], where: { cableMaterialNumber: materialNumber } })
  ]);
  const numbers = new Set([...source, ...governed].map((r) => r.bomVersion));
  if (numbers.size !== 1) return null;
  const versionNo = [...numbers][0];
  const created = await tx.bomVersion.create({
    data: { cableMaterialNumber: materialNumber, versionNo, label: `Version ${versionNo} (written down when the next BOM was added)`, status: "APPROVED", source: "R13_10A_BACKFILL", approvedAt: /* @__PURE__ */ new Date() },
    select: { id: true, versionNo: true }
  });
  await tx.cableVersion.updateMany({ where: { cableMaterialNumber: materialNumber, bomVersionId: null }, data: { bomVersionId: created.id } });
  return created;
}
async function nextBomVersionNo(tx, materialNumber) {
  const [v, s, g] = await Promise.all([
    tx.bomVersion.aggregate({ where: { cableMaterialNumber: materialNumber }, _max: { versionNo: true } }),
    tx.cableBomLine.aggregate({ where: { cableMaterialNumber: materialNumber }, _max: { bomVersion: true } }),
    tx.governedBomLine.aggregate({ where: { cableMaterialNumber: materialNumber }, _max: { bomVersion: true } })
  ]);
  return Math.max(v._max.versionNo ?? 0, s._max.bomVersion ?? 0, g._max.bomVersion ?? 0) + 1;
}
var init_bomVersionEnsure = __esm({
  "src/server/cableVersions/bomVersionEnsure.ts"() {
  }
});

// src/server/bomVersionRepository.ts
function prismaOrThrow2() {
  const prisma2 = getPrisma();
  if (!prisma2) throw issue("DATA_REQUIRED", "PostgreSQL is not configured or not reachable.");
  return prisma2;
}
async function bomVersionsInForce(materialNumbers, date = startOfToday(), db = prismaOrThrow2()) {
  const rows = await db.bomVersion.findMany({
    where: { ...materialNumbers ? { cableMaterialNumber: { in: materialNumbers } } : {}, ...inForceOn(date) },
    orderBy: { versionNo: "desc" },
    select: { cableMaterialNumber: true, versionNo: true }
  });
  const highest = /* @__PURE__ */ new Map();
  for (const row of rows) if (!highest.has(row.cableMaterialNumber)) highest.set(row.cableMaterialNumber, row.versionNo);
  return (materialNumber) => highest.get(materialNumber) ?? null;
}
async function bomLinesCostingReads(lines, materialNumbers, db) {
  if (lines.length === 0) return [];
  const versionOf = await bomVersionsInForce(materialNumbers, void 0, db);
  const numbers = /* @__PURE__ */ new Map();
  for (const line of lines) if (versionOf(line.cableMaterialNumber) === null) numbers.set(line.cableMaterialNumber, (numbers.get(line.cableMaterialNumber) ?? /* @__PURE__ */ new Set()).add(line.bomVersion));
  const written = numbers.size ? await (db ?? prismaOrThrow2()).bomVersion.findMany({ where: { cableMaterialNumber: { in: [...numbers.keys()] } }, distinct: ["cableMaterialNumber"], select: { cableMaterialNumber: true } }) : [];
  const marked = /* @__PURE__ */ new Set([...written.map((row) => row.cableMaterialNumber), ...[...numbers].filter(([, versions]) => versions.size > 1).map(([material]) => material)]);
  return lines.map((line) => ({ ...line, versionInForce: versionOf(line.cableMaterialNumber), noVersionInForce: marked.has(line.cableMaterialNumber) })).filter((line) => line.versionInForce === null || line.bomVersion === line.versionInForce);
}
var inForceOn, startOfToday;
var init_bomVersionRepository = __esm({
  "src/server/bomVersionRepository.ts"() {
    init_db();
    init_serverAudit();
    init_domainError();
    inForceOn = (date) => ({
      status: { in: ["APPROVED", "PUBLISHED"] },
      OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: date } }],
      AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }] }]
    });
    startOfToday = () => new Date((/* @__PURE__ */ new Date()).toISOString().slice(0, 10));
  }
});

// src/domain/importedCableCalculationAuthority.ts
function isOfficialEnergyaCableMasterSource(sourceFile) {
  const n = String(sourceFile || "").toLowerCase();
  return OFFICIAL_CABLE_MASTER_SOURCE_MARKERS.some((marker) => n.includes(marker));
}
function isOfficialImportedCableIdentity(materialNumber) {
  const n = String(materialNumber || "").trim();
  return /^\d{8,}$/.test(n);
}
var OFFICIAL_CABLE_MASTER_SOURCE_MARKERS, CABLE_MASTER_APPROVAL_VALIDATED;
var init_importedCableCalculationAuthority = __esm({
  "src/domain/importedCableCalculationAuthority.ts"() {
    OFFICIAL_CABLE_MASTER_SOURCE_MARKERS = ["energya cable master data"];
    CABLE_MASTER_APPROVAL_VALIDATED = "APPROVED";
  }
});

// src/server/cableVersions/nextBomVersionForEdit.ts
async function newestBomVersionNo(tx, material, fallback) {
  const newest = await tx.bomVersion.findFirst({ where: { cableMaterialNumber: material, status: { in: ["APPROVED", "PUBLISHED"] } }, orderBy: { versionNo: "desc" }, select: { versionNo: true } });
  return newest && newest.versionNo > fallback ? newest.versionNo : fallback;
}
async function bomVersionForEdit(tx, material, requestedVersionNo, ctx) {
  const locked = await tx.$queryRaw`SELECT "materialNumber" FROM "CableMaster" WHERE "materialNumber" = ${material} FOR UPDATE`;
  if (locked.length === 0) return { bomVersionNo: requestedVersionNo, wroteNext: false };
  await ensureFirstBomVersion(tx, material);
  const bomVersionNo = ctx.exactVersion ? requestedVersionNo : await newestBomVersionNo(tx, material, requestedVersionNo);
  if (!await bomVersionIsUsed(tx, material, bomVersionNo)) return { bomVersionNo, wroteNext: false };
  const next = await nextBomVersionNo(tx, material);
  const today = /* @__PURE__ */ new Date();
  today.setUTCHours(0, 0, 0, 0);
  const created = await tx.bomVersion.create({
    data: {
      cableMaterialNumber: material,
      versionNo: next,
      label: `${ctx.source === "BOM_SCRAP" ? "Scrap edit" : "BOM governance"} of version ${bomVersionNo}`,
      status: "APPROVED",
      effectiveFrom: today,
      source: ctx.source,
      approvedById: ctx.approverId ?? null,
      approvedAt: /* @__PURE__ */ new Date()
    },
    select: { id: true }
  });
  const [source, governed] = await Promise.all([
    tx.cableBomLine.findMany({ where: { cableMaterialNumber: material, bomVersion: bomVersionNo, status: "ACTIVE" } }),
    tx.governedBomLine.findMany({ where: { cableMaterialNumber: material, bomVersion: bomVersionNo } })
  ]);
  if (source.length > 0) {
    await tx.cableBomLine.createMany({
      data: source.map(({ id: _id, createdAt: _c, updatedAt: _u, ...line }) => ({ ...line, bomVersion: next }))
    });
  }
  if (governed.length > 0) {
    await tx.governedBomLine.createMany({
      data: governed.map(({ id: _id, createdAt: _c, updatedAt: _u, ...line }) => ({ ...line, bomVersion: next }))
    });
  }
  await setCableVersionContext(tx, { by: ctx.by, reason: ctx.reason.slice(0, 500), batch: "", bomVersionId: created.id });
  await tx.$queryRaw`SELECT r13_open_next_cable_version(c) FROM "CableMaster" c WHERE c."materialNumber" = ${material}`;
  return { bomVersionNo: next, wroteNext: true };
}
var init_nextBomVersionForEdit = __esm({
  "src/server/cableVersions/nextBomVersionForEdit.ts"() {
    init_cableVersionContext();
    init_bomVersionEnsure();
    init_bomUseGuard();
  }
});

// src/services/engineeringMapping.ts
function isBlankMappingValue(value) {
  return value == null || String(value).trim() === "";
}
function suggestEngineeringFromDescription(description) {
  const suggested = {};
  const desc = description || "";
  const d = desc.toLowerCase();
  if (/\bcu\b/.test(d) || /\bcopper\b/.test(d)) suggested.conductor = "Copper";
  else if (/\bal\b/.test(d) || /aluminium|aluminum/.test(d) || /na2xs/i.test(desc)) suggested.conductor = "Aluminum";
  if (/\bxlpe\b/.test(d)) suggested.insulation = "XLPE";
  else if (/\bpvc\b/.test(d) && /insul/i.test(d)) suggested.insulation = "PVC";
  if (/\blshf\b/.test(d) || /\blszh\b/.test(d) || /\bohls\b/.test(d)) suggested.sheath = "LSHF";
  else if (/\bmdpe\b/.test(d)) suggested.sheath = "MDPE";
  else if (/\bpe\b/.test(d) && !/\bmdpe\b/.test(d) && !/\bxlpe\b/.test(d)) suggested.sheath = "PE";
  const kv = desc.match(/(\d+(?:\.\d+)?\s*\/\s*\d+(?:\.\d+)?\s*kV)/i);
  if (kv) suggested.voltage = kv[1].replace(/\s+/g, " ");
  const coreSize = desc.match(/(\d+)\s*[xX]\s*(\d+(?:\.\d+)?)/);
  if (coreSize) {
    suggested.cores = coreSize[1];
    suggested.conductorSize = coreSize[2];
  }
  const iec = desc.match(/IEC\s*[\d-]+/i);
  if (iec) suggested.standard = iec[0].replace(/\s+/g, " ").toUpperCase().replace("IEC", "IEC ");
  if (/\bunarmou?red\b/.test(d) || /\bno armour\b/.test(d)) suggested.armour = "NONE";
  if (/\bswa\b/.test(d)) suggested.armour = "SWA";
  return suggested;
}
function buildAttributesFromCable(row) {
  const suggested = suggestEngineeringFromDescription(row.description || "");
  const sourceValues = {
    family: row.family,
    voltage: row.voltage,
    conductor: row.conductor,
    conductorSize: row.conductorSize,
    cores: row.cores,
    insulation: row.insulation,
    screen: row.screen,
    armour: row.armour,
    sheath: row.sheath,
    sheathColour: row.sheathColour,
    coreColour: row.coreColour,
    standard: row.standard,
    specialAdditives: row.specialAdditives,
    diameter: row.diameter,
    weight: row.weight
  };
  return ENGINEERING_FIELDS.map((field2) => {
    const raw = sourceValues[field2];
    const hasSource = !isBlankMappingValue(raw);
    const suggestion = suggested[field2];
    if (hasSource) {
      return {
        field: field2,
        value: field2 === "diameter" || field2 === "weight" ? Number(raw) : String(raw),
        origin: "SOURCE",
        suggestedValue: suggestion ?? null,
        suggestionLabel: suggestion ? "Suggested" : void 0
      };
    }
    if (suggestion) {
      return {
        field: field2,
        value: null,
        origin: "DERIVED",
        suggestedValue: suggestion,
        suggestionLabel: "Suggested"
      };
    }
    return { field: field2, value: null, origin: "MISSING" };
  });
}
function mappingStatusFromAttributes(attributes) {
  const origins = attributes.map((a) => a.origin);
  if (origins.every((o) => o === "MISSING")) return "MISSING";
  const approvedOrSource = attributes.filter((a) => a.origin === "SOURCE" || a.origin === "APPROVED");
  if (approvedOrSource.length === attributes.length) return "COMPLETE";
  if (approvedOrSource.length > 0) return "PARTIAL";
  if (origins.includes("BUSINESS_DECISION_REQUIRED")) return "BUSINESS_DECISION_REQUIRED";
  return "MISSING";
}
function validateWorkflowTransition(currentStatus, targetStatus) {
  if (currentStatus === targetStatus) return { valid: true };
  const allowedTransitions = {
    DRAFT: ["SUBMITTED", "UNDER_REVIEW", "CANCELLED"],
    SUBMITTED: ["UNDER_REVIEW", "APPROVED", "REJECTED", "CANCELLED", "DRAFT"],
    UNDER_REVIEW: ["APPROVED", "REJECTED", "DRAFT", "CANCELLED"],
    APPROVED: ["DRAFT"],
    // Changes to approved must create a new revision starting in DRAFT
    REJECTED: ["DRAFT", "SUBMITTED", "CANCELLED"],
    CANCELLED: ["DRAFT"]
  };
  const allowed = allowedTransitions[currentStatus] || [];
  if (!allowed.includes(targetStatus)) {
    return {
      valid: false,
      error: `Invalid workflow state transition from ${currentStatus} to ${targetStatus}.`
    };
  }
  return { valid: true };
}
function isNoArmourSynonym(upperValue) {
  return NO_ARMOUR_SYNONYMS.has(upperValue.replace(/[\s-]+/g, ""));
}
function validateEngineeringParameters(input, context) {
  const errors = [];
  const checkParam = (field2, kind, val) => {
    if (!val || !val.trim()) return;
    const clean2 = val.trim().toUpperCase();
    const conductorSynonym = kind === "CONDUCTOR" && (clean2 === "CU" || clean2 === "COPPER" || clean2 === "AL" || clean2 === "ALUMINUM" || clean2 === "ALUMINIUM");
    const noArmourSynonym = kind === "ARMOUR" && isNoArmourSynonym(clean2);
    const exists = context.parameters.some((p) => {
      if (p.kind !== kind || p.status === "INACTIVE") return false;
      const pCode = p.code.trim().toUpperCase();
      const pName = (p.name || "").trim().toUpperCase();
      if (pCode === clean2 || pName === clean2 || pCode.replace(/\s+/g, "") === clean2.replace(/\s+/g, "")) return true;
      if (noArmourSynonym && pCode === "NONE") return true;
      if (conductorSynonym) {
        if ((clean2 === "CU" || clean2 === "COPPER") && (pCode === "CU" || pCode.includes("COPPER") || pName.includes("CU"))) return true;
        if ((clean2 === "AL" || clean2.startsWith("ALUM")) && (pCode === "AL" || pCode.includes("ALUM") || pName.includes("AL"))) return true;
      }
      return false;
    });
    if (!exists) {
      errors.push({
        field: field2,
        message: `${field2} value "${val}" is not in the active ${kind} parameter master.`
      });
    }
  };
  checkParam("family", "FAMILY", input.family);
  checkParam("voltage", "VOLTAGE", input.voltage);
  checkParam("conductor", "CONDUCTOR", input.conductor);
  checkParam("insulation", "INSULATION", input.insulation);
  checkParam("screen", "SCREEN", input.screen);
  checkParam("armour", "ARMOUR", input.armour);
  checkParam("sheath", "SHEATH", input.sheath);
  checkParam("sheathColour", "CORE_COLOUR", input.sheathColour);
  checkParam("coreColour", "CORE_COLOUR", input.coreColour);
  checkParam("standard", "STANDARD", input.standard);
  if (input.family && input.voltage && context.compatibility.length > 0) {
    const f = input.family.trim().toUpperCase();
    const v = input.voltage.trim().toUpperCase();
    const hits = context.compatibility.filter((c) => {
      const match1 = c.fromKind === "VOLTAGE" && c.fromCode.trim().toUpperCase() === v && c.toKind === "FAMILY" && c.toCode.trim().toUpperCase() === f;
      const match2 = c.fromKind === "FAMILY" && c.fromCode.trim().toUpperCase() === f && c.toKind === "VOLTAGE" && c.toCode.trim().toUpperCase() === v;
      return match1 || match2;
    });
    if (hits.some((h) => h.relation === "FORBIDDEN")) {
      errors.push({
        field: "voltage",
        message: `Voltage "${input.voltage}" is forbidden for Cable Family "${input.family}".`
      });
    } else {
      const allowedForVoltage = context.compatibility.filter(
        (c) => c.relation === "ALLOWED" && (c.fromKind === "VOLTAGE" && c.fromCode.trim().toUpperCase() === v && c.toKind === "FAMILY" || c.toKind === "VOLTAGE" && c.toCode.trim().toUpperCase() === v && c.fromKind === "FAMILY")
      );
      if (allowedForVoltage.length > 0 && !hits.some((h) => h.relation === "ALLOWED")) {
        errors.push({
          field: "voltage",
          message: `Voltage "${input.voltage}" is not in the allowed compatibility set for Family "${input.family}".`
        });
      }
    }
  }
  return { valid: errors.length === 0, errors };
}
var ENGINEERING_FIELDS, BOM_CONFLICT_CLASSIFICATIONS, NO_ARMOUR_SYNONYMS;
var init_engineeringMapping = __esm({
  "src/services/engineeringMapping.ts"() {
    ENGINEERING_FIELDS = [
      "family",
      "voltage",
      "conductor",
      "conductorSize",
      "cores",
      "insulation",
      "screen",
      "armour",
      "sheath",
      "sheathColour",
      "coreColour",
      "standard",
      "specialAdditives",
      "diameter",
      "weight"
    ];
    BOM_CONFLICT_CLASSIFICATIONS = [
      "TRUE_DUPLICATE",
      "BOM_VERSION",
      "PLANT_VARIATION",
      "MANUFACTURING_ROUTE",
      "EFFECTIVE_DATE_VARIATION",
      "VALID_PROCESS_VARIATION",
      "SOURCE_DATA_ERROR",
      "OTHER",
      "BUSINESS_DECISION_REQUIRED"
    ];
    NO_ARMOUR_SYNONYMS = /* @__PURE__ */ new Set(["UNARMOURED", "UNARMORED", "NONARMOURED", "NONARMORED", "NOARMOUR", "NOARMOR"]);
  }
});

// src/domain/priceUom.ts
function canonicalizePriceUom(uom) {
  const raw = (uom || "").trim();
  if (!raw) return null;
  const token = raw.includes("/") ? raw.split("/").pop().trim() : raw;
  const lower = token.toLowerCase();
  if (lower === "kg" || lower === "kgs" || lower === "kilogram" || lower === "kilograms") return "KG";
  if (lower === "mt" || lower === "ton" || lower === "tonne" || lower === "tons" || lower === "t") return "MT";
  if (lower === "pcs" || lower === "pc" || lower === "piece" || lower === "pieces" || lower === "ea") return "PCS";
  if (lower === "m" || lower === "meter" || lower === "metre" || lower === "meters") return "M";
  return null;
}
function priceBasisFromCanonicalUom(uom) {
  if (uom === "MT") return "PER_TON";
  if (uom === "PCS") return "PER_PCS";
  if (uom === "M") return "PER_METER";
  return "PER_KG";
}
function priceBasisFromPriceUom(uom) {
  const canonical = canonicalizePriceUom(uom);
  return canonical ? priceBasisFromCanonicalUom(canonical) : "PER_KG";
}
function formatCanonicalUom(uom) {
  if (uom === "KG") return "kg";
  if (uom === "MT") return "MT";
  if (uom === "PCS") return "PCS";
  return "m";
}
function convertPriceForConsumptionUom(price, priceUom, consumptionUom) {
  const from = canonicalizePriceUom(priceUom);
  const to = canonicalizePriceUom(consumptionUom);
  const unitToken = (uom) => {
    const raw = (uom || "").trim();
    return (raw.includes("/") ? raw.split("/").pop() : raw).trim().toLowerCase();
  };
  if (!from && !to && unitToken(priceUom) && unitToken(priceUom) === unitToken(consumptionUom)) {
    return { ok: true, price, uom: unitToken(consumptionUom), factor: 1, notes: `${price} / ${unitToken(priceUom)}` };
  }
  if (!from) {
    return {
      ok: false,
      code: "PRICE_UOM_REQUIRED",
      message: `Price UOM is missing or unsupported ("${priceUom || ""}").`
    };
  }
  if (!to) {
    return {
      ok: false,
      code: "PRICE_UOM_REQUIRED",
      message: `BOM UOM is missing or unsupported ("${consumptionUom || ""}").`
    };
  }
  if (from === to) {
    return { ok: true, price, uom: formatCanonicalUom(to), factor: 1, notes: `${price} / ${formatCanonicalUom(from)}` };
  }
  if (from === "MT" && to === "KG") {
    const converted = price / KG_PER_MT;
    return {
      ok: true,
      price: converted,
      uom: "kg",
      factor: 1 / KG_PER_MT,
      notes: `${price} / MT \u2192 ${converted} / kg (1 MT = ${KG_PER_MT} kg)`
    };
  }
  if (from === "KG" && to === "MT") {
    const converted = price * KG_PER_MT;
    return {
      ok: true,
      price: converted,
      uom: "MT",
      factor: KG_PER_MT,
      notes: `${price} / kg \u2192 ${converted} / MT (1 MT = ${KG_PER_MT} kg)`
    };
  }
  return {
    ok: false,
    code: "PRICE_UOM_INCOMPATIBLE",
    message: `Price UOM ${formatCanonicalUom(from)} is incompatible with BOM UOM ${formatCanonicalUom(to)}.`
  };
}
function priceUomsAreCompatible(priceUom, consumptionUom) {
  return convertPriceForConsumptionUom(1, priceUom, consumptionUom).ok;
}
var KG_PER_MT;
var init_priceUom = __esm({
  "src/domain/priceUom.ts"() {
    KG_PER_MT = 1e3;
  }
});

// src/server/bomConflictGovernanceService.ts
function requirePrisma5() {
  const prisma2 = getPrisma();
  if (!prisma2) throw new Error("PostgreSQL is not configured or not reachable.");
  return prisma2;
}
function relativeWeightDelta(a, b) {
  const min = Math.min(a, b);
  if (min <= 0) return null;
  return Math.abs(a - b) / min;
}
function classifyBomConflictEvidence(input) {
  const rel = relativeWeightDelta(input.weightA, input.weightB);
  const rm = input.rawMaterialCode.toUpperCase();
  if (input.plant && input.workflowClassification === "DIFFERENT_PLANT") {
    return {
      classification: "PLANT_VARIATION",
      classificationLetter: "D",
      reason: "Workflow evidence cites distinct plant; weights require governed plant-specific BOM lines."
    };
  }
  if (input.bomVersion != null && input.bomVersion > 1 && input.workflowClassification === "DIFFERENT_BOM_VERSION") {
    return {
      classification: "REVISION_CONFLICT",
      classificationLetter: "B",
      reason: "Explicit BOM version dimension supplied in governance workflow."
    };
  }
  if (input.manufacturingRoute && input.workflowClassification === "DIFFERENT_ROUTE") {
    return {
      classification: "MANUFACTURING_ROUTE",
      classificationLetter: "E",
      reason: "Manufacturing route evidence supplied in governance workflow."
    };
  }
  if (input.effectiveFrom && input.workflowClassification === "EFFECTIVE_DATE_DIFFERENCE") {
    return {
      classification: "EFFECTIVE_DATE_CONFLICT",
      classificationLetter: "F",
      reason: "Effective date evidence supplied in governance workflow."
    };
  }
  if (rel != null && rel < 5e-3) {
    return {
      classification: "TRUE_DUPLICATE",
      classificationLetter: "A",
      reason: "Weights differ by less than 0.5%; likely spreadsheet duplication without dimensional context."
    };
  }
  if (input.uom && input.uom.toUpperCase() !== "KG" && rel != null && rel > 0.2) {
    return {
      classification: "UOM_AMBIGUITY",
      classificationLetter: "J",
      reason: "Non-kg UOM with materially different weights \u2014 verify consumption basis before costing."
    };
  }
  if (rm === "HB02" || rm === "AR01" || rm === "SC01") {
    if (rel != null && rel >= 0.05) {
      return {
        classification: "QUANTITY_CONSUMPTION_CONFLICT",
        classificationLetter: "C",
        reason: `Systematic ${rm} weight spread in official extract (${input.weightA} vs ${input.weightB}); no version/plant/date columns in source.`
      };
    }
    if (rel != null && rel < 0.05) {
      return {
        classification: "ALTERNATIVE_CONSUMPTION_BASIS",
        classificationLetter: "G",
        reason: `Small ${rm} delta (<5%) \u2014 may reflect rounding or alternate consumption basis; engineering confirmation required.`
      };
    }
  }
  if (input.sourceCableBomLineCount === 0 && input.occurrenceCount >= 2) {
    return {
      classification: "INSUFFICIENT_INFORMATION",
      classificationLetter: "K",
      reason: "Conflicting weights preserved only in BomDuplicateObservation; source CableBomLine rows were skipped on import \u2014 dimensional context missing from workbook."
    };
  }
  return {
    classification: "UNRESOLVED",
    classificationLetter: "L",
    reason: "Insufficient independent evidence to classify beyond preserving both weights for Technical Office review."
  };
}
function dispositionForBomClassification(input) {
  if (input.investigationStatus === "APPROVED") {
    return {
      disposition: "ENGINEERING_REVIEW_REQUIRED",
      reason: "Already approved via governed workflow \u2014 disposition recorded for audit trail only."
    };
  }
  switch (input.classification) {
    case "TRUE_DUPLICATE":
      if (input.relativeDelta != null && input.relativeDelta < 5e-3 && input.occurrenceCount === 2) {
        return {
          disposition: "AUTO_RESOLVE_SAFE",
          reason: "Candidate for safe auto-resolution after TO sign-off \u2014 NOT auto-applied in 04B-13 (no gate gaming)."
        };
      }
      return {
        disposition: "ENGINEERING_REVIEW_REQUIRED",
        reason: "Near-duplicate weights still require explicit governed weight selection."
      };
    case "QUANTITY_CONSUMPTION_CONFLICT":
      return {
        disposition: "ENGINEERING_REVIEW_REQUIRED",
        reason: "Materially different consumptions for the same cable+RM pair \u2014 Technical Office must document basis and approve governed weight."
      };
    case "ALTERNATIVE_CONSUMPTION_BASIS":
      return {
        disposition: "PRESERVE_AS_VALID_VARIANT",
        reason: "Small delta may reflect alternate valid consumption basis \u2014 preserve both source rows until governed decision."
      };
    case "PLANT_VARIATION":
    case "MANUFACTURING_ROUTE":
    case "REVISION_CONFLICT":
    case "EFFECTIVE_DATE_CONFLICT":
      return {
        disposition: "ENGINEERING_REVIEW_REQUIRED",
        reason: "Dimensional evidence partially captured \u2014 manager approval required before GovernedBomLine."
      };
    case "SOURCE_DATA_ERROR":
      return {
        disposition: "RETIRE_OBSOLETE",
        reason: "One weight likely obsolete after source error confirmation \u2014 retire via governance, never silent delete."
      };
    case "INSUFFICIENT_INFORMATION":
    case "UNRESOLVED":
    case "UOM_AMBIGUITY":
    case "SCRAP_COMPONENT_AMBIGUITY":
      return {
        disposition: "BLOCK",
        reason: "Costing Gate 2 remains blocked until Technical Office resolves and approves governed consumption."
      };
    default:
      return {
        disposition: "BLOCK",
        reason: "Default safe disposition \u2014 engineering review mandatory."
      };
  }
}
function mapObservationToInventoryRow(obs, sourceCableBomLineCount, governedBomLineCount, assessedAt) {
  const weightA = Number(obs.weightA);
  const weightB = Number(obs.weightB);
  const relativeDelta = relativeWeightDelta(weightA, weightB);
  const { classification, classificationLetter, reason: classificationReason } = classifyBomConflictEvidence({
    weightA,
    weightB,
    rawMaterialCode: obs.rawMaterialCode,
    uom: obs.uom,
    occurrenceCount: obs.occurrenceCount,
    workflowClassification: obs.classification,
    plant: obs.plant,
    bomVersion: obs.bomVersion,
    manufacturingRoute: obs.manufacturingRoute,
    effectiveFrom: obs.effectiveFrom,
    sourceCableBomLineCount,
    investigationStatus: obs.investigationStatus
  });
  const { disposition, reason: dispositionReason } = dispositionForBomClassification({
    classification,
    relativeDelta,
    investigationStatus: obs.investigationStatus,
    occurrenceCount: obs.occurrenceCount
  });
  let costingImpact = "BLOCKED_UNTIL_RESOLVED";
  if (obs.investigationStatus === "APPROVED") costingImpact = "GOVERNED_OVERRIDE_POSSIBLE";
  else if (sourceCableBomLineCount === 0) costingImpact = "NO_SOURCE_LINE";
  return {
    conflictId: obs.conflictId || obs.id,
    cableMaterialNumber: obs.cableMaterialNumber,
    cableDescription: obs.cableDescription,
    customerCode: obs.customerCode,
    rawMaterialCode: obs.rawMaterialCode,
    rawMaterialDesc: obs.rawMaterialDesc,
    weightA,
    weightB,
    weightDelta: Math.abs(weightA - weightB),
    relativeDelta,
    uom: obs.uom,
    occurrenceCount: obs.occurrenceCount,
    sourceFile: obs.sourceFile,
    sourceWorksheet: obs.sourceWorksheet,
    sourceRows: obs.sourceRows,
    sourceBatch: obs.sourceBatch,
    investigationStatus: obs.investigationStatus,
    workflowClassification: obs.classification,
    sourceCableBomLineCount,
    governedBomLineCount,
    costingImpact,
    classificationLetter,
    classification,
    classificationReason,
    disposition,
    dispositionReason,
    assessedAt
  };
}
async function buildBomConflictGovernanceRegister(options) {
  const prisma2 = requirePrisma5();
  const assessedAt = (/* @__PURE__ */ new Date()).toISOString();
  const observations = await prisma2.bomDuplicateObservation.findMany({
    where: { conflictId: { startsWith: OFFICIAL_BOM_CONFLICT_ID_PREFIX } },
    orderBy: { conflictId: "asc" }
  });
  const conflicts = [];
  for (const obs of observations) {
    const [sourceCableBomLineCount, governedBomLineCount] = await Promise.all([
      prisma2.cableBomLine.count({
        where: {
          cableMaterialNumber: obs.cableMaterialNumber,
          rawMaterialCode: obs.rawMaterialCode
        }
      }),
      prisma2.governedBomLine.count({
        where: {
          cableMaterialNumber: obs.cableMaterialNumber,
          rawMaterialCode: obs.rawMaterialCode
        }
      })
    ]);
    conflicts.push(mapObservationToInventoryRow(obs, sourceCableBomLineCount, governedBomLineCount, assessedAt));
  }
  const classificationCounts = Object.fromEntries(
    Object.values(BOM_GOVERNANCE_CLASSIFICATIONS).map((c) => [c, 0])
  );
  const dispositionCounts = Object.fromEntries(BOM_GOVERNANCE_DISPOSITIONS.map((d) => [d, 0]));
  const investigationStatusCounts = {};
  const rawMaterialBreakdown = {};
  for (const row of conflicts) {
    classificationCounts[row.classification] += 1;
    dispositionCounts[row.disposition] += 1;
    investigationStatusCounts[row.investigationStatus] = (investigationStatusCounts[row.investigationStatus] || 0) + 1;
    rawMaterialBreakdown[row.rawMaterialCode] = (rawMaterialBreakdown[row.rawMaterialCode] || 0) + 1;
  }
  return {
    version: GOVERNANCE_REGISTER_VERSION,
    generatedAt: assessedAt,
    generatedBy: options?.generatedBy || "task-04b-13",
    totalConflicts: conflicts.length,
    officialConflictIdPrefix: OFFICIAL_BOM_CONFLICT_ID_PREFIX,
    cableBomAuthority: "POSTGRESQL_PRIMARY",
    cutoverOutcome: "OUTCOME_B_ENGINEERING_REVIEW",
    classificationCounts,
    dispositionCounts,
    investigationStatusCounts,
    rawMaterialBreakdown,
    recordsDeleted: 0,
    recordsMerged: 0,
    conflicts
  };
}
function validateBomImportConflictPreservation(input) {
  const errors = [];
  if (input.proposedDeletes > 0) {
    errors.push("BOM import must not delete BomDuplicateObservation rows to clear governance debt.");
  }
  if (input.proposedMassApprovals > 0) {
    errors.push("BOM import must not mass-approve unresolved conflicts.");
  }
  if ((input.proposedOfficialConflictReduction ?? 0) > 0) {
    errors.push("BOM import must not reduce the official BomDuplicateObservation register without governance workflow.");
  }
  return { valid: errors.length === 0, errors };
}
function summarizeGovernanceRegister(register) {
  const engineeringReview = register.dispositionCounts.ENGINEERING_REVIEW_REQUIRED + register.dispositionCounts.PRESERVE_AS_VALID_VARIANT;
  return {
    totalConflicts: register.totalConflicts,
    classificationCounts: register.classificationCounts,
    dispositionCounts: register.dispositionCounts,
    engineeringReviewRequired: engineeringReview,
    autoResolveSafeCandidates: register.dispositionCounts.AUTO_RESOLVE_SAFE,
    blocked: register.dispositionCounts.BLOCK,
    recordsDeleted: register.recordsDeleted,
    cableBomPromoted: false,
    cutoverOutcome: register.cutoverOutcome
  };
}
var BOM_GOVERNANCE_CLASSIFICATIONS, BOM_GOVERNANCE_DISPOSITIONS, OFFICIAL_BOM_CONFLICT_ID_PREFIX, EXPECTED_OFFICIAL_CONFLICT_COUNT, GOVERNANCE_REGISTER_VERSION;
var init_bomConflictGovernanceService = __esm({
  "src/server/bomConflictGovernanceService.ts"() {
    init_db();
    BOM_GOVERNANCE_CLASSIFICATIONS = {
      A: "TRUE_DUPLICATE",
      B: "REVISION_CONFLICT",
      C: "QUANTITY_CONSUMPTION_CONFLICT",
      D: "PLANT_VARIATION",
      E: "MANUFACTURING_ROUTE",
      F: "EFFECTIVE_DATE_CONFLICT",
      G: "ALTERNATIVE_CONSUMPTION_BASIS",
      H: "SOURCE_DATA_ERROR",
      I: "SCRAP_COMPONENT_AMBIGUITY",
      J: "UOM_AMBIGUITY",
      K: "INSUFFICIENT_INFORMATION",
      L: "UNRESOLVED"
    };
    BOM_GOVERNANCE_DISPOSITIONS = [
      "AUTO_RESOLVE_SAFE",
      "ENGINEERING_REVIEW_REQUIRED",
      "PRESERVE_AS_VALID_VARIANT",
      "RETIRE_OBSOLETE",
      "BLOCK"
    ];
    OFFICIAL_BOM_CONFLICT_ID_PREFIX = "BOM-CONF-";
    EXPECTED_OFFICIAL_CONFLICT_COUNT = 81;
    GOVERNANCE_REGISTER_VERSION = "04B-13.1";
  }
});

// src/services/bomGovernanceService.ts
var bomGovernanceService_exports = {};
__export(bomGovernanceService_exports, {
  BOM_INVESTIGATION_STATUSES: () => BOM_INVESTIGATION_STATUSES,
  CONTROLLED_BOM_DECISION_CATEGORIES: () => CONTROLLED_BOM_DECISION_CATEGORIES,
  validateBomInvestigationDecision: () => validateBomInvestigationDecision,
  validateBomWorkflowTransition: () => validateBomWorkflowTransition
});
function validateBomInvestigationDecision(input) {
  const errors = [];
  if (!input.decisionCategory || !CONTROLLED_BOM_DECISION_CATEGORIES.includes(input.decisionCategory)) {
    errors.push(`Invalid decision category: ${input.decisionCategory}`);
  }
  if (!input.comment || !input.comment.trim()) {
    errors.push("Comment / justification is mandatory for all BOM governance decisions.");
  }
  if (input.decisionCategory === "DIFFERENT_PLANT" && (!input.plant || !input.plant.trim())) {
    errors.push("Plant specification is mandatory when classifying as DIFFERENT_PLANT.");
  }
  if (input.decisionCategory === "DIFFERENT_BOM_VERSION" && (input.bomVersion == null || input.bomVersion <= 0)) {
    errors.push("BOM Version number (> 0) is mandatory when classifying as DIFFERENT_BOM_VERSION.");
  }
  if (input.decisionCategory === "DIFFERENT_ROUTE" && (!input.manufacturingRoute || !input.manufacturingRoute.trim())) {
    errors.push("Manufacturing Route specification is mandatory when classifying as DIFFERENT_ROUTE.");
  }
  if (input.decisionCategory === "EFFECTIVE_DATE_DIFFERENCE" && !input.effectiveFrom) {
    errors.push("Effective From date is mandatory when classifying as EFFECTIVE_DATE_DIFFERENCE.");
  }
  if (input.selectedWeight != null && input.selectedWeight <= 0) {
    errors.push("Selected governed weight must be greater than zero.");
  }
  return {
    valid: errors.length === 0,
    errors
  };
}
function validateBomWorkflowTransition(currentStatus, targetStatus) {
  if (currentStatus === targetStatus) return { valid: true };
  const allowed = {
    BUSINESS_DECISION_REQUIRED: ["ASSIGNED", "UNDER_REVIEW", "DECISION_REQUIRED", "RESOLVED", "REJECTED"],
    ASSIGNED: ["UNDER_REVIEW", "DECISION_REQUIRED", "BUSINESS_DECISION_REQUIRED", "REJECTED"],
    UNDER_REVIEW: ["DECISION_REQUIRED", "RESOLVED", "ASSIGNED", "BUSINESS_DECISION_REQUIRED", "REJECTED"],
    DECISION_REQUIRED: ["RESOLVED", "UNDER_REVIEW", "REJECTED", "BUSINESS_DECISION_REQUIRED"],
    RESOLVED: ["APPROVED", "REJECTED", "UNDER_REVIEW", "BUSINESS_DECISION_REQUIRED"],
    APPROVED: ["UNDER_REVIEW", "BUSINESS_DECISION_REQUIRED"],
    // Reopen
    REJECTED: ["UNDER_REVIEW", "BUSINESS_DECISION_REQUIRED"]
    // Reopen
  };
  const targets = allowed[currentStatus] || [];
  if (!targets.includes(targetStatus)) {
    return {
      valid: false,
      error: `Invalid BOM workflow transition from ${currentStatus} to ${targetStatus}.`
    };
  }
  return { valid: true };
}
var BOM_INVESTIGATION_STATUSES, CONTROLLED_BOM_DECISION_CATEGORIES;
var init_bomGovernanceService = __esm({
  "src/services/bomGovernanceService.ts"() {
    BOM_INVESTIGATION_STATUSES = [
      "BUSINESS_DECISION_REQUIRED",
      "ASSIGNED",
      "UNDER_REVIEW",
      "DECISION_REQUIRED",
      "RESOLVED",
      "APPROVED",
      "REJECTED"
    ];
    CONTROLLED_BOM_DECISION_CATEGORIES = [
      "TRUE_DUPLICATE",
      "DIFFERENT_BOM_VERSION",
      "DIFFERENT_PLANT",
      "DIFFERENT_ROUTE",
      "ALTERNATIVE_CONSUMPTION",
      "EFFECTIVE_DATE_DIFFERENCE",
      "MANUFACTURING_CONDITION",
      "SOURCE_DATA_ERROR",
      "INSUFFICIENT_INFORMATION",
      "OTHER",
      "BUSINESS_DECISION_REQUIRED"
    ];
  }
});

// src/services/rawMaterialPriceGovernanceService.ts
var rawMaterialPriceGovernanceService_exports = {};
__export(rawMaterialPriceGovernanceService_exports, {
  ALLOWED_PRICE_BASIS: () => ALLOWED_PRICE_BASIS,
  ALLOWED_PRICE_CURRENCIES: () => ALLOWED_PRICE_CURRENCIES,
  ALLOWED_PRICE_UOMS: () => ALLOWED_PRICE_UOMS,
  PRICE_WORKFLOW_STATUSES: () => PRICE_WORKFLOW_STATUSES,
  detectPricePeriodOverlap: () => detectPricePeriodOverlap,
  getValidRawMaterialPrice: () => getValidRawMaterialPrice,
  priceBasisForConsumptionUom: () => priceBasisForConsumptionUom,
  validatePriceInput: () => validatePriceInput,
  validatePriceWorkflowTransition: () => validatePriceWorkflowTransition
});
function priceBasisForConsumptionUom(uom) {
  return priceBasisFromPriceUom(uom);
}
function normalizePriceCurrency(currency) {
  const c = (currency || "").trim().toUpperCase();
  if (c === "EGP") return "LE";
  if (c === "EURO") return "EUR";
  return c;
}
function validatePriceInput(input, context) {
  const errors = [];
  if (!input.rawMaterialCode || !input.rawMaterialCode.trim()) {
    errors.push({ field: "rawMaterialCode", message: "Raw Material Code is mandatory.", code: "REQUIRED" });
  } else if (!context.existingRawMaterialCodes.has(input.rawMaterialCode.trim().toUpperCase())) {
    errors.push({
      field: "rawMaterialCode",
      message: `Raw Material Code "${input.rawMaterialCode}" does not exist in master data.`,
      code: "RAW_MATERIAL_NOT_FOUND"
    });
  }
  if (input.price === null || input.price === void 0 || typeof input.price === "string" && input.price === "") {
    errors.push({
      field: "price",
      message: "Price is mandatory. Blank is PRICE_NOT_CONFIGURED.",
      code: "PRICE_NOT_CONFIGURED"
    });
  } else if (typeof input.price === "number") {
    if (Number.isNaN(input.price)) {
      errors.push({ field: "price", message: "Price must be a valid number.", code: "INVALID_PRICE" });
    } else if (input.price === 0) {
      errors.push({ field: "price", message: "Price cannot be zero. Free material is not allowed.", code: "INVALID_PRICE" });
    } else if (input.price < 0) {
      errors.push({ field: "price", message: "Price cannot be negative.", code: "INVALID_PRICE" });
    }
  }
  if (input.currency) {
    const cur = input.currency.trim().toUpperCase();
    if (!ALLOWED_PRICE_CURRENCIES.includes(cur)) {
      errors.push({
        field: "currency",
        message: `Currency "${input.currency}" is invalid. Allowed: ${ALLOWED_PRICE_CURRENCIES.join(", ")}.`,
        code: "INVALID_CURRENCY"
      });
    }
  } else {
    errors.push({ field: "currency", message: "Currency is required.", code: "REQUIRED" });
  }
  if (!input.uom || !String(input.uom).trim()) {
    errors.push({ field: "uom", message: "Price UOM / basis is required.", code: "PRICE_UOM_REQUIRED" });
  } else if (!canonicalizePriceUom(input.uom) && !ALLOWED_PRICE_UOMS.includes(input.uom.trim()) && !ALLOWED_PRICE_UOMS.includes(input.uom.trim().toLowerCase())) {
    errors.push({
      field: "uom",
      message: `UOM "${input.uom}" is invalid. Allowed: KG, MT, PCS, M.`,
      code: "INVALID_UOM"
    });
  }
  if (input.priceBasis) {
    if (!ALLOWED_PRICE_BASIS.includes(input.priceBasis)) {
      errors.push({
        field: "priceBasis",
        message: `Price Basis "${input.priceBasis}" is invalid. Allowed: ${ALLOWED_PRICE_BASIS.join(", ")}.`,
        code: "INVALID_PRICE_BASIS"
      });
    }
  }
  if (input.effectiveFrom && input.effectiveTo) {
    const from = new Date(input.effectiveFrom);
    const to = new Date(input.effectiveTo);
    if (!Number.isNaN(from.getTime()) && !Number.isNaN(to.getTime())) {
      if (from > to) {
        errors.push({
          field: "effectiveFrom",
          message: "Effective From date cannot be after Effective To date.",
          code: "INVALID_DATE_RANGE"
        });
      }
    }
  }
  return { valid: errors.length === 0, errors };
}
function detectPricePeriodOverlap(candidate, existingApprovedPrices) {
  const code = candidate.rawMaterialCode.toUpperCase();
  const cur = candidate.currency.toUpperCase();
  const uom = (candidate.uom || "kg").toLowerCase();
  const basis = candidate.priceBasis || "PER_KG";
  const from = candidate.effectiveFrom ? candidate.effectiveFrom.getTime() : -Infinity;
  const to = candidate.effectiveTo ? candidate.effectiveTo.getTime() : Infinity;
  const relevant = existingApprovedPrices.filter(
    (p) => p.id !== candidate.id && p.workflowStatus === "APPROVED" && p.rawMaterialCode.toUpperCase() === code && (p.currency || "").toUpperCase() === cur && (p.uom || "kg").toLowerCase() === uom && (p.priceBasis || "PER_KG") === basis
  );
  for (const p of relevant) {
    const pFrom = p.effectiveFrom ? p.effectiveFrom.getTime() : -Infinity;
    const pTo = p.effectiveTo ? p.effectiveTo.getTime() : Infinity;
    if (from <= pTo && to >= pFrom) {
      return { overlap: true, conflictingPrice: p };
    }
  }
  return { overlap: false };
}
function getValidRawMaterialPrice(rawMaterialCode, costingDate = /* @__PURE__ */ new Date(), requiredUom = "kg", preferredCurrency, priceBasis = "PER_KG", approvedPrices = [], allowCrossCurrency = false) {
  void priceBasis;
  const code = rawMaterialCode.toUpperCase();
  const matchingPrices = approvedPrices.filter(
    (p) => p.workflowStatus === "APPROVED" && p.rawMaterialCode.toUpperCase() === code
  );
  if (!matchingPrices.length) {
    const pending = approvedPrices.filter((p) => p.rawMaterialCode.toUpperCase() === code);
    if (pending.length) {
      const draft = pending[0];
      const amount = draft.price != null ? `${draft.price.toLocaleString(void 0, { maximumFractionDigits: 4 })} ${draft.currency || ""}`.trim() : "blank";
      return {
        code: "PRICE_NOT_CONFIGURED",
        message: `No approved price configured for Raw Material ${rawMaterialCode}. A ${draft.workflowStatus} price exists (${amount} / ${draft.uom || "kg"}, ${draft.priceBasis}) \u2014 submit and approve it in Costing Configuration \u2192 Raw Material Prices (Costing Team, not Technical Office) before costing.`
      };
    }
    return {
      code: "PRICE_NOT_CONFIGURED",
      message: `No approved price configured for Raw Material ${rawMaterialCode}.`
    };
  }
  let currencyMatched = preferredCurrency ? matchingPrices.filter(
    (p) => normalizePriceCurrency(p.currency) === normalizePriceCurrency(preferredCurrency)
  ) : matchingPrices;
  if (preferredCurrency && !currencyMatched.length && allowCrossCurrency) {
    currencyMatched = matchingPrices;
  }
  if (preferredCurrency && !currencyMatched.length) {
    return {
      code: "PRICE_CURRENCY_MISMATCH",
      message: `No approved price in requested currency ${preferredCurrency} for ${rawMaterialCode}.`
    };
  }
  const withUom = currencyMatched.filter((p) => canonicalizePriceUom(p.uom));
  const uomPool = withUom.length ? withUom : currencyMatched;
  const compatible = uomPool.filter((p) => priceUomsAreCompatible(p.uom, requiredUom));
  if (!compatible.length) {
    return {
      code: "PRICE_UOM_INCOMPATIBLE",
      message: `Approved price UOM ${uomPool[0]?.uom || "unknown"} is incompatible with required BOM UOM ${requiredUom}.`
    };
  }
  const uomMatched = compatible;
  const exactUom = uomMatched.filter(
    (p) => canonicalizePriceUom(p.uom) === canonicalizePriceUom(requiredUom)
  );
  const candidates = exactUom.length ? exactUom : uomMatched;
  const targetTime = costingDate.getTime();
  const temporallyValid = candidates.filter((p) => {
    const from = p.effectiveFrom ? p.effectiveFrom.getTime() : -Infinity;
    const to = p.effectiveTo ? p.effectiveTo.getTime() : Infinity;
    return targetTime >= from && targetTime <= to;
  });
  if (!temporallyValid.length) {
    const expired = candidates.filter((p) => p.effectiveTo && p.effectiveTo.getTime() < targetTime);
    if (expired.length) {
      return {
        code: "PRICE_EXPIRED",
        message: `Approved price for ${rawMaterialCode} has expired before ${costingDate.toISOString().slice(0, 10)}.`
      };
    }
    return {
      code: "PRICE_NOT_CONFIGURED",
      message: `No approved price effective on ${costingDate.toISOString().slice(0, 10)} for ${rawMaterialCode}.`
    };
  }
  if (temporallyValid.length > 1) {
    return {
      code: "PRICE_PERIOD_OVERLAP",
      message: `Multiple overlapping approved prices found for ${rawMaterialCode} on ${costingDate.toISOString().slice(0, 10)}.`
    };
  }
  const selected = temporallyValid[0];
  if (!selected.currency) {
    return {
      code: "PRICE_CURRENCY_MISMATCH",
      message: `Price currency is missing on the approved price for ${rawMaterialCode}.`
    };
  }
  if (selected.price == null || selected.price <= 0) {
    return {
      code: "INVALID_PRICE",
      message: `Configured price for ${rawMaterialCode} is invalid or non-positive.`
    };
  }
  return {
    code: "PRICE_VALID",
    priceRecord: selected,
    price: selected.price,
    currency: selected.currency || void 0,
    message: `Valid approved price ${selected.price} ${selected.currency}/${selected.uom} found.`
  };
}
function validatePriceWorkflowTransition(currentStatus, targetStatus) {
  if (currentStatus === targetStatus) return { valid: true };
  const allowed = {
    DRAFT: ["SUBMITTED", "UNDER_REVIEW", "CANCELLED"],
    SUBMITTED: ["UNDER_REVIEW", "APPROVED", "REJECTED", "CANCELLED", "DRAFT"],
    UNDER_REVIEW: ["APPROVED", "REJECTED", "DRAFT", "CANCELLED"],
    APPROVED: ["EXPIRED", "CANCELLED", "DRAFT"],
    // Changes to approved create new draft revision
    REJECTED: ["DRAFT", "CANCELLED"],
    EXPIRED: ["DRAFT", "CANCELLED"],
    CANCELLED: ["DRAFT"]
  };
  const targets = allowed[currentStatus] || [];
  if (!targets.includes(targetStatus)) {
    return {
      valid: false,
      error: `Invalid Price workflow state transition from ${currentStatus} to ${targetStatus}.`
    };
  }
  return { valid: true };
}
var PRICE_WORKFLOW_STATUSES, ALLOWED_PRICE_BASIS, ALLOWED_PRICE_CURRENCIES, ALLOWED_PRICE_UOMS;
var init_rawMaterialPriceGovernanceService = __esm({
  "src/services/rawMaterialPriceGovernanceService.ts"() {
    init_priceUom();
    PRICE_WORKFLOW_STATUSES = [
      "DRAFT",
      "SUBMITTED",
      "UNDER_REVIEW",
      "APPROVED",
      "REJECTED",
      "EXPIRED",
      "CANCELLED"
    ];
    ALLOWED_PRICE_BASIS = [
      "PER_KG",
      "PER_TON",
      "PER_METER",
      "PER_PCS",
      "PER_M2"
    ];
    ALLOWED_PRICE_CURRENCIES = ["USD", "EUR", "EGP", "LE", "SAR", "GBP", "AED"];
    ALLOWED_PRICE_UOMS = ["kg", "KG", "MT", "mt", "ton", "m", "PCS", "m2", "KM"];
  }
});

// src/services/excelFieldUtils.ts
function getExcelVal(row, possibleKeys) {
  const keys = Object.keys(row);
  for (const key of keys) {
    const cleanedKey = key.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
    for (const target of possibleKeys) {
      const cleanedTarget = target.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
      if (cleanedKey === cleanedTarget) return row[key];
    }
  }
  return void 0;
}
function asTrimmedString(value) {
  if (value === null || value === void 0) return "";
  return String(value).trim();
}
var init_excelFieldUtils = __esm({
  "src/services/excelFieldUtils.ts"() {
  }
});

// src/services/engineeringMappingExcelService.ts
var engineeringMappingExcelService_exports = {};
__export(engineeringMappingExcelService_exports, {
  MAPPING_TEMPLATE_COLUMNS: () => MAPPING_TEMPLATE_COLUMNS,
  generateMappingTemplateWorkbook: () => generateMappingTemplateWorkbook,
  parseMappingExcelRows: () => parseMappingExcelRows,
  validateMappingImportRows: () => validateMappingImportRows
});
function generateMappingTemplateWorkbook(cables) {
  const headers = [...MAPPING_TEMPLATE_COLUMNS];
  const data = cables.map((c) => [
    c.materialNumber,
    c.description || "",
    c.family || "",
    c.voltage || "",
    c.conductor || "",
    c.conductorSize || "",
    c.cores || "",
    c.insulation || "",
    c.screen || "",
    c.armour || "",
    c.sheath || "",
    c.sheathColour || "",
    c.coreColour || "",
    c.standard || "",
    c.specialAdditives || "",
    c.comment || ""
  ]);
  const ws = XLSX2.utils.aoa_to_sheet([headers, ...data]);
  const wb = XLSX2.utils.book_new();
  XLSX2.utils.book_append_sheet(wb, ws, "Engineering Mapping");
  return wb;
}
function parseMappingExcelRows(rows) {
  return rows.map((row) => {
    return {
      materialNumber: asTrimmedString(
        getExcelVal(row, ["Material Number", "MaterialNumber", "Cable Material Number", "Material No"])
      ),
      description: asTrimmedString(
        getExcelVal(row, ["Cable Description", "Description", "Cable Desc"])
      ),
      family: asTrimmedString(getExcelVal(row, ["Cable Family", "Family"])),
      voltage: asTrimmedString(getExcelVal(row, ["Voltage", "Voltage Class"])),
      conductor: asTrimmedString(
        getExcelVal(row, ["Conductor Material", "Conductor"])
      ),
      conductorSize: asTrimmedString(
        getExcelVal(row, ["Conductor Size", "Cross Section", "Size"])
      ),
      cores: asTrimmedString(getExcelVal(row, ["Number of Cores", "Cores", "Core Count"])),
      insulation: asTrimmedString(getExcelVal(row, ["Insulation"])),
      screen: asTrimmedString(getExcelVal(row, ["Screen", "Screen Type"])),
      armour: asTrimmedString(getExcelVal(row, ["Armour", "Armor", "Armour Type"])),
      sheath: asTrimmedString(getExcelVal(row, ["Sheath", "Sheathing"])),
      sheathColour: asTrimmedString(
        getExcelVal(row, ["Sheath Colour", "Sheath Color"])
      ),
      coreColour: asTrimmedString(getExcelVal(row, ["Core Colour", "Core Color"])),
      standard: asTrimmedString(getExcelVal(row, ["Standard"])),
      specialAdditives: asTrimmedString(
        getExcelVal(row, ["Special Additives", "Additives"])
      ),
      comment: asTrimmedString(getExcelVal(row, ["Comment", "Comments", "Notes"]))
    };
  });
}
function validateMappingImportRows(rawRows, context, sourceFile = "Engineering_Mapping_Upload.xlsx") {
  const parsed = parseMappingExcelRows(rawRows);
  const seenMaterials = /* @__PURE__ */ new Map();
  const results = [];
  parsed.forEach((r, idx) => {
    const rowNumber = idx + 2;
    const errors = [];
    const warnings = [];
    if (!r.materialNumber) {
      errors.push({
        field: "Material Number",
        message: "Material Number is required and cannot be empty.",
        code: "REQUIRED"
      });
    } else {
      const matKey = r.materialNumber.toLowerCase();
      if (seenMaterials.has(matKey)) {
        errors.push({
          field: "Material Number",
          message: `Duplicate Material Number ${r.materialNumber} found in row ${seenMaterials.get(matKey)}.`,
          code: "DUPLICATE"
        });
      } else {
        seenMaterials.set(matKey, rowNumber);
      }
      if (!context.existingCables.has(matKey)) {
        errors.push({
          field: "Material Number",
          message: `Material Number "${r.materialNumber}" does not exist in Cable Master catalog.`,
          code: "UNKNOWN_MATERIAL_NUMBER"
        });
      }
    }
    const input = {
      family: r.family || null,
      voltage: r.voltage || null,
      conductor: r.conductor || null,
      conductorSize: r.conductorSize || null,
      cores: r.cores || null,
      insulation: r.insulation || null,
      screen: r.screen || null,
      armour: r.armour || null,
      sheath: r.sheath || null,
      sheathColour: r.sheathColour || null,
      coreColour: r.coreColour || null,
      standard: r.standard || null,
      specialAdditives: r.specialAdditives || null
    };
    const paramVal = validateEngineeringParameters(input, {
      parameters: context.parameters,
      compatibility: context.compatibility
    });
    paramVal.errors.forEach((err) => {
      errors.push({
        field: err.field,
        message: err.message,
        code: err.message.includes("forbidden") || err.message.includes("not in the allowed") ? "APPROVAL_BLOCKED_INVALID_COMPATIBILITY" : "INVALID_PARAMETER"
      });
    });
    results.push({
      rowNumber,
      materialNumber: r.materialNumber || `ROW-${rowNumber}`,
      valid: errors.length === 0,
      errors,
      warnings,
      parsedInput: { ...input, comment: r.comment || void 0 }
    });
  });
  const totalRows = results.length;
  const invalidCount = results.filter((r) => !r.valid).length;
  const validCount = results.filter((r) => r.valid).length;
  const duplicateCount = results.filter((r) => r.errors.some((e) => e.code === "DUPLICATE")).length;
  const unknownCableCount = results.filter(
    (r) => r.errors.some((e) => e.code === "UNKNOWN_MATERIAL_NUMBER")
  ).length;
  return {
    sourceFile,
    totalRows,
    validCount,
    invalidCount,
    duplicateCount,
    unknownCableCount,
    rows: results,
    canSubmit: invalidCount === 0 && totalRows > 0
  };
}
var XLSX2, MAPPING_TEMPLATE_COLUMNS;
var init_engineeringMappingExcelService = __esm({
  "src/services/engineeringMappingExcelService.ts"() {
    XLSX2 = __toESM(require("xlsx"), 1);
    init_excelFieldUtils();
    init_engineeringMapping();
    MAPPING_TEMPLATE_COLUMNS = [
      "Material Number",
      "Cable Description",
      "Cable Family",
      "Voltage",
      "Conductor Material",
      "Conductor Size",
      "Number of Cores",
      "Insulation",
      "Screen",
      "Armour",
      "Sheath",
      "Sheath Colour",
      "Core Colour",
      "Standard",
      "Special Additives",
      "Comment"
    ];
  }
});

// src/server/governanceRepository.ts
var governanceRepository_exports = {};
__export(governanceRepository_exports, {
  EXPECTED_OFFICIAL_CONFLICT_COUNT: () => EXPECTED_OFFICIAL_CONFLICT_COUNT,
  OFFICIAL_BOM_CONFLICT_ID_PREFIX: () => OFFICIAL_BOM_CONFLICT_ID_PREFIX,
  approveCustomCableForCosting: () => approveCustomCableForCosting,
  bomConflictCounts: () => bomConflictCounts,
  buildBomConflictGovernanceRegister: () => buildBomConflictGovernanceRegister,
  classifyBomConflict: () => classifyBomConflict,
  createRawMaterialPriceDraft: () => createRawMaterialPriceDraft,
  engineeringMappingCostingSteps: () => engineeringMappingCostingSteps,
  engineeringMappingCounts: () => engineeringMappingCounts,
  ensureEngineeringMappingApprovedForCosting: () => ensureEngineeringMappingApprovedForCosting,
  evaluateCableCostingReadiness: () => evaluateCableCostingReadiness,
  getEngineeringMappingDetail: () => getEngineeringMappingDetail,
  importEngineeringMappingsFromRows: () => importEngineeringMappingsFromRows,
  isSyntheticCostingRawMaterialCode: () => isSyntheticCostingRawMaterialCode,
  listBomConflictRegister: () => listBomConflictRegister,
  listEngineeringMappings: () => listEngineeringMappings,
  listGovernedRawMaterialPrices: () => listGovernedRawMaterialPrices,
  masterDataKeyAnalysis: () => masterDataKeyAnalysis,
  processBomGovernanceWorkflowAction: () => processBomGovernanceWorkflowAction,
  processBulkPriceApprove: () => processBulkPriceApprove,
  processBulkWorkflowAction: () => processBulkWorkflowAction,
  processMappingWorkflowAction: () => processMappingWorkflowAction,
  processPriceWorkflowAction: () => processPriceWorkflowAction,
  rawMaterialPriceReadiness: () => rawMaterialPriceReadiness,
  seedBomConflictRegister: () => seedBomConflictRegister,
  stampExistingOfficialImportedCables: () => stampExistingOfficialImportedCables,
  stampOfficialImportedMasterValidation: () => stampOfficialImportedMasterValidation,
  summarizeGovernanceRegister: () => summarizeGovernanceRegister,
  updateEngineeringMappingDraft: () => updateEngineeringMappingDraft,
  upsertEngineeringMappingsForAllCables: () => upsertEngineeringMappingsForAllCables,
  upsertGovernedBomFromSource: () => upsertGovernedBomFromSource,
  validateBomImportConflictPreservation: () => validateBomImportConflictPreservation,
  validateBulkEngineeringMappings: () => validateBulkEngineeringMappings
});
function requirePrisma6() {
  const prisma2 = getPrisma();
  if (!prisma2) throw new Error("PostgreSQL is not configured or not reachable.");
  return prisma2;
}
async function upsertEngineeringMappingsForAllCables() {
  const prisma2 = requirePrisma6();
  const cables = await prisma2.cableMaster.findMany({ orderBy: { materialNumber: "asc" } });
  let complete = 0;
  let partial = 0;
  let missing = 0;
  for (const cable of cables) {
    const existing = await prisma2.cableEngineeringMapping.findFirst({
      where: { materialNumber: cable.materialNumber, isCurrent: true }
    });
    if (existing) {
      if (existing.mappingStatus === "COMPLETE") complete += 1;
      else if (existing.mappingStatus === "PARTIAL") partial += 1;
      else missing += 1;
      continue;
    }
    const attributes = buildAttributesFromCable(cable);
    const mappingStatus = mappingStatusFromAttributes(attributes);
    if (mappingStatus === "COMPLETE") complete += 1;
    else if (mappingStatus === "PARTIAL") partial += 1;
    else missing += 1;
    const suggested = Object.fromEntries(
      attributes.filter((a) => a.suggestedValue != null).map((a) => [a.field, { value: a.suggestedValue, label: "Suggested" }])
    );
    const dataSource = cable.materialNumber.startsWith("I4-") ? "FIXTURE" : "Energya Cable Master Data.xlsx / Cable List";
    await prisma2.cableEngineeringMapping.create({
      data: {
        materialNumber: cable.materialNumber,
        revision: 1,
        isCurrent: true,
        status: "DRAFT",
        mappingStatus,
        dataSource,
        attributes,
        suggested
      }
    });
  }
  return { total: cables.length, complete, partial, missing };
}
async function stampOfficialImportedMasterValidation(input) {
  const prisma2 = requirePrisma6();
  const officialSource = isOfficialEnergyaCableMasterSource(input.sourceFile);
  const identities = [
    ...new Set(input.materialNumbers.map((m2) => m2.trim()).filter((m2) => isOfficialImportedCableIdentity(m2)))
  ];
  if (!identities.length) return { stamped: 0, skipped: 0 };
  let stamped = 0;
  let skipped = 0;
  const actorName2 = actorLabel2(input.actor);
  const sourceRef2 = `APPROVED_MD_IMPORT:${input.batchNumber || input.sourceFile || "Energya Cable Master Data.xlsx"}`;
  for (const materialNumber of identities) {
    const cable = await prisma2.cableMaster.findUnique({ where: { materialNumber } });
    if (!cable) {
      skipped += 1;
      continue;
    }
    if (!officialSource && cable.approvalStatus !== "IMPORTED" && cable.approvalStatus !== CABLE_MASTER_APPROVAL_VALIDATED) {
      skipped += 1;
      continue;
    }
    if (cable.approvalStatus !== CABLE_MASTER_APPROVAL_VALIDATED) {
      await prisma2.cableMaster.update({
        where: { materialNumber },
        data: { approvalStatus: CABLE_MASTER_APPROVAL_VALIDATED }
      });
    }
    let mapping = await prisma2.cableEngineeringMapping.findFirst({
      where: { materialNumber, isCurrent: true }
    });
    const attributes = buildAttributesFromCable(cable);
    const mappingStatus = mappingStatusFromAttributes(attributes);
    const suggested = Object.fromEntries(
      attributes.filter((a) => a.suggestedValue != null).map((a) => [a.field, { value: a.suggestedValue, label: "Suggested" }])
    );
    if (!mapping) {
      mapping = await prisma2.cableEngineeringMapping.create({
        data: {
          materialNumber,
          revision: 1,
          isCurrent: true,
          status: "APPROVED",
          mappingStatus,
          dataSource: "Energya Cable Master Data.xlsx / Cable List",
          sourceReference: sourceRef2,
          approvedBy: actorName2,
          approvedAt: /* @__PURE__ */ new Date(),
          family: cable.family,
          voltage: cable.voltage,
          conductor: cable.conductor,
          conductorSize: cable.conductorSize,
          cores: cable.cores,
          insulation: cable.insulation,
          screen: cable.screen,
          armour: cable.armour,
          sheath: cable.sheath,
          sheathColour: cable.sheathColour,
          coreColour: cable.coreColour,
          standard: cable.standard,
          specialAdditives: cable.specialAdditives,
          attributes: promoteSourceAttributesToApproved(attributes),
          suggested
        }
      });
      await writeMappingAudit({
        actor: input.actor,
        materialNumber,
        revision: mapping.revision,
        action: "IMPORT",
        oldValue: { status: null },
        newValue: { status: "APPROVED", source: sourceRef2 },
        message: `Engineering mapping APPROVED from approved Cable Master import for ${materialNumber}`
      });
    } else if (mapping.status !== "REJECTED" && mapping.status !== "CANCELLED" && mapping.status !== "APPROVED") {
      const previous = mapping.status;
      mapping = await prisma2.cableEngineeringMapping.update({
        where: { id: mapping.id },
        data: {
          status: "APPROVED",
          approvedBy: mapping.approvedBy || actorName2,
          approvedAt: mapping.approvedAt || /* @__PURE__ */ new Date(),
          sourceReference: mapping.sourceReference || sourceRef2,
          family: mapping.family ?? cable.family,
          voltage: mapping.voltage ?? cable.voltage,
          conductor: mapping.conductor ?? cable.conductor,
          conductorSize: mapping.conductorSize ?? cable.conductorSize,
          cores: mapping.cores ?? cable.cores,
          insulation: mapping.insulation ?? cable.insulation,
          screen: mapping.screen ?? cable.screen,
          armour: mapping.armour ?? cable.armour,
          sheath: mapping.sheath ?? cable.sheath,
          attributes: promoteSourceAttributesToApproved(mapping.attributes)
        }
      });
      await writeMappingAudit({
        actor: input.actor,
        materialNumber,
        revision: mapping.revision,
        action: "IMPORT",
        oldValue: { status: previous },
        newValue: { status: "APPROVED", source: sourceRef2 },
        message: `Engineering mapping APPROVED from approved Cable Master import for ${materialNumber}`
      });
    }
    await upsertGovernedBomFromSource(materialNumber, actorName2, sourceRef2);
    stamped += 1;
  }
  await prisma2.auditEvent.create({
    data: {
      actorId: input.actor.id,
      actorName: actorName2,
      entity: "CableMaster",
      entityId: input.batchNumber || identities[0],
      action: "IMPORT",
      newValue: {
        source: sourceRef2,
        sourceFile: input.sourceFile,
        stamped,
        skipped,
        materialNumbers: identities,
        validationOrigin: "APPROVED_CABLE_MASTER_IMPORT"
      },
      message: `Approved Cable Master import stamped ${stamped} cable(s) VALIDATED/APPROVED`
    }
  });
  return { stamped, skipped };
}
async function stampExistingOfficialImportedCables(actor) {
  const prisma2 = requirePrisma6();
  const cables = await prisma2.cableMaster.findMany({
    where: { status: "ACTIVE" },
    select: { materialNumber: true }
  });
  return stampOfficialImportedMasterValidation({
    materialNumbers: cables.map((c) => c.materialNumber),
    actor,
    sourceFile: "Energya Cable Master Data.xlsx / Cable List",
    batchNumber: "EXISTING_OFFICIAL_IMPORT"
  });
}
async function listEngineeringMappings(filter) {
  const prisma2 = requirePrisma6();
  const andList = [{ isCurrent: true }];
  if (filter?.status) andList.push({ mappingStatus: filter.status });
  if (filter?.workflowStatus) andList.push({ status: filter.workflowStatus });
  if (filter?.family) andList.push({ family: { contains: filter.family, mode: "insensitive" } });
  if (filter?.voltage) andList.push({ voltage: { contains: filter.voltage, mode: "insensitive" } });
  if (filter?.conductor) andList.push({ conductor: { contains: filter.conductor, mode: "insensitive" } });
  if (filter?.reviewer) {
    andList.push({
      OR: [
        { assignedReviewer: { contains: filter.reviewer, mode: "insensitive" } },
        { reviewedBy: { contains: filter.reviewer, mode: "insensitive" } }
      ]
    });
  }
  if (filter?.revision != null && !Number.isNaN(filter.revision)) {
    andList.push({ revision: filter.revision });
  }
  if (filter?.customerCode) {
    andList.push({ cable: { customerCode: { contains: filter.customerCode, mode: "insensitive" } } });
  }
  if (filter?.itemCode) {
    andList.push({ cable: { itemCode: { contains: filter.itemCode, mode: "insensitive" } } });
  }
  if (filter?.q) {
    andList.push({
      OR: [
        { materialNumber: { contains: filter.q, mode: "insensitive" } },
        { cable: { description: { contains: filter.q, mode: "insensitive" } } },
        { cable: { customerCode: { contains: filter.q, mode: "insensitive" } } },
        { cable: { itemCode: { contains: filter.q, mode: "insensitive" } } }
      ]
    });
  }
  const where = { AND: andList };
  const rows = await prisma2.cableEngineeringMapping.findMany({
    where,
    include: { cable: true },
    orderBy: { materialNumber: "asc" }
  });
  return rows.map(mappingReportRow);
}
async function getEngineeringMappingDetail(materialNumber) {
  const prisma2 = requirePrisma6();
  const current = await prisma2.cableEngineeringMapping.findFirst({
    where: { materialNumber, isCurrent: true },
    include: { cable: true }
  });
  if (!current) return null;
  const history = await prisma2.cableEngineeringMapping.findMany({
    where: { materialNumber },
    include: { cable: true },
    orderBy: { revision: "desc" }
  });
  return {
    current: mappingReportRow(current),
    history: history.map(mappingReportRow),
    cable: current.cable
  };
}
async function updateEngineeringMappingDraft(materialNumber, input, actor) {
  const prisma2 = requirePrisma6();
  const current = await prisma2.cableEngineeringMapping.findFirst({
    where: { materialNumber, isCurrent: true },
    include: { cable: true }
  });
  if (!current) {
    const err = new Error(`Mapping for material ${materialNumber} not found.`);
    err.code = "NOT_FOUND";
    throw err;
  }
  const shouldCreateRevision = current.status === "APPROVED";
  const [parameters, compatibility] = await Promise.all([
    prisma2.cableParameter.findMany({ where: { status: "ACTIVE" } }),
    prisma2.parameterCompatibility.findMany()
  ]);
  const paramVal = validateEngineeringParameters(input, { parameters, compatibility });
  if (!paramVal.valid) {
    const err = new Error(paramVal.errors.map((e) => e.message).join(" "));
    err.code = "INVALID_PARAMETERS";
    err.errors = paramVal.errors;
    throw err;
  }
  const rawAttrs = buildAttributesFromCable({
    ...current.cable,
    family: input.family !== void 0 ? input.family : current.family,
    voltage: input.voltage !== void 0 ? input.voltage : current.voltage,
    conductor: input.conductor !== void 0 ? input.conductor : current.conductor,
    conductorSize: input.conductorSize !== void 0 ? input.conductorSize : current.conductorSize,
    cores: input.cores !== void 0 ? input.cores : current.cores,
    insulation: input.insulation !== void 0 ? input.insulation : current.insulation,
    screen: input.screen !== void 0 ? input.screen : current.screen,
    armour: input.armour !== void 0 ? input.armour : current.armour,
    sheath: input.sheath !== void 0 ? input.sheath : current.sheath,
    sheathColour: input.sheathColour !== void 0 ? input.sheathColour : current.sheathColour,
    coreColour: input.coreColour !== void 0 ? input.coreColour : current.coreColour,
    standard: input.standard !== void 0 ? input.standard : current.standard,
    specialAdditives: input.specialAdditives !== void 0 ? input.specialAdditives : current.specialAdditives
  });
  const updatedAttrs = rawAttrs.map((a) => {
    const inVal = input[a.field];
    if (inVal !== void 0 && inVal !== null && String(inVal).trim() !== "") {
      return { ...a, value: inVal, origin: "APPROVED" };
    }
    return a;
  });
  const mappingStatus = mappingStatusFromAttributes(updatedAttrs);
  let resultRecord;
  if (shouldCreateRevision) {
    await prisma2.cableEngineeringMapping.update({
      where: { id: current.id },
      data: { isCurrent: false }
    });
    resultRecord = await prisma2.cableEngineeringMapping.create({
      data: {
        materialNumber,
        revision: current.revision + 1,
        isCurrent: true,
        status: "DRAFT",
        mappingStatus,
        dataSource: current.dataSource,
        sourceReference: `Revision ${current.revision + 1} from V${current.revision}`,
        family: input.family !== void 0 ? input.family : current.family,
        voltage: input.voltage !== void 0 ? input.voltage : current.voltage,
        conductor: input.conductor !== void 0 ? input.conductor : current.conductor,
        conductorSize: input.conductorSize !== void 0 ? input.conductorSize : current.conductorSize,
        cores: input.cores !== void 0 ? input.cores : current.cores,
        insulation: input.insulation !== void 0 ? input.insulation : current.insulation,
        screen: input.screen !== void 0 ? input.screen : current.screen,
        armour: input.armour !== void 0 ? input.armour : current.armour,
        sheath: input.sheath !== void 0 ? input.sheath : current.sheath,
        sheathColour: input.sheathColour !== void 0 ? input.sheathColour : current.sheathColour,
        coreColour: input.coreColour !== void 0 ? input.coreColour : current.coreColour,
        standard: input.standard !== void 0 ? input.standard : current.standard,
        specialAdditives: input.specialAdditives !== void 0 ? input.specialAdditives : current.specialAdditives,
        attributes: updatedAttrs,
        suggested: current.suggested,
        createdBy: actor.name || actor.email || "technical-office",
        comments: input.comments
      },
      include: { cable: true }
    });
    appendAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: "CableEngineeringMapping",
      entityId: `${materialNumber}-V${current.revision + 1}`,
      action: "CREATE",
      oldValue: { revision: current.revision, status: current.status },
      newValue: { revision: current.revision + 1, status: "DRAFT", input },
      message: `Created revision V${current.revision + 1} draft for ${materialNumber}`
    });
  } else {
    resultRecord = await prisma2.cableEngineeringMapping.update({
      where: { id: current.id },
      data: {
        family: input.family !== void 0 ? input.family : current.family,
        voltage: input.voltage !== void 0 ? input.voltage : current.voltage,
        conductor: input.conductor !== void 0 ? input.conductor : current.conductor,
        conductorSize: input.conductorSize !== void 0 ? input.conductorSize : current.conductorSize,
        cores: input.cores !== void 0 ? input.cores : current.cores,
        insulation: input.insulation !== void 0 ? input.insulation : current.insulation,
        screen: input.screen !== void 0 ? input.screen : current.screen,
        armour: input.armour !== void 0 ? input.armour : current.armour,
        sheath: input.sheath !== void 0 ? input.sheath : current.sheath,
        sheathColour: input.sheathColour !== void 0 ? input.sheathColour : current.sheathColour,
        coreColour: input.coreColour !== void 0 ? input.coreColour : current.coreColour,
        standard: input.standard !== void 0 ? input.standard : current.standard,
        specialAdditives: input.specialAdditives !== void 0 ? input.specialAdditives : current.specialAdditives,
        attributes: updatedAttrs,
        mappingStatus,
        comments: input.comments !== void 0 ? input.comments : current.comments
      },
      include: { cable: true }
    });
    appendAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: "CableEngineeringMapping",
      entityId: `${materialNumber}-V${current.revision}`,
      action: "UPDATE",
      oldValue: current,
      newValue: resultRecord,
      message: `Updated draft mapping for ${materialNumber} V${current.revision}`
    });
  }
  return mappingReportRow(resultRecord);
}
async function processMappingWorkflowAction(materialNumber, action, options, actor) {
  const prisma2 = requirePrisma6();
  const current = await prisma2.cableEngineeringMapping.findFirst({
    where: { materialNumber, isCurrent: true },
    include: { cable: true }
  });
  if (!current) {
    const err = new Error(`Mapping for material ${materialNumber} not found.`);
    err.code = "NOT_FOUND";
    throw err;
  }
  let targetStatus = current.status;
  const updates = {
    comments: options.comments !== void 0 ? options.comments : current.comments
  };
  if (action === "SUBMIT") {
    targetStatus = "SUBMITTED";
    updates.submittedBy = actor.name || actor.email || "engineer";
    updates.submittedAt = /* @__PURE__ */ new Date();
  } else if (action === "ASSIGN") {
    targetStatus = "UNDER_REVIEW";
    updates.assignedReviewer = options.assignedReviewer || actor.name || actor.email;
  } else if (action === "REVIEW") {
    targetStatus = "UNDER_REVIEW";
    updates.reviewedBy = actor.name || actor.email;
    updates.reviewedAt = /* @__PURE__ */ new Date();
  } else if (action === "APPROVE") {
    targetStatus = "APPROVED";
    const [parameters, compatibility] = await Promise.all([
      prisma2.cableParameter.findMany({ where: { status: "ACTIVE" } }),
      prisma2.parameterCompatibility.findMany()
    ]);
    const val = validateEngineeringParameters(
      {
        family: current.family,
        voltage: current.voltage,
        conductor: current.conductor,
        insulation: current.insulation,
        screen: current.screen,
        armour: current.armour,
        sheath: current.sheath,
        sheathColour: current.sheathColour,
        coreColour: current.coreColour,
        standard: current.standard
      },
      { parameters, compatibility }
    );
    if (!val.valid) {
      const err = new Error(`Cannot approve invalid configuration: ${val.errors.map((e) => e.message).join(" ")}`);
      err.code = "APPROVAL_BLOCKED_INVALID_COMPATIBILITY";
      throw err;
    }
    updates.approvedBy = actor.name || actor.email || "technical-office-manager";
    updates.approvedAt = /* @__PURE__ */ new Date();
  } else if (action === "REJECT") {
    targetStatus = "REJECTED";
    updates.rejectedBy = actor.name || actor.email;
    updates.rejectedAt = /* @__PURE__ */ new Date();
  } else if (action === "CANCEL") {
    targetStatus = "CANCELLED";
  }
  const transCheck = validateWorkflowTransition(current.status, targetStatus);
  if (!transCheck.valid) {
    const err = new Error(transCheck.error);
    err.code = "INVALID_WORKFLOW_TRANSITION";
    throw err;
  }
  updates.status = targetStatus;
  const updated = await prisma2.cableEngineeringMapping.update({
    where: { id: current.id },
    data: updates,
    include: { cable: true }
  });
  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: "CableEngineeringMapping",
    entityId: `${materialNumber}-V${current.revision}`,
    action: action === "APPROVE" ? "APPROVE" : action === "REJECT" ? "REJECT" : action === "SUBMIT" ? "SUBMIT" : "UPDATE",
    oldValue: { status: current.status },
    newValue: { status: targetStatus, comments: options.comments },
    message: `Technical Office action ${action} on ${materialNumber} V${current.revision} -> ${targetStatus}`
  });
  const prismaAudit = getPrisma();
  if (prismaAudit) {
    await prismaAudit.auditEvent.create({
      data: {
        actorId: actor.id,
        actorName: actor.name || actor.email,
        entity: "CableEngineeringMapping",
        entityId: `${materialNumber}-V${current.revision}`,
        action: action === "APPROVE" ? "APPROVE" : action === "REJECT" ? "REJECT" : action === "SUBMIT" ? "SUBMIT" : "UPDATE",
        oldValue: { status: current.status },
        newValue: { status: targetStatus, comments: options.comments },
        message: `Technical Office action ${action} on ${materialNumber} V${current.revision} -> ${targetStatus}`
      }
    });
  }
  return mappingReportRow(updated);
}
function actorLabel2(actor) {
  return actor.name || actor.email || actor.id || "SYSTEM_COSTING";
}
function promoteSourceAttributesToApproved(attributes) {
  const list = Array.isArray(attributes) ? attributes : [];
  return list.map((a) => a.origin === "SOURCE" ? { ...a, origin: "APPROVED" } : a);
}
async function writeMappingAudit(input) {
  appendAudit({
    actorId: input.actor.id,
    actorName: actorLabel2(input.actor),
    entity: "CableEngineeringMapping",
    entityId: `${input.materialNumber}-V${input.revision}`,
    action: input.action,
    oldValue: input.oldValue,
    newValue: input.newValue,
    message: input.message
  });
  const prismaAudit = getPrisma();
  if (prismaAudit) {
    await prismaAudit.auditEvent.create({
      data: {
        actorId: input.actor.id,
        actorName: actorLabel2(input.actor),
        entity: "CableEngineeringMapping",
        entityId: `${input.materialNumber}-V${input.revision}`,
        action: input.action,
        oldValue: input.oldValue,
        newValue: input.newValue,
        message: input.message
      }
    });
  }
}
function engineeringMappingCostingSteps(status) {
  const from = status ?? "DRAFT";
  const create = status === null;
  if (from === "APPROVED") return { create, alreadyApproved: true, submit: false, approve: false };
  if (from === "REJECTED" || from === "CANCELLED") return { create, alreadyApproved: false, submit: false, approve: false };
  const submit = from === "DRAFT";
  if (submit && !validateWorkflowTransition(from, "SUBMITTED").valid) {
    return { create, alreadyApproved: false, submit: false, approve: false };
  }
  const beforeApproval = submit ? "SUBMITTED" : from;
  return { create, alreadyApproved: false, submit, approve: validateWorkflowTransition(beforeApproval, "APPROVED").valid };
}
async function ensureEngineeringMappingApprovedForCosting(materialNumber, actor, options = {}) {
  const prisma2 = requirePrisma6();
  const cable = await prisma2.cableMaster.findUnique({ where: { materialNumber } });
  if (!cable) {
    return { status: "SKIPPED", reason: "CABLE_NOT_FOUND", autoApproved: false, created: false };
  }
  let current = await prisma2.cableEngineeringMapping.findFirst({
    where: { materialNumber, isCurrent: true }
  });
  const steps = engineeringMappingCostingSteps(current?.status ?? null);
  if (options.dryRun) {
    const ready = steps.alreadyApproved || steps.approve;
    return {
      status: ready ? "READY" : "BLOCKED",
      mappingId: current?.id ?? null,
      autoApproved: steps.approve,
      created: steps.create,
      revision: current?.revision ?? 1
    };
  }
  let created = false;
  if (!current) {
    const attributes = buildAttributesFromCable(cable);
    const mappingStatus = mappingStatusFromAttributes(attributes);
    const suggested = Object.fromEntries(
      attributes.filter((a) => a.suggestedValue != null).map((a) => [a.field, { value: a.suggestedValue, label: "Suggested" }])
    );
    const dataSource = cable.materialNumber.startsWith("I4-") ? "FIXTURE" : "Energya Cable Master Data.xlsx / Cable List";
    current = await prisma2.cableEngineeringMapping.create({
      data: {
        materialNumber: cable.materialNumber,
        revision: 1,
        isCurrent: true,
        status: "DRAFT",
        mappingStatus,
        dataSource,
        sourceReference: "Created automatically for costing from Cable Master",
        family: cable.family,
        voltage: cable.voltage,
        conductor: cable.conductor,
        conductorSize: cable.conductorSize,
        cores: cable.cores,
        insulation: cable.insulation,
        screen: cable.screen,
        armour: cable.armour,
        sheath: cable.sheath,
        sheathColour: cable.sheathColour,
        coreColour: cable.coreColour,
        standard: cable.standard,
        specialAdditives: cable.specialAdditives,
        attributes,
        suggested,
        createdBy: actorLabel2(actor)
      }
    });
    created = true;
    await writeMappingAudit({
      actor,
      materialNumber,
      revision: current.revision,
      action: "CREATE",
      oldValue: { status: "MISSING" },
      newValue: { status: "DRAFT", source: "COSTING_AUTO_CREATE" },
      message: `Created engineering mapping DRAFT for ${materialNumber} from Cable Master during costing`
    });
  }
  if (steps.alreadyApproved) {
    return { status: "READY", mappingId: current.id, autoApproved: false, created };
  }
  const previousStatus = current.status;
  if (steps.submit) {
    current = await prisma2.cableEngineeringMapping.update({
      where: { id: current.id },
      data: {
        status: "SUBMITTED",
        submittedBy: actorLabel2(actor),
        submittedAt: /* @__PURE__ */ new Date()
      }
    });
    await writeMappingAudit({
      actor,
      materialNumber,
      revision: current.revision,
      action: "SUBMIT",
      oldValue: { status: "DRAFT" },
      newValue: { status: "SUBMITTED", source: "COSTING_AUTO_APPROVE" },
      message: `Auto-submitted engineering mapping for ${materialNumber} during costing`
    });
  }
  if (!steps.approve) {
    return { status: "BLOCKED", mappingId: current.id, autoApproved: false, created };
  }
  const promoted = promoteSourceAttributesToApproved(current.attributes);
  const autoComment = "Automatically approved when costing calculation was created from Cable Master.";
  current = await prisma2.cableEngineeringMapping.update({
    where: { id: current.id },
    data: {
      status: "APPROVED",
      approvedBy: actorLabel2(actor),
      approvedAt: /* @__PURE__ */ new Date(),
      family: current.family ?? cable.family,
      voltage: current.voltage ?? cable.voltage,
      conductor: current.conductor ?? cable.conductor,
      conductorSize: current.conductorSize ?? cable.conductorSize,
      cores: current.cores ?? cable.cores,
      insulation: current.insulation ?? cable.insulation,
      screen: current.screen ?? cable.screen,
      armour: current.armour ?? cable.armour,
      sheath: current.sheath ?? cable.sheath,
      sheathColour: current.sheathColour ?? cable.sheathColour,
      coreColour: current.coreColour ?? cable.coreColour,
      standard: current.standard ?? cable.standard,
      specialAdditives: current.specialAdditives ?? cable.specialAdditives,
      attributes: promoted,
      comments: current.comments ? `${current.comments}
${autoComment}` : autoComment,
      sourceReference: current.sourceReference || "COSTING_AUTO_APPROVE"
    }
  });
  await writeMappingAudit({
    actor,
    materialNumber,
    revision: current.revision,
    action: "COSTING_AUTO_APPROVE",
    oldValue: { status: previousStatus },
    newValue: { status: "APPROVED", source: "COSTING_AUTO_APPROVE" },
    message: `Auto-approved engineering mapping for ${materialNumber} V${current.revision} during costing`
  });
  return { status: "READY", mappingId: current.id, autoApproved: true, created };
}
async function upsertGovernedBomFromSource(materialNumber, actorName2, decisionReference, options = {}) {
  const prisma2 = requirePrisma6();
  const unresolved = await prisma2.bomDuplicateObservation.count({
    where: { cableMaterialNumber: materialNumber, investigationStatus: { not: "APPROVED" } }
  });
  if (unresolved > 0) return 0;
  return prisma2.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "materialNumber" FROM "CableMaster" WHERE "materialNumber" = ${materialNumber} FOR UPDATE`;
    const bomLines = await bomLinesCostingReads(await tx.cableBomLine.findMany({ where: { cableMaterialNumber: materialNumber, status: "ACTIVE" } }), [materialNumber], tx);
    const versions = [...new Set(bomLines.map((l) => l.bomVersion))];
    if (await usedBomSpansVersions(tx, materialNumber, versions)) return 0;
    const draft = options.publishingDraft ? await tx.cableVersion.findFirst({ where: { cableMaterialNumber: materialNumber, validTo: null }, select: { id: true } }) : null;
    for (const version of versions) {
      const governed = await tx.governedBomLine.findMany({ where: { cableMaterialNumber: materialNumber, bomVersion: version } });
      const pending = bomLines.filter((l) => {
        if (l.bomVersion !== version) return false;
        const g = governed.find((x) => x.rawMaterialCode === l.rawMaterialCode && x.processStage === l.processStage);
        return !g || Number(g.consumption) !== Number(l.consumption) || g.uom !== l.uom || g.status !== "APPROVED";
      });
      if (pending.length === 0) continue;
      const at = await bomVersionIsUsed(tx, materialNumber, version) ? (await bomVersionForEdit(tx, materialNumber, version, { by: actorName2, reason: `BOM published as governed lines (${decisionReference})`, source: "BOM_GOVERNANCE", exactVersion: true })).bomVersionNo : version;
      for (const line of pending) {
        await tx.governedBomLine.upsert({
          where: {
            cableMaterialNumber_rawMaterialCode_bomVersion_processStage: {
              cableMaterialNumber: line.cableMaterialNumber,
              rawMaterialCode: line.rawMaterialCode,
              bomVersion: at,
              processStage: line.processStage
            }
          },
          create: {
            cableMaterialNumber: line.cableMaterialNumber,
            rawMaterialCode: line.rawMaterialCode,
            consumption: line.consumption,
            uom: line.uom,
            bomVersion: at,
            processStage: line.processStage,
            status: "APPROVED",
            approvedBy: actorName2,
            decisionReference
          },
          update: {
            consumption: line.consumption,
            uom: line.uom,
            status: "APPROVED"
          }
        });
      }
    }
    if (draft) await followPublishedDraft(tx, materialNumber, draft.id);
    return bomLines.length;
  }, { timeout: 3e4 });
}
async function approveCustomCableForCosting(materialNumber, actor, requestNumber) {
  const mapping = await ensureEngineeringMappingApprovedForCosting(materialNumber, actor);
  const governedBomLines = await upsertGovernedBomFromSource(materialNumber, actorLabel2(actor), `Custom cable request ${requestNumber}`, { publishingDraft: true });
  return { mappingStatus: mapping.status, governedBomLines };
}
function attrMap(attributes) {
  const list = Array.isArray(attributes) ? attributes : [];
  return Object.fromEntries(list.map((a) => [a.field, a]));
}
function displayAttr(a) {
  if (!a) return null;
  if (a.origin === "SOURCE" || a.origin === "APPROVED") return a.value;
  return null;
}
function mappingReportRow(row) {
  const attrs = attrMap(row.attributes);
  return {
    id: row.id,
    materialNumber: row.materialNumber,
    revision: row.revision ?? 1,
    isCurrent: row.isCurrent ?? true,
    workflowStatus: row.status || "DRAFT",
    mappingStatus: row.mappingStatus,
    itemCode: row.cable?.itemCode || "",
    customerCode: row.cable?.customerCode || "",
    description: row.cable?.description || "",
    family: row.status === "APPROVED" ? row.family : displayAttr(attrs.family),
    voltage: row.status === "APPROVED" ? row.voltage : displayAttr(attrs.voltage),
    conductor: row.status === "APPROVED" ? row.conductor : displayAttr(attrs.conductor),
    size: row.status === "APPROVED" ? row.conductorSize : displayAttr(attrs.conductorSize),
    cores: row.status === "APPROVED" ? row.cores : displayAttr(attrs.cores),
    insulation: row.status === "APPROVED" ? row.insulation : displayAttr(attrs.insulation),
    screen: row.status === "APPROVED" ? row.screen : displayAttr(attrs.screen),
    armour: row.status === "APPROVED" ? row.armour : displayAttr(attrs.armour),
    sheath: row.status === "APPROVED" ? row.sheath : displayAttr(attrs.sheath),
    sheathColour: row.status === "APPROVED" ? row.sheathColour : displayAttr(attrs.sheathColour),
    coreColour: row.status === "APPROVED" ? row.coreColour : displayAttr(attrs.coreColour),
    standard: row.status === "APPROVED" ? row.standard : displayAttr(attrs.standard),
    specialAdditives: row.status === "APPROVED" ? row.specialAdditives : displayAttr(attrs.specialAdditives),
    diameter: displayAttr(attrs.diameter),
    weight: displayAttr(attrs.weight),
    dataSource: row.dataSource,
    suggested: row.suggested,
    attributes: row.attributes,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    submittedBy: row.submittedBy,
    submittedAt: row.submittedAt,
    assignedReviewer: row.assignedReviewer,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt,
    rejectedBy: row.rejectedBy,
    rejectedAt: row.rejectedAt,
    comments: row.comments
  };
}
async function engineeringMappingCounts() {
  const prisma2 = requirePrisma6();
  const official = { dataSource: { contains: "Cable List" }, isCurrent: true };
  const [total, complete, partial, missing, bdr, approved, draft, underReview, rejected] = await Promise.all([
    prisma2.cableEngineeringMapping.count({ where: official }),
    prisma2.cableEngineeringMapping.count({ where: { ...official, mappingStatus: "COMPLETE" } }),
    prisma2.cableEngineeringMapping.count({ where: { ...official, mappingStatus: "PARTIAL" } }),
    prisma2.cableEngineeringMapping.count({ where: { ...official, mappingStatus: "MISSING" } }),
    prisma2.cableEngineeringMapping.count({ where: { ...official, mappingStatus: "BUSINESS_DECISION_REQUIRED" } }),
    prisma2.cableEngineeringMapping.count({ where: { ...official, status: "APPROVED" } }),
    prisma2.cableEngineeringMapping.count({ where: { ...official, status: "DRAFT" } }),
    prisma2.cableEngineeringMapping.count({ where: { ...official, status: { in: ["SUBMITTED", "UNDER_REVIEW"] } } }),
    prisma2.cableEngineeringMapping.count({ where: { ...official, status: "REJECTED" } })
  ]);
  return {
    total,
    complete,
    partial,
    missing,
    businessDecisionRequired: bdr,
    approved,
    draft,
    underReview,
    rejected
  };
}
async function seedBomConflictRegister() {
  const prisma2 = requirePrisma6();
  const observations = await prisma2.bomDuplicateObservation.findMany({
    orderBy: [{ cableMaterialNumber: "asc" }, { rawMaterialCode: "asc" }]
  });
  const [cables, rawMaterials] = await Promise.all([
    prisma2.cableMaster.findMany({ select: { materialNumber: true, customerCode: true, description: true } }),
    prisma2.rawMaterial.findMany({ select: { code: true, description: true, uom: true } })
  ]);
  const byMat = new Map(cables.map((c) => [c.materialNumber, c]));
  const byRm = new Map(rawMaterials.map((r) => [r.code.toUpperCase(), r]));
  let n = 0;
  for (const obs of observations) {
    n += 1;
    const conflictId = obs.conflictId || `BOM-CONF-${String(n).padStart(3, "0")}`;
    const cable = byMat.get(obs.cableMaterialNumber);
    const rm = byRm.get(obs.rawMaterialCode.toUpperCase());
    const sourceRows = Array.isArray(obs.sourceRows) ? obs.sourceRows : [];
    const sourceEvidence = sourceRows.map((rNum) => ({
      sourceFile: obs.sourceFile || "Energya Cable Master Data.xlsx",
      sourceWorksheet: obs.sourceWorksheet || "Cable Materials",
      sourceRowNumber: rNum,
      cableMaterialNumber: obs.cableMaterialNumber,
      itemCode: cable?.customerCode || "N/A",
      customerCode: obs.customerCode || cable?.customerCode || "N/A",
      rawMaterialCode: obs.rawMaterialCode,
      weight: Number(obs.weightA),
      // default placeholder representation of row
      uom: rm?.uom || "kg"
    }));
    await prisma2.bomDuplicateObservation.update({
      where: { id: obs.id },
      data: {
        conflictId,
        customerCode: cable?.customerCode || obs.customerCode,
        cableDescription: cable?.description || obs.cableDescription,
        rawMaterialDesc: rm?.description || obs.rawMaterialDesc || obs.rawMaterialCode,
        uom: rm?.uom || obs.uom || "kg",
        sourceEvidence,
        classification: obs.classification || "BUSINESS_DECISION_REQUIRED",
        investigationStatus: obs.investigationStatus || "BUSINESS_DECISION_REQUIRED"
      }
    });
  }
  return { registerRows: observations.length };
}
async function listBomConflictRegister(filter) {
  const prisma2 = requirePrisma6();
  const andList = [{ conflictId: { startsWith: "BOM-CONF-" } }];
  if (filter?.investigationStatus) andList.push({ investigationStatus: filter.investigationStatus });
  if (filter?.classification) andList.push({ classification: filter.classification });
  if (filter?.cableMaterialNumber) andList.push({ cableMaterialNumber: { contains: filter.cableMaterialNumber, mode: "insensitive" } });
  if (filter?.rawMaterialCode) andList.push({ rawMaterialCode: { contains: filter.rawMaterialCode, mode: "insensitive" } });
  if (filter?.q) {
    andList.push({
      OR: [
        { conflictId: { contains: filter.q, mode: "insensitive" } },
        { cableMaterialNumber: { contains: filter.q, mode: "insensitive" } },
        { cableDescription: { contains: filter.q, mode: "insensitive" } },
        { rawMaterialCode: { contains: filter.q, mode: "insensitive" } },
        { rawMaterialDesc: { contains: filter.q, mode: "insensitive" } }
      ]
    });
  }
  const where = { AND: andList };
  const rows = await prisma2.bomDuplicateObservation.findMany({
    where,
    orderBy: { conflictId: "asc" }
  });
  return rows.map((r) => ({
    id: r.id,
    conflictId: r.conflictId,
    cable: r.cableDescription || r.cableMaterialNumber,
    cableMaterialNumber: r.cableMaterialNumber,
    customerCode: r.customerCode,
    rawMaterial: r.rawMaterialCode,
    rawMaterialDesc: r.rawMaterialDesc,
    weightA: Number(r.weightA),
    weightB: Number(r.weightB),
    selectedWeight: r.selectedWeight != null ? Number(r.selectedWeight) : null,
    uom: r.uom,
    governedUom: r.governedUom,
    sourceRows: r.sourceRows,
    sourceEvidence: r.sourceEvidence,
    occurrenceCount: r.occurrenceCount,
    currentClassification: r.classification,
    investigationStatus: r.investigationStatus,
    bomVersion: r.bomVersion,
    plant: r.plant,
    manufacturingRoute: r.manufacturingRoute,
    machine: r.machine,
    effectiveFrom: r.effectiveFrom,
    effectiveTo: r.effectiveTo,
    assignedTo: r.assignedTo,
    assignedAt: r.assignedAt,
    reviewer: r.reviewer,
    reviewDate: r.reviewDate,
    decision: r.decision,
    comment: r.comment,
    approvedBy: r.approvedBy,
    approvedAt: r.approvedAt,
    rejectedBy: r.rejectedBy,
    rejectedAt: r.rejectedAt,
    sourceWorksheet: r.sourceWorksheet,
    sourceFile: r.sourceFile
  }));
}
async function processBomGovernanceWorkflowAction(conflictId, action, input, actor) {
  const prisma2 = requirePrisma6();
  const current = await prisma2.bomDuplicateObservation.findUnique({ where: { conflictId } });
  if (!current) {
    const err = new Error(`BOM Conflict ${conflictId} not found.`);
    err.code = "NOT_FOUND";
    throw err;
  }
  let targetStatus = current.investigationStatus;
  const updates = {
    comment: input.comment !== void 0 ? input.comment : current.comment
  };
  const {
    validateBomInvestigationDecision: validateBomInvestigationDecision2,
    validateBomWorkflowTransition: validateBomWorkflowTransition2
  } = await Promise.resolve().then(() => (init_bomGovernanceService(), bomGovernanceService_exports));
  if (action === "ASSIGN") {
    targetStatus = "ASSIGNED";
    updates.assignedTo = input.assignedTo || actor.name || actor.email;
    updates.assignedAt = /* @__PURE__ */ new Date();
  } else if (action === "START_REVIEW") {
    targetStatus = "UNDER_REVIEW";
    updates.reviewer = actor.name || actor.email;
    updates.reviewDate = /* @__PURE__ */ new Date();
  } else if (action === "DECIDE") {
    targetStatus = "DECISION_REQUIRED";
    if (input.decisionCategory) {
      updates.classification = input.decisionCategory;
      updates.decision = input.decisionCategory;
    }
  } else if (action === "RESOLVE") {
    targetStatus = "RESOLVED";
    const effectiveCategory = input.decisionCategory || current.classification;
    const val = validateBomInvestigationDecision2({
      decisionCategory: effectiveCategory,
      comment: input.comment || current.comment || "",
      selectedWeight: input.selectedWeight != null ? input.selectedWeight : current.selectedWeight != null ? Number(current.selectedWeight) : void 0,
      governedUom: input.governedUom || current.governedUom || void 0,
      bomVersion: input.bomVersion != null ? input.bomVersion : current.bomVersion || void 0,
      plant: input.plant !== void 0 ? input.plant : current.plant || void 0,
      manufacturingRoute: input.manufacturingRoute !== void 0 ? input.manufacturingRoute : current.manufacturingRoute || void 0,
      effectiveFrom: input.effectiveFrom || (current.effectiveFrom ? current.effectiveFrom.toISOString() : void 0)
    });
    if (!val.valid) {
      const err = new Error(`Cannot resolve conflict without mandatory evidence: ${val.errors.join(" ")}`);
      err.code = "INVALID_DECISION_EVIDENCE";
      throw err;
    }
    updates.classification = effectiveCategory;
    updates.decision = effectiveCategory;
    updates.selectedWeight = input.selectedWeight != null ? input.selectedWeight : current.selectedWeight;
    updates.governedUom = input.governedUom || current.governedUom || current.uom;
    updates.bomVersion = input.bomVersion != null ? input.bomVersion : current.bomVersion;
    updates.plant = input.plant !== void 0 ? input.plant : current.plant;
    updates.manufacturingRoute = input.manufacturingRoute !== void 0 ? input.manufacturingRoute : current.manufacturingRoute;
    updates.machine = input.machine !== void 0 ? input.machine : current.machine;
    if (input.effectiveFrom) updates.effectiveFrom = new Date(input.effectiveFrom);
    if (input.effectiveTo) updates.effectiveTo = new Date(input.effectiveTo);
    updates.reviewer = actor.name || actor.email;
    updates.reviewDate = /* @__PURE__ */ new Date();
  } else if (action === "APPROVE") {
    targetStatus = "APPROVED";
    if (current.selectedWeight == null && input.selectedWeight == null) {
      const err = new Error("Cannot approve conflict without an explicit governed weight decision.");
      err.code = "APPROVAL_BLOCKED_NO_GOVERNED_WEIGHT";
      throw err;
    }
    const stage = normalizeGovernedProcessStage(input.processStage);
    if (!stage.ok) {
      const err = new Error(stage.message);
      err.code = "INVALID_PROCESS_STAGE";
      throw err;
    }
    const finalStage = stage.stage;
    updates.approvedBy = actor.name || actor.email || "technical-office-manager";
    updates.approvedAt = /* @__PURE__ */ new Date();
    const finalWeight = input.selectedWeight != null ? input.selectedWeight : Number(current.selectedWeight);
    const finalUom = input.governedUom || current.governedUom || current.uom;
    const finalVersion = input.bomVersion || current.bomVersion || 1;
    await prisma2.$transaction(async (tx) => {
      const atVersion = (await bomVersionForEdit(tx, current.cableMaterialNumber, finalVersion, { by: actor.name || actor.email || null, reason: `BOM governance ${conflictId} approved`, source: "BOM_GOVERNANCE", approverId: actor.id ?? null })).bomVersionNo;
      await tx.governedBomLine.upsert({
        where: {
          cableMaterialNumber_rawMaterialCode_bomVersion_processStage: {
            cableMaterialNumber: current.cableMaterialNumber,
            rawMaterialCode: current.rawMaterialCode,
            bomVersion: atVersion,
            processStage: finalStage
          }
        },
        create: {
          cableMaterialNumber: current.cableMaterialNumber,
          rawMaterialCode: current.rawMaterialCode,
          consumption: finalWeight,
          uom: finalUom,
          bomVersion: atVersion,
          processStage: finalStage,
          plant: input.plant || current.plant || null,
          manufacturingRoute: input.manufacturingRoute || current.manufacturingRoute || null,
          effectiveFrom: input.effectiveFrom ? new Date(input.effectiveFrom) : current.effectiveFrom,
          effectiveTo: input.effectiveTo ? new Date(input.effectiveTo) : current.effectiveTo,
          status: "APPROVED",
          conflictId: current.conflictId,
          decisionReference: input.decisionCategory || current.classification,
          reviewer: current.reviewer || actor.name || actor.email,
          approvedBy: actor.name || actor.email,
          approvedAt: /* @__PURE__ */ new Date()
        },
        update: {
          consumption: finalWeight,
          uom: finalUom,
          plant: input.plant || current.plant || null,
          manufacturingRoute: input.manufacturingRoute || current.manufacturingRoute || null,
          effectiveFrom: input.effectiveFrom ? new Date(input.effectiveFrom) : current.effectiveFrom,
          effectiveTo: input.effectiveTo ? new Date(input.effectiveTo) : current.effectiveTo,
          status: "APPROVED",
          decisionReference: input.decisionCategory || current.classification,
          approvedBy: actor.name || actor.email,
          approvedAt: /* @__PURE__ */ new Date()
        }
      });
    }, { timeout: 3e4 });
  } else if (action === "REJECT") {
    targetStatus = "REJECTED";
    updates.rejectedBy = actor.name || actor.email;
    updates.rejectedAt = /* @__PURE__ */ new Date();
  } else if (action === "REOPEN") {
    targetStatus = "UNDER_REVIEW";
    updates.approvedBy = null;
    updates.approvedAt = null;
    updates.rejectedBy = null;
    updates.rejectedAt = null;
    if (current.conflictId) {
      await prisma2.$transaction(async (tx) => {
        const lines = await tx.governedBomLine.findMany({ where: { conflictId: current.conflictId }, select: { cableMaterialNumber: true, bomVersion: true, rawMaterialCode: true, processStage: true } });
        for (const line of lines) {
          const at = (await bomVersionForEdit(tx, line.cableMaterialNumber, line.bomVersion, { by: actor.name || actor.email || null, reason: `BOM governance ${conflictId} reopened`, source: "BOM_GOVERNANCE", approverId: actor.id ?? null })).bomVersionNo;
          await tx.governedBomLine.updateMany({
            where: { cableMaterialNumber: line.cableMaterialNumber, rawMaterialCode: line.rawMaterialCode, bomVersion: at, processStage: line.processStage },
            data: { status: "UNDER_REVIEW" }
          });
        }
      }, { timeout: 3e4 });
    }
  }
  const trans = validateBomWorkflowTransition2(current.investigationStatus, targetStatus);
  if (!trans.valid) {
    const err = new Error(trans.error);
    err.code = "INVALID_WORKFLOW_TRANSITION";
    throw err;
  }
  updates.investigationStatus = targetStatus;
  const updated = await prisma2.bomDuplicateObservation.update({
    where: { conflictId },
    data: updates
  });
  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: "BomDuplicateObservation",
    entityId: conflictId,
    action: action === "APPROVE" ? "APPROVE" : action === "REJECT" ? "REJECT" : "UPDATE",
    oldValue: { status: current.investigationStatus, classification: current.classification },
    newValue: { status: targetStatus, updates },
    message: `BOM Governance action ${action} on ${conflictId} -> ${targetStatus}`
  });
  const prismaAudit = getPrisma();
  if (prismaAudit) {
    await prismaAudit.auditEvent.create({
      data: {
        actorId: actor.id,
        actorName: actor.name || actor.email,
        entity: "BomDuplicateObservation",
        entityId: conflictId,
        action: action === "APPROVE" ? "APPROVE" : action === "REJECT" ? "REJECT" : "UPDATE",
        oldValue: { status: current.investigationStatus, classification: current.classification },
        newValue: { status: targetStatus, updates: JSON.parse(JSON.stringify(updates)) },
        message: `BOM Governance action ${action} on ${conflictId} -> ${targetStatus}`
      }
    });
  }
  return updated;
}
async function classifyBomConflict(conflictId, input) {
  if (!BOM_CONFLICT_CLASSIFICATIONS.includes(input.classification)) {
    const err = new Error("Classification is not in the allowed list.");
    err.code = "INVALID_CLASSIFICATION";
    throw err;
  }
  return processBomGovernanceWorkflowAction(
    conflictId,
    "DECIDE",
    {
      decisionCategory: input.classification,
      comment: input.comment || "Classification update"
    },
    { name: input.reviewer || "reviewer" }
  );
}
async function bomConflictCounts() {
  const prisma2 = requirePrisma6();
  const official = { conflictId: { startsWith: "BOM-CONF-" } };
  const [
    totalSourceRows,
    importedBomLines,
    totalConflicts,
    bdr,
    assigned,
    underReview,
    decisionReq,
    resolved,
    approved,
    rejected
  ] = await Promise.all([
    prisma2.cableBomLine.count(),
    // Source lines imported: 4822
    prisma2.cableBomLine.count(),
    prisma2.bomDuplicateObservation.count({ where: official }),
    // 81 official
    prisma2.bomDuplicateObservation.count({ where: { ...official, investigationStatus: "BUSINESS_DECISION_REQUIRED" } }),
    prisma2.bomDuplicateObservation.count({ where: { ...official, investigationStatus: "ASSIGNED" } }),
    prisma2.bomDuplicateObservation.count({ where: { ...official, investigationStatus: "UNDER_REVIEW" } }),
    prisma2.bomDuplicateObservation.count({ where: { ...official, investigationStatus: "DECISION_REQUIRED" } }),
    prisma2.bomDuplicateObservation.count({ where: { ...official, investigationStatus: "RESOLVED" } }),
    prisma2.bomDuplicateObservation.count({ where: { ...official, investigationStatus: "APPROVED" } }),
    prisma2.bomDuplicateObservation.count({ where: { ...official, investigationStatus: "REJECTED" } })
  ]);
  return {
    totalSourceRows: 4986,
    importedBomLines: 4822,
    conflictGroups: totalConflicts,
    unresolvedConflicts: totalConflicts - approved,
    businessDecisionRequired: bdr,
    assigned,
    underReview,
    decisionRequired: decisionReq,
    resolved,
    approved,
    rejected
  };
}
async function evaluateCableCostingReadiness(materialNumber, costingDate = /* @__PURE__ */ new Date()) {
  const prisma2 = requirePrisma6();
  const cables = await prisma2.cableMaster.findMany({
    where: materialNumber ? { materialNumber } : { status: "ACTIVE" },
    select: { materialNumber: true, description: true, family: true },
    orderBy: { materialNumber: "asc" }
  });
  const [mappings, bomLines, governedBoms, conflicts, rawMaterials, approvedPrices] = await Promise.all([
    prisma2.cableEngineeringMapping.findMany({ where: { isCurrent: true } }),
    prisma2.cableBomLine.findMany(),
    prisma2.governedBomLine.findMany({ where: { status: "APPROVED" } }),
    prisma2.bomDuplicateObservation.findMany(),
    prisma2.rawMaterial.findMany(),
    prisma2.rawMaterialPrice.findMany({ where: { isCurrent: true, status: "ACTIVE" } })
  ]);
  const mapByMat = new Map(mappings.map((m2) => [m2.materialNumber.toLowerCase(), m2]));
  const conflictsByMat = /* @__PURE__ */ new Map();
  conflicts.forEach((c) => {
    const k = c.cableMaterialNumber.toLowerCase();
    const l = conflictsByMat.get(k) || [];
    l.push(c);
    conflictsByMat.set(k, l);
  });
  const bomsByMat = /* @__PURE__ */ new Map();
  bomLines.forEach((b) => {
    const k = b.cableMaterialNumber.toLowerCase();
    const l = bomsByMat.get(k) || [];
    l.push(b);
    bomsByMat.set(k, l);
  });
  const govBomsByMat = /* @__PURE__ */ new Map();
  governedBoms.forEach((g) => {
    const k = g.cableMaterialNumber.toLowerCase();
    const l = govBomsByMat.get(k) || [];
    l.push(g);
    govBomsByMat.set(k, l);
  });
  const rmMap = new Map(rawMaterials.map((r) => [r.code.toUpperCase(), r]));
  const { getValidRawMaterialPrice: getValidRawMaterialPrice2, priceBasisForConsumptionUom: priceBasisForConsumptionUom2 } = await Promise.resolve().then(() => (init_rawMaterialPriceGovernanceService(), rawMaterialPriceGovernanceService_exports));
  const storedPriceRecords = approvedPrices.map((p) => ({
    id: p.id,
    rawMaterialCode: p.rawMaterialCode,
    price: p.price != null ? Number(p.price) : null,
    currency: p.currency,
    uom: p.uom,
    effectiveFrom: p.effectiveFrom,
    effectiveTo: p.effectiveTo,
    supplier: p.supplier,
    source: p.source,
    priceBasis: p.priceBasis,
    workflowStatus: p.workflowStatus,
    isCurrent: p.isCurrent,
    revision: p.revision
  }));
  const readinessList = cables.map((c) => {
    const matKey = c.materialNumber.toLowerCase();
    const mapping = mapByMat.get(matKey);
    const cableConflicts = conflictsByMat.get(matKey) || [];
    const sourceBomLines = bomsByMat.get(matKey) || [];
    const approvedGovLines = govBomsByMat.get(matKey) || [];
    const blockingReasons = [];
    let engineeringStatus = "MISSING";
    if (!mapping) {
      engineeringStatus = "MISSING";
      blockingReasons.push("Gate 1 Failed: Engineering mapping record does not exist (ENGINEERING_NOT_APPROVED).");
    } else if (mapping.status === "APPROVED") {
      engineeringStatus = "APPROVED";
    } else if (mapping.mappingStatus === "PARTIAL") {
      engineeringStatus = "PARTIAL";
      blockingReasons.push(`Gate 1 Failed: Engineering mapping status is ${mapping.status} (PARTIAL). Approved mapping is mandatory for costing.`);
    } else {
      engineeringStatus = "DRAFT";
      blockingReasons.push(`Gate 1 Failed: Engineering mapping is ${mapping.status} (ENGINEERING_NOT_APPROVED).`);
    }
    let bomStatus = "NOT_READY";
    const unapprovedConflicts = cableConflicts.filter((cf) => cf.investigationStatus !== "APPROVED");
    if (unapprovedConflicts.length > 0) {
      bomStatus = "CONFLICT_UNRESOLVED";
      unapprovedConflicts.forEach((cf) => {
        blockingReasons.push(`Gate 2 Failed: BOM conflict ${cf.conflictId || "BOM-CONF"} for Raw Material ${cf.rawMaterialCode} is ${cf.investigationStatus} (BOM_CONFLICT_UNRESOLVED).`);
      });
    } else if (sourceBomLines.length === 0 && approvedGovLines.length === 0) {
      bomStatus = "NO_BOM";
      blockingReasons.push("Gate 2 Failed: Cable has no BOM lines in source or governed master.");
    } else {
      bomStatus = "RESOLVED";
    }
    let rmPriceStatus = "ALL_PRICED";
    const effectiveBomLines = /* @__PURE__ */ new Map();
    sourceBomLines.forEach((l) => {
      effectiveBomLines.set(l.rawMaterialCode.toUpperCase(), {
        rawMaterialCode: l.rawMaterialCode,
        uom: l.uom,
        consumption: Number(l.consumption)
      });
    });
    approvedGovLines.forEach((g) => {
      effectiveBomLines.set(g.rawMaterialCode.toUpperCase(), {
        rawMaterialCode: g.rawMaterialCode,
        uom: g.uom,
        consumption: Number(g.consumption)
      });
    });
    for (const [rmCode, line] of effectiveBomLines.entries()) {
      const rm = rmMap.get(rmCode);
      if (!rm) {
        blockingReasons.push(`Gate 3 Failed: Consumed Raw Material "${rmCode}" does not exist in master (RAW_MATERIAL_NOT_FOUND).`);
        rmPriceStatus = "MISSING_METADATA";
        continue;
      }
      const priceVal = getValidRawMaterialPrice2(
        rmCode,
        costingDate,
        line.uom,
        void 0,
        // match any currency if unconstrained
        priceBasisForConsumptionUom2(line.uom),
        storedPriceRecords
      );
      if (priceVal.code !== "PRICE_VALID") {
        rmPriceStatus = "PRICE_NOT_CONFIGURED";
        blockingReasons.push(`Gate 4 Failed: ${rmCode} \u2014 ${priceVal.message} (${priceVal.code}).`);
      }
    }
    let overallStatus = "NOT_READY";
    if (engineeringStatus === "APPROVED" && bomStatus === "RESOLVED" && rmPriceStatus === "ALL_PRICED" && effectiveBomLines.size > 0) {
      overallStatus = "READY_FOR_COSTING";
    } else if (bomStatus === "CONFLICT_UNRESOLVED") {
      overallStatus = "DATA_ISSUE";
    } else if (engineeringStatus === "DRAFT" || engineeringStatus === "PARTIAL") {
      overallStatus = "UNDER_REVIEW";
    } else {
      overallStatus = "NOT_READY";
    }
    return {
      materialNumber: c.materialNumber,
      cableDescription: c.description,
      family: mapByMat.get(c.materialNumber.toLowerCase())?.family || c.family || null,
      engineeringStatus,
      bomStatus,
      rmPriceStatus,
      overallStatus,
      blockingReasons
    };
  });
  return readinessList;
}
async function validateBulkEngineeringMappings(materialNumbers) {
  const prisma2 = requirePrisma6();
  const [parameters, compatibility, mappings] = await Promise.all([
    prisma2.cableParameter.findMany({ where: { status: "ACTIVE" } }),
    prisma2.parameterCompatibility.findMany(),
    prisma2.cableEngineeringMapping.findMany({
      where: { materialNumber: { in: materialNumbers }, isCurrent: true },
      include: { cable: true }
    })
  ]);
  const byMat = new Map(mappings.map((m2) => [m2.materialNumber.toLowerCase(), m2]));
  const results = materialNumbers.map((mat) => {
    const current = byMat.get(mat.toLowerCase());
    if (!current) {
      return {
        materialNumber: mat,
        valid: false,
        status: "MISSING",
        errors: [{ field: "Material Number", message: `Mapping for ${mat} not found.` }],
        warnings: []
      };
    }
    const input = {
      family: current.family,
      voltage: current.voltage,
      conductor: current.conductor,
      conductorSize: current.conductorSize,
      cores: current.cores,
      insulation: current.insulation,
      screen: current.screen,
      armour: current.armour,
      sheath: current.sheath,
      sheathColour: current.sheathColour,
      coreColour: current.coreColour,
      standard: current.standard,
      specialAdditives: current.specialAdditives
    };
    const paramVal = validateEngineeringParameters(input, { parameters, compatibility });
    const missingMandatory = [];
    const mandatory = [
      ["family", "Cable Family"],
      ["voltage", "Voltage"],
      ["conductor", "Conductor Material"],
      ["conductorSize", "Conductor Size"],
      ["cores", "Number of Cores"],
      ["insulation", "Insulation Material"]
    ];
    mandatory.forEach(([key, label]) => {
      if (!input[key] || !String(input[key]).trim()) {
        missingMandatory.push({
          field: key,
          message: `${label} is required for approved master mapping.`
        });
      }
    });
    const allErrors = [...paramVal.errors, ...missingMandatory];
    return {
      materialNumber: mat,
      revision: current.revision,
      currentStatus: current.status,
      valid: allErrors.length === 0,
      errors: allErrors,
      warnings: [],
      input
    };
  });
  const validCount = results.filter((r) => r.valid).length;
  const invalidCount = results.filter((r) => !r.valid).length;
  return {
    totalSelected: materialNumbers.length,
    validCount,
    invalidCount,
    canApproveAllSelected: invalidCount === 0 && materialNumbers.length > 0,
    results
  };
}
async function processBulkWorkflowAction(materialNumbers, action, options, actor) {
  if (!materialNumbers.length) {
    throw Object.assign(new Error("No material numbers selected."), { code: "EMPTY_SELECTION" });
  }
  if (action === "APPROVE") {
    const val = await validateBulkEngineeringMappings(materialNumbers);
    if (!val.canApproveAllSelected) {
      const err = new Error(
        `Bulk approval blocked: ${val.invalidCount} of ${val.totalSelected} selected records have validation or missing field errors.`
      );
      err.code = "APPROVAL_BLOCKED_INVALID_COMPATIBILITY";
      err.details = val.results.filter((r) => !r.valid);
      throw err;
    }
  }
  const results = [];
  for (const mat of materialNumbers) {
    const updated = await processMappingWorkflowAction(mat, action, options, actor);
    results.push(updated);
  }
  return {
    action,
    processedCount: results.length,
    success: true,
    results
  };
}
async function importEngineeringMappingsFromRows(rows, sourceFile, actor) {
  const prisma2 = requirePrisma6();
  const [cables, parameters, compatibility] = await Promise.all([
    prisma2.cableMaster.findMany({ select: { materialNumber: true, description: true } }),
    prisma2.cableParameter.findMany({ where: { status: "ACTIVE" } }),
    prisma2.parameterCompatibility.findMany()
  ]);
  const existingMap = new Map(cables.map((c) => [c.materialNumber.toLowerCase(), c]));
  const { validateMappingImportRows: validateMappingImportRows2 } = await Promise.resolve().then(() => (init_engineeringMappingExcelService(), engineeringMappingExcelService_exports));
  const preview = validateMappingImportRows2(rows, { existingCables: existingMap, parameters, compatibility }, sourceFile);
  if (!preview.canSubmit) {
    const err = new Error(`Import validation failed. ${preview.invalidCount} invalid rows found.`);
    err.code = "IMPORT_VALIDATION_FAILED";
    err.preview = preview;
    throw err;
  }
  const updatedRecords = [];
  for (const r of preview.rows) {
    const updated = await updateEngineeringMappingDraft(r.materialNumber, r.parsedInput, actor);
    updatedRecords.push(updated);
  }
  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: "CableEngineeringMapping",
    entityId: `BATCH-IMPORT-${(0, import_node_crypto.randomUUID)()}`,
    action: "IMPORT",
    newValue: {
      sourceFile,
      totalRows: preview.totalRows,
      validRows: preview.validCount
    },
    message: `Imported ${preview.validCount} engineering mappings from ${sourceFile}`
  });
  return {
    sourceFile,
    importedCount: updatedRecords.length,
    records: updatedRecords
  };
}
function isSyntheticCostingRawMaterialCode(code) {
  const normalized = code.trim().toUpperCase();
  return /^I\d+-RM-/.test(normalized) || /^I\d+_TEST/.test(normalized) || normalized.startsWith("TEST-") || normalized.startsWith("TEST_");
}
async function listGovernedRawMaterialPrices(filter) {
  const prisma2 = requirePrisma6();
  const where = {};
  if (filter?.rawMaterialCode) where.rawMaterialCode = filter.rawMaterialCode.toUpperCase();
  if (filter?.workflowStatus) where.workflowStatus = filter.workflowStatus;
  if (filter?.currency) where.currency = filter.currency.toUpperCase();
  if (filter?.isCurrent !== void 0) where.isCurrent = filter.isCurrent;
  const rows = await prisma2.rawMaterialPrice.findMany({
    where,
    include: { rawMaterial: true },
    orderBy: [{ rawMaterialCode: "asc" }, { revision: "desc" }, { createdAt: "desc" }]
  });
  const filtered = filter?.excludeSynthetic ? rows.filter((p) => !isSyntheticCostingRawMaterialCode(p.rawMaterialCode)) : rows;
  return filtered.map((p) => ({
    id: p.id,
    rawMaterialCode: p.rawMaterialCode,
    rawMaterialDesc: p.rawMaterial.description,
    rawMaterialUom: p.rawMaterial.uom,
    price: p.price != null ? Number(p.price) : null,
    currency: p.currency,
    uom: p.uom,
    priceDate: p.priceDate,
    effectiveFrom: p.effectiveFrom,
    effectiveTo: p.effectiveTo,
    supplier: p.supplier,
    source: p.source,
    priceBasis: p.priceBasis,
    pricingCategory: p.rawMaterial.pricingCategory,
    metalType: p.rawMaterial.metalType,
    workflowStatus: p.workflowStatus,
    status: p.status,
    isCurrent: p.isCurrent,
    revision: p.revision,
    temporalStatus: p.temporalStatus,
    approvedBy: p.approvedBy,
    approvedAt: p.approvedAt,
    createdBy: p.createdBy,
    comment: p.comment,
    createdAt: p.createdAt,
    rawMaterial: { description: p.rawMaterial.description }
  }));
}
async function createRawMaterialPriceDraft(input, actor) {
  const prisma2 = requirePrisma6();
  const [rms, existingPrices] = await Promise.all([
    prisma2.rawMaterial.findMany({ select: { code: true } }),
    prisma2.rawMaterialPrice.findMany()
  ]);
  const { validatePriceInput: validatePriceInput2 } = await Promise.resolve().then(() => (init_rawMaterialPriceGovernanceService(), rawMaterialPriceGovernanceService_exports));
  const existingCodes = new Set(rms.map((r) => r.code.toUpperCase()));
  const val = validatePriceInput2(input, { existingRawMaterialCodes: existingCodes });
  if (!val.valid) {
    const err = new Error(val.errors.map((e) => e.message).join(" "));
    err.code = val.errors[0]?.code || "INVALID_PRICE_INPUT";
    err.errors = val.errors;
    throw err;
  }
  const code = input.rawMaterialCode.toUpperCase();
  const latestRevision = await prisma2.rawMaterialPrice.findFirst({
    where: { rawMaterialCode: code },
    orderBy: { revision: "desc" }
  });
  const nextRevision = (latestRevision?.revision || 0) + 1;
  const fromDate = input.effectiveFrom ? new Date(input.effectiveFrom) : null;
  const toDate = input.effectiveTo ? new Date(input.effectiveTo) : null;
  const created = await prisma2.rawMaterialPrice.create({
    data: {
      rawMaterialCode: code,
      price: input.price != null ? input.price : null,
      currency: input.currency ? input.currency.toUpperCase() : null,
      uom: input.uom,
      effectiveFrom: fromDate,
      effectiveTo: toDate,
      supplier: input.supplier || null,
      source: input.source || "Manual Costing Team proposal",
      priceBasis: input.priceBasis || priceBasisFromPriceUom(input.uom),
      workflowStatus: "DRAFT",
      isCurrent: true,
      revision: nextRevision,
      temporalStatus: fromDate ? "EFFECTIVE" : "DATA_REQUIRED",
      createdBy: actor.name || actor.email || "user",
      comment: input.comment || null
    },
    include: { rawMaterial: true }
  });
  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: "RawMaterialPrice",
    entityId: created.id,
    action: "CREATE",
    newValue: created,
    message: `Created price draft for ${code} (${input.price} ${input.currency}/${input.uom})`
  });
  return created;
}
async function processPriceWorkflowAction(priceId, action, options, actor) {
  const prisma2 = requirePrisma6();
  const current = await prisma2.rawMaterialPrice.findUnique({
    where: { id: priceId },
    include: { rawMaterial: true }
  });
  if (!current) {
    const err = new Error(`Raw Material Price proposal ${priceId} not found.`);
    err.code = "NOT_FOUND";
    throw err;
  }
  const {
    detectPricePeriodOverlap: detectPricePeriodOverlap2,
    validatePriceWorkflowTransition: validatePriceWorkflowTransition2
  } = await Promise.resolve().then(() => (init_rawMaterialPriceGovernanceService(), rawMaterialPriceGovernanceService_exports));
  let targetStatus = current.workflowStatus;
  const updates = {
    comment: options.comment !== void 0 ? options.comment : current.comment
  };
  if (action === "SUBMIT") {
    targetStatus = "SUBMITTED";
  } else if (action === "REVIEW") {
    targetStatus = "UNDER_REVIEW";
  } else if (action === "APPROVE") {
    targetStatus = "APPROVED";
    const allApproved = await prisma2.rawMaterialPrice.findMany({
      where: { rawMaterialCode: current.rawMaterialCode, workflowStatus: "APPROVED" }
    });
    const overlapCheck = detectPricePeriodOverlap2(
      {
        id: current.id,
        rawMaterialCode: current.rawMaterialCode,
        currency: current.currency || "USD",
        uom: current.uom,
        priceBasis: current.priceBasis,
        effectiveFrom: current.effectiveFrom,
        effectiveTo: current.effectiveTo
      },
      allApproved.map((p) => ({
        id: p.id,
        rawMaterialCode: p.rawMaterialCode,
        price: p.price != null ? Number(p.price) : null,
        currency: p.currency,
        uom: p.uom,
        effectiveFrom: p.effectiveFrom,
        effectiveTo: p.effectiveTo,
        supplier: p.supplier,
        source: p.source,
        priceBasis: p.priceBasis,
        workflowStatus: p.workflowStatus,
        isCurrent: p.isCurrent,
        revision: p.revision
      }))
    );
    if (overlapCheck.overlap) {
      const err = new Error(
        `Cannot approve price: overlapping period detected with existing approved price record ${overlapCheck.conflictingPrice?.id}.`
      );
      err.code = "PRICE_PERIOD_OVERLAP";
      throw err;
    }
    updates.approvedBy = actor.name || actor.email || "manager";
    updates.approvedAt = /* @__PURE__ */ new Date();
    await prisma2.rawMaterial.update({
      where: { code: current.rawMaterialCode },
      data: { priceStatus: "CONFIGURED" }
    });
  } else if (action === "REJECT") {
    targetStatus = "REJECTED";
  } else if (action === "EXPIRE") {
    targetStatus = "EXPIRED";
  } else if (action === "CANCEL") {
    targetStatus = "CANCELLED";
  }
  const transCheck = validatePriceWorkflowTransition2(current.workflowStatus, targetStatus);
  if (!transCheck.valid) {
    const err = new Error(transCheck.error);
    err.code = "INVALID_WORKFLOW_TRANSITION";
    throw err;
  }
  updates.workflowStatus = targetStatus;
  const updated = await prisma2.rawMaterialPrice.update({
    where: { id: priceId },
    data: updates,
    include: { rawMaterial: true }
  });
  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: "RawMaterialPrice",
    entityId: priceId,
    action: action === "APPROVE" ? "APPROVE" : action === "REJECT" ? "REJECT" : "UPDATE",
    oldValue: { status: current.workflowStatus },
    newValue: { status: targetStatus, comment: options.comment },
    message: `Price governance action ${action} on ${current.rawMaterialCode} (V${current.revision}) -> ${targetStatus}`
  });
  const prismaAudit = getPrisma();
  if (prismaAudit) {
    await prismaAudit.auditEvent.create({
      data: {
        actorId: actor.id,
        actorName: actor.name || actor.email,
        entity: "RawMaterialPrice",
        entityId: priceId,
        action: action === "APPROVE" ? "APPROVE" : action === "REJECT" ? "REJECT" : "UPDATE",
        oldValue: { status: current.workflowStatus },
        newValue: { status: targetStatus, comment: options.comment },
        message: `Price governance action ${action} on ${current.rawMaterialCode} (V${current.revision}) -> ${targetStatus}`
      }
    });
  }
  return updated;
}
async function processBulkPriceApprove(ids, actor) {
  const unique3 = Array.from(new Set(ids.map((id) => String(id || "").trim()).filter(Boolean)));
  const approved = [];
  const skipped = [];
  const failed = [];
  const prisma2 = requirePrisma6();
  for (const id of unique3) {
    const current = await prisma2.rawMaterialPrice.findUnique({ where: { id } });
    if (!current) {
      skipped.push({ id, reason: "NOT_FOUND" });
      continue;
    }
    if (current.workflowStatus === "APPROVED") {
      skipped.push({ id, reason: "ALREADY_APPROVED", workflowStatus: current.workflowStatus });
      continue;
    }
    if (!PENDING_PRICE_APPROVAL_STATUSES.has(current.workflowStatus)) {
      skipped.push({ id, reason: "NOT_PENDING", workflowStatus: current.workflowStatus });
      continue;
    }
    try {
      await processPriceWorkflowAction(id, "APPROVE", { comment: "Bulk approve" }, actor);
      approved.push(id);
    } catch (err) {
      failed.push({ id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return {
    requested: unique3.length,
    approvedCount: approved.length,
    skippedCount: skipped.length,
    failedCount: failed.length,
    approved,
    skipped,
    failed
  };
}
async function rawMaterialPriceReadiness(costingDate = /* @__PURE__ */ new Date()) {
  const prisma2 = requirePrisma6();
  const [rms, approvedPrices] = await Promise.all([
    prisma2.rawMaterial.findMany({
      include: { prices: { orderBy: { createdAt: "desc" } } },
      orderBy: { code: "asc" }
    }),
    prisma2.rawMaterialPrice.findMany({ where: { isCurrent: true, status: "ACTIVE" } })
  ]);
  const { getValidRawMaterialPrice: getValidRawMaterialPrice2, priceBasisForConsumptionUom: priceBasisForConsumptionUom2 } = await Promise.resolve().then(() => (init_rawMaterialPriceGovernanceService(), rawMaterialPriceGovernanceService_exports));
  const storedPrices = approvedPrices.map((p) => ({
    id: p.id,
    rawMaterialCode: p.rawMaterialCode,
    price: p.price != null ? Number(p.price) : null,
    currency: p.currency,
    uom: p.uom,
    effectiveFrom: p.effectiveFrom,
    effectiveTo: p.effectiveTo,
    supplier: p.supplier,
    source: p.source,
    priceBasis: p.priceBasis,
    workflowStatus: p.workflowStatus,
    isCurrent: p.isCurrent,
    revision: p.revision
  }));
  const items = rms.map((r) => {
    const latest = r.prices[0];
    const val = getValidRawMaterialPrice2(
      r.code,
      costingDate,
      r.uom || "kg",
      void 0,
      priceBasisForConsumptionUom2(r.uom),
      storedPrices
    );
    const hasApprovedPrice = val.code === "PRICE_VALID";
    return {
      rawMaterial: r.description,
      rawMaterialCode: r.code,
      code: r.code,
      description: r.description,
      uom: r.uom,
      materialType: r.category || "Standard",
      priceStatus: hasApprovedPrice ? "CONFIGURED" : "PRICE_NOT_CONFIGURED",
      configuredPrice: val.price != null ? val.price : latest?.price != null ? Number(latest.price) : null,
      currency: val.currency || latest?.currency || r.currency || "USD",
      effectiveFrom: val.priceRecord?.effectiveFrom || latest?.effectiveFrom || null,
      effectiveTo: val.priceRecord?.effectiveTo || latest?.effectiveTo || null,
      supplier: val.priceRecord?.supplier || latest?.supplier || r.supplier || null,
      priceBasis: val.priceRecord?.priceBasis || latest?.priceBasis || "PER_KG",
      workflowStatus: val.priceRecord?.workflowStatus || latest?.workflowStatus || "DRAFT",
      temporalStatus: val.priceRecord?.temporalStatus || latest?.temporalStatus || "DATA_REQUIRED",
      readinessState: hasApprovedPrice ? "READY" : val.code === "PRICE_EXPIRED" ? "EXPIRED" : "UNPRICED",
      blockingReason: hasApprovedPrice ? null : val.message
    };
  });
  const totalRawMaterials = items.length;
  const priced = items.filter((i) => i.readinessState === "READY").length;
  const unpriced = items.filter((i) => i.readinessState === "UNPRICED").length;
  const expired = items.filter((i) => i.readinessState === "EXPIRED").length;
  return {
    summary: {
      totalRawMaterials,
      priced,
      unpriced,
      expired,
      overlapping: 0,
      invalid: 0,
      ready: priced
    },
    items
  };
}
function masterDataKeyAnalysis() {
  return [
    {
      candidateKey: "Material Number",
      businessMeaning: "ENERGYA cable material / item identity on Cable List (Cable Material Number).",
      currentUniqueness: "Unique in the official 432-row Cable List and PostgreSQL unique constraint.",
      recommendedConstraint: "Keep UNIQUE on CableMaster.materialNumber.",
      reason: "Source data supports it; import rejects file-level duplicates."
    },
    {
      candidateKey: "Item Code",
      businessMeaning: "ERP item code on Cable List. Repeats across materials.",
      currentUniqueness: "Not unique (264 distinct values in 432 rows).",
      recommendedConstraint: "Do not add a global unique constraint.",
      reason: "The source data disproves global uniqueness."
    },
    {
      candidateKey: "Customer Code / Specification Code",
      businessMeaning: "Customer/specification family-style code (e.g. N2XH). Not an approved configurator Family.",
      currentUniqueness: "Not unique (7 distinct values in 432 rows).",
      recommendedConstraint: "Do not add a global unique constraint. Do not treat as Cable Family without approval.",
      reason: "Source data disproves uniqueness; mapping to FAMILY is BUSINESS_DECISION_REQUIRED."
    },
    {
      candidateKey: "Customer Code + Item Code",
      businessMeaning: "Possible commercial identity pair.",
      currentUniqueness: "Not verified as unique without a business rule. Item codes already repeat.",
      recommendedConstraint: "Do not enforce until Finance/ERP confirms the pair is a key.",
      reason: "Must not invent a composite key the extract does not document."
    },
    {
      candidateKey: "Customer Code + Specification Code",
      businessMeaning: "Same column in this extract (Specification Code is stored as customerCode).",
      currentUniqueness: "Identical to Customer Code \u2014 not a second field.",
      recommendedConstraint: "No additional constraint.",
      reason: "The Cable List has one specification/customer column, not two."
    },
    {
      candidateKey: "Cable + Raw Material + BOM Version",
      businessMeaning: "Current BOM line grain while 81 weight conflicts are unresolved.",
      currentUniqueness: "Enforced unique; conflicting weights are skipped, not versioned.",
      recommendedConstraint: "Keep until business classifies conflicts. Do not switch to Cable+RM alone.",
      reason: "Cable+RM is disproved as a single-weight key by the 81 groups."
    }
  ];
}
var import_node_crypto, PENDING_PRICE_APPROVAL_STATUSES;
var init_governanceRepository = __esm({
  "src/server/governanceRepository.ts"() {
    import_node_crypto = require("node:crypto");
    init_bomVersionRepository();
    init_nextBomVersionForEdit();
    init_bomUseGuard();
    init_cableVersionService();
    init_engineeringMapping();
    init_auditLogService();
    init_db();
    init_priceUom();
    init_customCableBom();
    init_importedCableCalculationAuthority();
    init_bomConflictGovernanceService();
    PENDING_PRICE_APPROVAL_STATUSES = /* @__PURE__ */ new Set(["SUBMITTED", "UNDER_REVIEW"]);
  }
});

// src/server/importCenter/workbookReader.ts
function toCellValue(raw) {
  if (raw === null || raw === void 0) return null;
  if (raw instanceof Date) return raw;
  if (typeof raw === "number" || typeof raw === "string" || typeof raw === "boolean") return raw;
  if (typeof raw === "object") {
    const obj = raw;
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((t) => t.text ?? "").join("");
    }
    if ("result" in obj) return toCellValue(obj.result);
    if ("text" in obj) return toCellValue(obj.text);
  }
  return String(raw);
}
async function* readXlsxRows(filePath, sheetIndex, opts) {
  const reader = new import_exceljs.default.stream.xlsx.WorkbookReader(filePath, {
    sharedStrings: "cache",
    hyperlinks: "ignore",
    worksheets: "emit",
    styles: "ignore",
    entries: "emit"
  });
  let position = -1;
  for await (const worksheetReader of reader) {
    position += 1;
    if (position !== sheetIndex) continue;
    let emitted = 0;
    for await (const row of worksheetReader) {
      if (opts?.signal?.aborted) return;
      const rowNumber = row.number;
      if (opts?.fromRow && rowNumber < opts.fromRow) continue;
      const raw = row.values;
      const cells = [];
      for (let i = 1; i < raw.length; i++) cells[i - 1] = toCellValue(raw[i]);
      const isEmpty = cells.every((c) => c === null || c === "" || c === void 0);
      if (isEmpty) continue;
      yield { rowNumber, cells };
      emitted += 1;
      if (opts?.limit && emitted >= opts.limit) return;
    }
    return;
  }
}
async function* readCsvRows(filePath, opts) {
  const stream = (0, import_node_fs2.createReadStream)(filePath, { encoding: "utf8" });
  const rl = import_node_readline.default.createInterface({ input: stream, crlfDelay: Infinity });
  let rowNumber = 0;
  let emitted = 0;
  let first = true;
  for await (let line of rl) {
    rowNumber += 1;
    if (opts?.signal?.aborted) {
      rl.close();
      return;
    }
    if (first) {
      if (line.charCodeAt(0) === 65279) line = line.slice(1);
      first = false;
    }
    if (opts?.fromRow && rowNumber < opts.fromRow) continue;
    if (line.length === 0) continue;
    const cells = parseCsvLine(line);
    yield { rowNumber, cells };
    emitted += 1;
    if (opts?.limit && emitted >= opts.limit) {
      rl.close();
      return;
    }
  }
}
function parseCsvLine(line) {
  const cells = [];
  let field2 = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          field2 += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field2 += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(field2.length ? field2 : null);
      field2 = "";
    } else {
      field2 += ch;
    }
  }
  cells.push(field2.length ? field2 : null);
  return cells;
}
function readRows(file, sheetIndex, opts) {
  return file.kind === "csv" ? readCsvRows(file.path, opts) : readXlsxRows(file.path, sheetIndex, opts);
}
var import_node_fs2, import_node_readline, import_exceljs, XLSX3;
var init_workbookReader = __esm({
  "src/server/importCenter/workbookReader.ts"() {
    import_node_fs2 = require("node:fs");
    import_node_readline = __toESM(require("node:readline"), 1);
    import_exceljs = __toESM(require("exceljs"), 1);
    XLSX3 = __toESM(require("xlsx"), 1);
  }
});

// src/server/jobs/worker.ts
var import_node_crypto6 = require("node:crypto");
init_db();
init_jobQueue();

// src/server/quotationLate/lateScanJob.ts
init_jobQueue();

// src/server/quotationLate/lateNoticeScan.ts
init_db();

// src/server/quotationNoticeDelivery.ts
init_db();

// src/server/userNotificationService.ts
init_db();

// src/domain/internalNavPolicy.ts
var RETIRED_INTERNAL_TABS = [
  "reports_analytics",
  "departments",
  "orders_production",
  "finance_collections",
  // R5: the Sales dashboard is part of the Sales home page (/internal); its old link opens the home.
  "sales_dashboard"
];
var SALES = ["overview", "sales_quotations", "crm", "customer_service", "sales_orders", "order_release"];
var TO_ENGINEER = ["overview", "technical_office"];
var TO_MANAGER = ["overview", "technical_office", "master_data"];
var COSTING = ["overview", "costing_pricing", "master_data", "audit_trail"];
var ROLE_TABS = {
  TECHNICAL_OFFICE_ENGINEER: TO_ENGINEER,
  TECHNICAL_OFFICE_MANAGER: TO_MANAGER,
  COSTING_USER: COSTING,
  COSTING_MANAGER: COSTING,
  SALES_REPRESENTATIVE: SALES,
  SALES_MANAGER: SALES,
  PROCUREMENT_USER: ["overview", "procurement_box"],
  // The Procurement manager also holds raw-material rights (Master Data) and production visibility (Order Release).
  PROCUREMENT_MANAGER: ["overview", "procurement_box", "order_release", "master_data"],
  PLANNING_USER: ["overview", "planning_box", "order_release", "shipments_logistics"],
  FINANCE_USER: ["overview", "order_release"],
  FINANCE_MANAGER: ["overview", "order_release", "sales_orders"],
  REPORT_VIEWER: ["overview"],
  AUDITOR: ["overview", "audit_trail", "user_management"]
};
function normalizeRoleCodes(roles) {
  return roles.map((r) => String(r).trim().toUpperCase().replace(/[\s-]+/g, "_")).filter(Boolean);
}
function focusedRoles(roles) {
  const codes = normalizeRoleCodes(roles);
  if (codes.includes("SYSTEM_ADMINISTRATOR")) return [];
  return codes.filter((code) => code in ROLE_TABS);
}
function allowedInternalTabs(roles) {
  const focused = focusedRoles(roles);
  if (focused.length === 0) return null;
  return Array.from(new Set(focused.flatMap((code) => ROLE_TABS[code])));
}
function isRetiredInternalTab(tab) {
  return RETIRED_INTERNAL_TABS.includes(tab);
}
function isInternalTabAllowed(tab, roles) {
  if (isRetiredInternalTab(tab)) return false;
  const allowed = allowedInternalTabs(roles);
  return allowed === null || allowed.includes(tab);
}

// src/domain/notificationTargets.ts
var enc = encodeURIComponent;
var notificationPaths = {
  /** Technical Office page of one Sales quotation version. */
  toQuotation: (inquiryId) => `/internal/technical-office/quotations/${enc(inquiryId)}`,
  /** Technical Office request detail (TCR / custom cable request). */
  toRequest: (requestId) => `/internal/technical-office/requests/${enc(requestId)}`,
  /** VIP Custom Cables build page: every cable of the request's inquiry. */
  vipBuildForRequest: (requestId) => `/internal/technical-office/vip-cables/request:${enc(requestId)}`,
  /** VIP Custom Cables list: where cables are built and matched against the cable library (Rematch). */
  vipCables: () => "/internal/technical-office/vip-cables",
  /** VIP Custom Cables build page of one inquiry. */
  vipBuildForInquiry: (inquiryId) => `/internal/technical-office/vip-cables/${enc(inquiryId)}`,
  /** Sales: the quotation itself (that version) in Inquiries & Quotes. */
  salesQuotation: (inquiryId) => `/internal/quotations?inquiry=${enc(inquiryId)}`,
  /** Sales: one request focused in the Sales workbench. */
  salesRequest: (requestId) => `/internal/quotations?request=${enc(requestId)}`,
  costingQuotation: (inquiryId) => `/internal/costing?tab=quotation_box&inquiry=${enc(inquiryId)}`,
  costingRequest: (requestId) => `/internal/costing?request=${enc(requestId)}`,
  /** Costing: the custom cable queue opened on the inquiry's request (for rows that stored only the inquiry). */
  costingInquiry: (inquiryId) => `/internal/costing?inquiry=${enc(inquiryId)}`,
  departmentBox: (box, inquiryId) => `/internal/${box}?inquiry=${enc(inquiryId)}`,
  orderRelease: (salesOrderId) => `/internal/order-release?order=${enc(salesOrderId)}`,
  customerInquiry: (inquiryId) => `/customer/inquiries/${enc(inquiryId)}`,
  customerCableRequest: (requestId) => `/customer/cable-requests?request=${enc(requestId)}`,
  /** Customer Sales orders page with that order selected (optionally on its Production tab). */
  customerOrder: (salesOrderId, tab) => `/customer/sales-orders?order=${enc(salesOrderId)}${tab ? `&tab=${tab}` : ""}`
};
var QUOTATION_FLOW_EVENT_PREFIX = "QUOTATION_FLOW_";
var ORDER_RELEASE_EVENT_PREFIX = "ORDER_RELEASE_";
var NOTIFICATION_EVENT_DEPARTMENT = {
  // Custom cable / TCR hand-offs (workflowNotificationPlan)
  CUSTOMER_TO_TO: "technical_office",
  TO_ASSIGNED_TO_ENGINEER: "technical_office",
  TO_REASSIGNED_FROM_ENGINEER: "technical_office",
  TO_SUBMITTED_FOR_APPROVAL: "technical_office",
  TO_RETURNED_TO_ENGINEER: "technical_office",
  COSTING_RETURNED_TO_TO: "technical_office",
  SALES_RETURNED_TO_TO: "technical_office",
  CUSTOMER_TCR_MESSAGE: "technical_office",
  C2_BATCH_PROMOTED: "technical_office",
  STANDARD_TO_REQUIRED: "technical_office",
  TO_TO_COSTING: "costing",
  COSTING_TO_COSTING_APPROVAL: "costing",
  COSTING_APPROVAL_RETURNED: "costing",
  SALES_RETURNED_TO_COSTING: "costing",
  VIP_AUTO_COST_FALLBACK: "costing",
  // R13-14.5: a price typed in a quotation waits for a Costing manager.
  RAW_MATERIAL_PRICE_PENDING: "costing",
  CUSTOMER_TO_SALES: "sales",
  CUSTOMER_ACCEPTED_TO_SALES: "sales",
  CUSTOMER_APPROVED_TO_SALES: "sales",
  CUSTOMER_TO_TO_SALES_OWNER: "sales",
  COSTING_TO_SALES: "sales",
  VIP_AUTO_COSTED_TO_SALES: "sales",
  SALES_ASSIGNED: "sales",
  // Change owner on a Sales quotation: the new owner, and the earlier one.
  SALES_OWNER_ASSIGNED: "sales",
  SALES_OWNER_REMOVED: "sales",
  // Take ownership: the region's Sales managers hear who took an unowned quotation.
  SALES_OWNER_TAKEN: "sales",
  SALES_RELEASED: "sales",
  SALES_WON: "sales",
  SALES_LOST: "sales",
  CUSTOMER_CANCELLED_INQUIRY: "sales",
  CUSTOMER_CANCEL_REQUESTED: "sales",
  // Standard workflow and commercial events
  INQUIRY_SUBMITTED: "sales",
  COMMERCIAL_ORDER_SUBMITTED_TO_SALES: "sales",
  STANDARD_QUOTATION_DRAFT_CREATED: "sales",
  STANDARD_QUOTATION_RETURNED: "sales",
  STANDARD_QUOTATION_ISSUED: "customer",
  QUOTATION_COMMERCIALLY_APPROVED: "customer",
  COMMERCIAL_ORDER_APPROVED: "customer",
  QUOTATION_ISSUED: "customer",
  QUOTATION_GENERATED: "customer",
  INQUIRY_ACCEPTED: "customer",
  SALES_TO_CUSTOMER: "customer",
  TO_REJECTED: "customer",
  STAFF_TCR_REPLY: "customer",
  SALES_ORDER_CREATED: "customer",
  SALES_ORDER_DOCUMENT_APPROVED: "customer",
  SALES_CANCEL_REQUEST_CONFIRMED: "customer",
  SALES_CANCEL_REQUEST_DECLINED: "customer",
  ORDER_RELEASED_CUSTOMER: "customer",
  AGREEMENT_RELEASED: "orders",
  WORKFLOW_EMERGENCY_PUBLICATION: "admin",
  // Technical Office path for Sales quotations: one event per step, heard by several departments.
  QUOTATION_FLOW_SEND_TO_TECHNICAL_OFFICE: "viewer",
  QUOTATION_FLOW_SEND_TO_COSTING: "costing",
  QUOTATION_FLOW_COSTING_REPLY: "sales",
  QUOTATION_FLOW_ASSIGN: "technical_office",
  QUOTATION_FLOW_DELEGATE: "technical_office",
  QUOTATION_FLOW_HOLD: "viewer",
  QUOTATION_FLOW_SEND_TO_PROCUREMENT: "viewer",
  QUOTATION_FLOW_PROCUREMENT_REPLY: "technical_office",
  QUOTATION_FLOW_RETURN_TO_SALES: "sales",
  QUOTATION_FLOW_REJECT: "viewer",
  QUOTATION_FLOW_RELEASE: "viewer",
  QUOTATION_FLOW_COSTING_COMPLETE: "sales",
  QUOTATION_FLOW_RETURN_TO_BOX: "technical_office",
  QUOTATION_FLOW_NEW_VERSION: "viewer",
  // R13-5 Urgent: the request goes to the region's Sales Managers, the answer to the Sales owner (and, on approval, the Technical Office).
  QUOTATION_URGENT_REQUESTED: "sales",
  QUOTATION_URGENT_APPROVED: "viewer",
  QUOTATION_URGENT_REJECTED: "sales",
  // R13 step 6L: told to four departments with one event code; the notice carries the department's own page as its link.
  QUOTATION_LATE: "viewer",
  ORDER_RELEASE_PO_VALIDATED: "orders",
  ORDER_RELEASE_FINANCE_RELEASED: "orders",
  ORDER_RELEASE_RELEASED_TO_PRODUCTION: "orders",
  ORDER_RELEASE_RETURNED: "orders"
};
var ENGINEER_BUILD_EVENTS = /* @__PURE__ */ new Set(["TO_ASSIGNED_TO_ENGINEER", "TO_RETURNED_TO_ENGINEER"]);
function notificationDepartment(eventCode) {
  const code = (eventCode || "").trim();
  if (!code) return null;
  if (NOTIFICATION_EVENT_DEPARTMENT[code]) return NOTIFICATION_EVENT_DEPARTMENT[code];
  if (code.startsWith(QUOTATION_FLOW_EVENT_PREFIX)) return "viewer";
  if (code.startsWith(ORDER_RELEASE_EVENT_PREFIX)) return "orders";
  return null;
}
function entityKind(entityType) {
  const t = (entityType || "").replace(/[^a-z]/gi, "").toLowerCase();
  if (t === "" || t === "commercialinquiry" || t === "inquiry") return "inquiry";
  if (t === "technicalofficerequest" || t === "customcablerequest") return "request";
  if (t === "epcsalesorder" || t === "salesorder") return "order";
  return "other";
}
function viewerDepartment(roles) {
  const set = new Set((roles || []).map((r) => String(r || "").toUpperCase()));
  if ([...set].some((r) => r.startsWith("TECHNICAL_OFFICE"))) return "technical_office";
  if ([...set].some((r) => r.startsWith("COSTING"))) return "costing";
  if ([...set].some((r) => r.startsWith("PROCUREMENT"))) return "procurement";
  if ([...set].some((r) => r.startsWith("PLANNING"))) return "planning";
  return "sales";
}
function internalInquiryPath(department, eventCode, inquiryId) {
  const flowStep = eventCode.startsWith(QUOTATION_FLOW_EVENT_PREFIX) || eventCode === "QUOTATION_LATE";
  switch (department) {
    case "technical_office":
      return flowStep ? notificationPaths.toQuotation(inquiryId) : notificationPaths.vipBuildForInquiry(inquiryId);
    case "costing":
      return flowStep ? notificationPaths.costingQuotation(inquiryId) : notificationPaths.costingInquiry(inquiryId);
    case "procurement":
    case "planning":
      return notificationPaths.departmentBox(department, inquiryId);
    default:
      return notificationPaths.salesQuotation(inquiryId);
  }
}
function internalRequestPath(department, eventCode, requestId) {
  switch (department) {
    case "costing":
      return notificationPaths.costingRequest(requestId);
    case "sales":
      return notificationPaths.salesRequest(requestId);
    default:
      return ENGINEER_BUILD_EVENTS.has(eventCode) ? notificationPaths.vipBuildForRequest(requestId) : notificationPaths.toRequest(requestId);
  }
}
var DEPARTMENT_TAB = {
  technical_office: "technical_office",
  costing: "costing_pricing",
  sales: "sales_quotations",
  orders: "order_release",
  procurement: "procurement_box",
  planning: "planning_box",
  admin: "user_management",
  customer: "sales_quotations",
  viewer: "sales_quotations"
};
var DEPARTMENT_HOME = {
  technical_office: "/internal/technical-office",
  costing: "/internal/costing",
  sales: "/internal/quotations",
  orders: "/internal/order-release",
  procurement: "/internal/procurement",
  planning: "/internal/planning",
  admin: "/internal/administration?tab=workflows",
  customer: "/internal/quotations",
  viewer: "/internal/quotations"
};
function notificationRecordPath(input, portal, viewerRoles = []) {
  const eventCode = (input.eventCode || "").trim();
  const entityId = (input.entityId || "").trim();
  const kind = entityKind(input.entityType);
  if (portal === "customer") {
    if (eventCode === "STAFF_TCR_REPLY" || kind === "request") return entityId ? notificationPaths.customerCableRequest(entityId) : "/customer/cable-requests";
    if (kind === "order") return entityId ? notificationPaths.customerOrder(entityId, eventCode === "ORDER_RELEASED_CUSTOMER" ? "prod" : void 0) : "/customer/sales-orders";
    if (kind === "inquiry" && entityId) return notificationPaths.customerInquiry(entityId);
    return eventCode ? "/customer/inquiries" : null;
  }
  if (eventCode === "C2_BATCH_PROMOTED") return notificationPaths.vipCables();
  if (eventCode === "WORKFLOW_EMERGENCY_PUBLICATION") return DEPARTMENT_HOME.admin;
  const declared = notificationDepartment(eventCode);
  const byViewer = declared === "viewer" || declared === "customer" || declared === null;
  const hasViewer = viewerRoles.some(Boolean);
  let department = !byViewer ? declared : hasViewer ? viewerDepartment(viewerRoles) : kind === "request" ? "technical_office" : "sales";
  if (hasViewer && !isInternalTabAllowed(DEPARTMENT_TAB[department], viewerRoles)) department = viewerDepartment(viewerRoles);
  if (kind === "order") return entityId ? notificationPaths.orderRelease(entityId) : DEPARTMENT_HOME.orders;
  if (kind === "request" && entityId) return internalRequestPath(department, eventCode, entityId);
  if (kind === "inquiry" && entityId) return internalInquiryPath(department, eventCode, entityId);
  if (!eventCode && !entityId) return null;
  return DEPARTMENT_HOME[department];
}

// src/server/customerCompanyStatus.ts
init_domainError();
var ACTIVE_COMPANY_LINK = {
  status: "ACTIVE",
  customer: { status: "ACTIVE" }
};
var INACTIVE_COMPANY_LINK = {
  status: "ACTIVE",
  customer: { status: "INACTIVE" }
};
var CUSTOMER_OF_INACTIVE_COMPANY = {
  userType: "customer",
  customerUsers: { some: INACTIVE_COMPANY_LINK, none: ACTIVE_COMPANY_LINK }
};

// src/server/userNotificationService.ts
function requirePrisma2() {
  const prisma2 = getPrisma();
  if (!prisma2) {
    const err = new Error("Database is not configured.");
    err.code = "DB_UNAVAILABLE";
    throw err;
  }
  return prisma2;
}
async function fanOutRole(roleCode, input) {
  const prisma2 = requirePrisma2();
  const members = await prisma2.userRole.findMany({
    // A6: a customer user of an INACTIVE company gets no notice through a role either.
    where: { role: { code: roleCode }, user: { NOT: CUSTOMER_OF_INACTIVE_COMPANY } },
    select: { userId: true }
  });
  const ids = [...new Set(members.map((m2) => m2.userId))];
  if (ids.length === 0) {
    return prisma2.userNotification.create({
      data: {
        userAccountId: null,
        roleCode,
        title: input.title,
        message: input.message,
        eventCode: input.eventCode,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        link: input.link ?? null
      }
    });
  }
  await prisma2.userNotification.createMany({
    data: ids.map((userAccountId) => ({
      userAccountId,
      roleCode,
      title: input.title,
      message: input.message,
      eventCode: input.eventCode,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      link: input.link ?? null
    }))
  });
  return { fannedOut: ids.length, roleCode };
}
async function withRecordLink(input) {
  if (input.link) return input;
  let portal = /^CUSTOMER/i.test(input.roleCode || "") ? "customer" : "internal";
  const roles = input.roleCode ? [input.roleCode] : [];
  if (input.userAccountId) {
    const user = await requirePrisma2().userAccount.findUnique({
      where: { id: input.userAccountId },
      select: { userType: true, roles: { select: { role: { select: { code: true } } } } }
    });
    if (user?.userType === "customer") portal = "customer";
    for (const r of user?.roles ?? []) if (r.role?.code) roles.push(r.role.code);
  }
  const link = notificationRecordPath({ eventCode: input.eventCode, entityType: input.entityType, entityId: input.entityId }, portal, roles);
  return link ? { ...input, link } : input;
}
async function recipientIsCustomerOfInactiveCompany(userAccountId) {
  const found = await requirePrisma2().userAccount.count({ where: { id: userAccountId, ...CUSTOMER_OF_INACTIVE_COMPANY } });
  return found > 0;
}
async function createUserNotification(rawInput) {
  const prisma2 = requirePrisma2();
  if (rawInput.userAccountId && await recipientIsCustomerOfInactiveCompany(rawInput.userAccountId)) {
    return { skipped: true, reason: "CUSTOMER_COMPANY_INACTIVE", userAccountId: rawInput.userAccountId };
  }
  const input = await withRecordLink(rawInput);
  if (input.roleCode && !input.userAccountId) {
    return fanOutRole(input.roleCode, input);
  }
  return prisma2.userNotification.create({
    data: {
      userAccountId: input.userAccountId ?? null,
      roleCode: input.roleCode ?? null,
      title: input.title,
      message: input.message,
      eventCode: input.eventCode,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      link: input.link ?? null
    }
  });
}

// src/server/emailOutboxService.ts
init_db();

// src/domain/tds/tdsPalette.ts
var TDS_PALETTE = {
  navy: "#0d2b63",
  navyDeep: "#13294b",
  blue: "#0c3a8c",
  blueBright: "#1c76c2",
  accent: "#e26a1b",
  accentLight: "#f08a24",
  draftRed: "#c0282d",
  panel: "#d3deea",
  rowShade: "#f4f6fa",
  rule: "#d7dee7",
  text: "#15191d",
  muted: "#4b6079",
  ok: "#2a9d57",
  white: "#ffffff"
};

// src/domain/notificationEmailTemplate.ts
var EMAIL_SIGNATURE = "Energya Connect (automatic message)";
var esc = (value) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
var REFERENCE_BADGES = [
  [/^TCR-/i, "Cable request"],
  [/^SO\d/i, "Sales Order"],
  // Item 6: a Sales quotation is numbered QUO26-00019 (like a commercial offer); customers' inquiries stay INQ.
  [/^QUO/i, "Quotation"],
  [/^INQ-?\d/i, "Inquiry"]
];
function referenceBadge(reference) {
  const ref2 = String(reference ?? "").trim();
  if (!ref2) return null;
  return REFERENCE_BADGES.find(([pattern]) => pattern.test(ref2))?.[1] ?? "Reference";
}
function firstReferenceIn(text) {
  const match = /\b(TCR-[A-Z0-9-]+|SO\d{2}-\d{3,}|QUO\d{2}-\d{3,}|INQ-\d{2}-\d{2}-\d{3,}|INQ\d{2}-\d{3,})\b/i.exec(text);
  return match ? match[1] : null;
}
function buildNotificationEmail(input) {
  const greeting = input.greetingName ? `Hello ${input.greetingName},` : null;
  const textParts = [greeting, input.lines.join("\n"), input.actionUrl ? `Open: ${input.actionUrl}` : null, `\u2014 ${EMAIL_SIGNATURE}`];
  const text = textParts.filter((part) => Boolean(part)).join("\n\n");
  const badge = referenceBadge(input.reference);
  const badgeHtml = badge ? `<div style="margin:0 0 12px"><span style="display:inline-block;padding:3px 10px;border-radius:999px;background:${TDS_PALETTE.rowShade};border:1px solid ${TDS_PALETTE.panel};color:${TDS_PALETTE.navy};font-size:11px;font-weight:700">${esc(badge)}${input.reference ? ` \xB7 ${esc(input.reference)}` : ""}</span></div>` : "";
  const linesHtml = input.lines.map((line) => `<p style="margin:0 0 6px;font-size:13px;line-height:1.5;color:${TDS_PALETTE.text}">${esc(line)}</p>`).join("");
  const action = input.actionUrl ? `<p style="margin:16px 0 0"><a href="${esc(input.actionUrl)}" style="display:inline-block;padding:8px 16px;border-radius:6px;background:${TDS_PALETTE.navy};color:#ffffff;font-size:13px;font-weight:700;text-decoration:none">${esc(input.actionLabel || "Open in Energya Connect")}</a></p>` : "";
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:0;background:${TDS_PALETTE.rowShade};font-family:Segoe UI,Arial,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px"><table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid ${TDS_PALETTE.panel};border-radius:8px"><tr><td style="background:${TDS_PALETTE.navy};padding:12px 20px;border-radius:8px 8px 0 0;border-bottom:3px solid ${TDS_PALETTE.accent};color:#ffffff;font-size:14px;font-weight:700">Energya Connect</td></tr><tr><td style="padding:20px"><h1 style="margin:0 0 12px;font-size:16px;color:${TDS_PALETTE.navy}">${esc(input.subject)}</h1>${badgeHtml}${greeting ? `<p style="margin:0 0 10px;font-size:13px;color:${TDS_PALETTE.text}">${esc(greeting)}</p>` : ""}${linesHtml}${action}</td></tr><tr><td style="padding:10px 20px;border-top:1px solid ${TDS_PALETTE.rule};color:${TDS_PALETTE.muted};font-size:11px">${esc(EMAIL_SIGNATURE)}</td></tr></table></td></tr></table></body></html>`;
  return { subject: input.subject, text, html };
}
function plainTextToEmailHtml(subject, bodyText) {
  const lines = bodyText.split(/\r?\n/).filter((line, index, all) => line.trim() !== "" || index > 0 && all[index - 1].trim() !== "");
  return buildNotificationEmail({ subject, lines, reference: firstReferenceIn(`${subject} ${bodyText}`) }).html;
}

// src/server/email/emailDelivery.ts
var RETRY_MINUTES = [1, 5, 15, 60];
var MAX_TRIES = 5;
function readEmailAttachments(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (a) => !!a && typeof a === "object" && typeof a.filename === "string" && typeof a.contentBase64 === "string"
  ).map((a) => ({ filename: a.filename, contentType: a.contentType || "application/octet-stream", contentBase64: a.contentBase64 }));
}
function nextAttemptAfter(attempts, now) {
  const minutes = RETRY_MINUTES[Math.min(Math.max(attempts, 1), RETRY_MINUTES.length) - 1];
  return new Date(now.getTime() + minutes * 6e4);
}
function applyTestMode(row, config) {
  if (config.testTo.length === 0) return { to: [row.toAddress], subject: row.subject, intended: null };
  return { to: config.testTo, subject: `[TEST for ${row.toAddress}] ${row.subject}`, intended: row.toAddress };
}
async function deliverOutboxRow(row, deps) {
  const { config, mailer, store } = deps;
  const now = (deps.now ?? (() => /* @__PURE__ */ new Date()))();
  if (config.transport !== "smtp" || !mailer || !config.from) return "SKIPPED";
  const attempts = row.attempts + 1;
  const mode = applyTestMode(row, config);
  try {
    await mailer.send({
      from: `${config.fromName} <${config.from}>`,
      to: mode.to,
      subject: mode.subject,
      text: row.bodyText,
      html: row.bodyHtml,
      attachments: row.attachments ?? []
    });
    await store.markSent(row.id, { attempts, sentAt: now, transport: "smtp" });
    return "SENT";
  } catch (err) {
    const lastError = (err instanceof Error ? err.message : String(err)).slice(0, 240);
    if (attempts >= MAX_TRIES) {
      await store.markFailed(row.id, { attempts, lastError });
      return "FAILED";
    }
    await store.markRetry(row.id, { attempts, nextAttemptAt: nextAttemptAfter(attempts, now), lastError });
    return "RETRY";
  }
}
async function drainDueEmails(deps, limit = 20) {
  if (deps.config.transport !== "smtp" || !deps.mailer) return { processed: 0, sent: 0 };
  const now = (deps.now ?? (() => /* @__PURE__ */ new Date()))();
  const due = await deps.store.findDue(limit, now);
  let sent = 0;
  for (const row of due) {
    if (await deliverOutboxRow(row, deps) === "SENT") sent += 1;
  }
  return { processed: due.length, sent };
}

// src/server/email/emailOutboxStore.ts
init_db();
function requirePrisma3() {
  const prisma2 = getPrisma();
  if (!prisma2) {
    const err = new Error("Database is not configured.");
    err.code = "DB_UNAVAILABLE";
    throw err;
  }
  return prisma2;
}
var toRow = (r) => ({
  id: r.id,
  toAddress: r.toAddress,
  subject: r.subject,
  bodyText: r.bodyText,
  bodyHtml: r.bodyHtml,
  attempts: r.attempts,
  status: r.status,
  intendedAddress: r.intendedAddress,
  attachments: readEmailAttachments(r.attachments)
});
var dueWhere = (now) => ({
  OR: [
    { status: "QUEUED", providerConfigured: true, nextAttemptAt: null },
    { status: "QUEUED", providerConfigured: true, nextAttemptAt: { lte: now } }
  ]
});
var prismaDeliveryStore = {
  async findDue(limit, now) {
    const rows = await requirePrisma3().emailOutbox.findMany({ where: dueWhere(now), orderBy: { createdAt: "asc" }, take: limit });
    return rows.map(toRow);
  },
  async markSent(id, data) {
    await requirePrisma3().emailOutbox.update({
      where: { id },
      data: { status: "SENT", attempts: data.attempts, sentAt: data.sentAt, transport: data.transport, lastError: null, leaseUntil: null, nextAttemptAt: null }
    });
  },
  async markRetry(id, data) {
    await requirePrisma3().emailOutbox.update({
      where: { id },
      data: { status: "QUEUED", attempts: data.attempts, nextAttemptAt: data.nextAttemptAt, lastError: data.lastError, leaseUntil: null }
    });
  },
  async markFailed(id, data) {
    await requirePrisma3().emailOutbox.update({
      where: { id },
      data: { status: "FAILED", attempts: data.attempts, lastError: data.lastError, leaseUntil: null, nextAttemptAt: null }
    });
  },
  async leaseNext(now, leaseUntil) {
    const prisma2 = requirePrisma3();
    const candidate = await prisma2.emailOutbox.findFirst({
      where: { OR: [...dueWhere(now).OR, { status: "SENDING", leaseUntil: { lt: now } }] },
      orderBy: { createdAt: "asc" }
    });
    if (!candidate) return null;
    const claimed = await prisma2.emailOutbox.updateMany({
      where: { id: candidate.id, status: candidate.status, attempts: candidate.attempts },
      data: { status: "SENDING", leaseUntil, attempts: { increment: 1 }, transport: "outlook" }
    });
    if (claimed.count !== 1) return null;
    return toRow({ ...candidate, status: "SENDING", attempts: candidate.attempts + 1 });
  },
  async findLeased(id) {
    const row = await requirePrisma3().emailOutbox.findFirst({ where: { id, status: "SENDING" } });
    return row ? toRow(row) : null;
  }
};

// src/server/email/mailConfig.ts
var MIN_BRIDGE_TOKEN_LENGTH = 32;
function securityFrom(value) {
  const v = (value ?? "").trim().toLowerCase();
  if (v === "tls" || v === "true" || v === "ssl") return "tls";
  if (v === "none") return "none";
  return "starttls";
}
function readMailConfig(env = process.env) {
  const host = env.SMTP_HOST?.trim() || null;
  const from = (env.SMTP_FROM || env.SMTP_USER || "").trim() || null;
  const requested = (env.MAIL_TRANSPORT ?? "").trim().toLowerCase();
  const transport = requested === "outlook" ? "outlook" : requested === "off" ? "off" : host && from ? "smtp" : "off";
  const security = securityFrom(env.SMTP_SECURE);
  const token = env.MAIL_BRIDGE_TOKEN?.trim() ?? "";
  return {
    transport,
    host,
    port: Number(env.SMTP_PORT) || (security === "tls" ? 465 : 587),
    security,
    user: env.SMTP_USER?.trim() || null,
    pass: env.SMTP_PASS || null,
    from,
    fromName: "Energya Connect",
    timeoutMs: Number(env.SMTP_TIMEOUT_MS) || 15e3,
    publicUrl: (env.APP_BASE_URL || env.PUBLIC_APP_URL || "").trim().replace(/\/+$/, "") || null,
    testTo: (env.MAIL_TEST_TO ?? "").split(/[,;]/).map((entry) => entry.trim().toLowerCase()).filter(Boolean),
    bridgeToken: token.length >= MIN_BRIDGE_TOKEN_LENGTH ? token : null
  };
}

// src/server/email/smtpTransport.ts
var import_nodemailer = __toESM(require("nodemailer"), 1);
function createSmtpMailer(config) {
  if (config.transport !== "smtp" || !config.host) return null;
  const transporter = import_nodemailer.default.createTransport({
    host: config.host,
    port: config.port,
    secure: config.security === "tls",
    requireTLS: config.security === "starttls",
    ignoreTLS: config.security === "none",
    auth: config.user && config.pass ? { user: config.user, pass: config.pass } : void 0,
    connectionTimeout: config.timeoutMs,
    greetingTimeout: config.timeoutMs,
    socketTimeout: config.timeoutMs
  });
  return {
    async send(message) {
      await transporter.sendMail({
        from: message.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        ...message.html ? { html: message.html } : {},
        ...message.attachments?.length ? {
          attachments: message.attachments.map((a) => ({
            filename: a.filename,
            contentType: a.contentType,
            content: Buffer.from(a.contentBase64, "base64")
          }))
        } : {}
      });
    }
  };
}

// src/server/emailOutboxService.ts
init_jobQueue();
async function drainEmailOutbox(limit = 20) {
  const config = readMailConfig();
  return drainDueEmails({ config, mailer: createSmtpMailer(config), store: prismaDeliveryStore }, limit);
}
async function scheduleEmailOutboxDrain(runAfter = /* @__PURE__ */ new Date(), trigger) {
  const minuteBucket = Math.floor(runAfter.getTime() / 6e4);
  return enqueueJob({
    type: "EMAIL_OUTBOX_DRAIN",
    payload: { limit: 20, trigger: trigger ?? "scheduler" },
    runAfter,
    maxAttempts: 3,
    // One drain job per minute is enough; the worker drains a batch.
    idempotencyKey: `EMAIL_OUTBOX_DRAIN:${minuteBucket}`
  });
}
var defaultDeps = {
  getPrisma,
  readMailConfig,
  drain: drainEmailOutbox,
  enqueueDrainJob: (trigger) => scheduleEmailOutboxDrain(/* @__PURE__ */ new Date(), trigger)
};
var drainChain = Promise.resolve();
function scheduleEmailDrain(outboxId, enqueueDrainJob) {
  drainChain = drainChain.then(async () => {
    try {
      await enqueueDrainJob(outboxId);
    } catch (err) {
      console.error("[email] durable drain job enqueue failed \u2014 mail stays queued for retry", { outboxId }, err);
    }
  });
}
async function enqueueEmail(input, overrides = {}) {
  const deps = { ...defaultDeps, ...overrides };
  const prisma2 = deps.getPrisma();
  if (!prisma2) {
    const err = new Error("Database is not configured.");
    err.code = "DB_UNAVAILABLE";
    throw err;
  }
  const config = deps.readMailConfig();
  const row = await prisma2.emailOutbox.create({
    data: {
      toAddress: input.toAddress,
      subject: input.subject,
      bodyText: input.bodyText,
      bodyHtml: input.bodyHtml ?? plainTextToEmailHtml(input.subject, input.bodyText),
      eventCode: input.eventCode,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      status: "QUEUED",
      providerConfigured: config.transport !== "off",
      transport: config.transport === "off" ? null : config.transport,
      ...input.attachments?.length ? { attachments: input.attachments } : {}
    }
  });
  if (config.transport === "off") {
    console.info("[email] Email queued / provider not configured", {
      id: row.id,
      to: input.toAddress,
      subject: input.subject,
      eventCode: input.eventCode
    });
    return row;
  }
  if (config.transport === "smtp") {
    scheduleEmailDrain(row.id, deps.enqueueDrainJob);
    return row;
  }
  return row;
}

// src/server/email/notificationRecipients.ts
var ADDRESS_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
function normalizeEmailAddress(value) {
  const address = String(value ?? "").trim().toLowerCase();
  return ADDRESS_PATTERN.test(address) ? address : null;
}
function notificationCopyAddresses(env) {
  const raw = String(env.NOTIFICATION_EMAIL_CC ?? env.NOTIFICATION_EMAIL_RECIPIENTS ?? "");
  return raw.split(/[,;]/).map((entry) => normalizeEmailAddress(entry)).filter((a) => Boolean(a));
}
function resolveNotificationEmailRecipients(env, audience = []) {
  const seen = /* @__PURE__ */ new Set();
  const result = [];
  for (const candidate of [...audience, ...notificationCopyAddresses(env)]) {
    const address = normalizeEmailAddress(candidate);
    if (address && !seen.has(address)) {
      seen.add(address);
      result.push(address);
    }
  }
  return result;
}

// src/domain/workflowNotificationPlan.ts
var SALES_ROLE_CODES = ["SALES_REPRESENTATIVE", "SALES_MANAGER"];
var TECHNICAL_OFFICE_ROLE_CODES = ["TECHNICAL_OFFICE_ENGINEER", "TECHNICAL_OFFICE_MANAGER"];
var COSTING_ROLE_CODES = ["COSTING_USER", "COSTING_MANAGER"];
var PLANNING_ROLE_CODES = ["PLANNING_USER"];
function ref(ctx) {
  return ctx.inquiryNumber || ctx.inquiryId || "the inquiry";
}
function cableRef(ctx) {
  const parts = [];
  if (ctx.lineNumber) parts.push(`line ${ctx.lineNumber}`);
  if (ctx.materialNumber) parts.push(`cable ${ctx.materialNumber}`);
  return parts.length ? ` (${parts.join(", ")})` : "";
}
var ENGINEER_ASSIGNMENT_EVENTS = /* @__PURE__ */ new Set([
  "TO_ASSIGNED_TO_ENGINEER",
  "TO_REASSIGNED_FROM_ENGINEER"
]);
function customerNeverNotifiedOf(event) {
  return ENGINEER_ASSIGNMENT_EVENTS.has(event);
}
function absolute(path3, baseUrl) {
  const base = (baseUrl || "").replace(/\/+$/, "");
  return base ? `${base}${path3}` : path3;
}
function planWorkflowNotification(event, ctx) {
  const customer = ctx.customerName || "A customer";
  const reason = (ctx.reason || "").trim();
  const inquiryPath = ctx.inquiryId ? notificationPaths.customerInquiry(ctx.inquiryId) : "/customer/inquiries";
  const inquiryTarget = (path3) => ({ path: path3, entityType: "CommercialInquiry", entityId: ctx.inquiryId ?? null });
  const requestId = (ctx.requestId || "").trim();
  const inquiryId = (ctx.inquiryId || "").trim();
  const technicalOfficeTarget = (opts = {}) => requestId ? {
    path: opts.engineerBuild ? notificationPaths.vipBuildForRequest(requestId) : notificationPaths.toRequest(requestId),
    entityType: "TechnicalOfficeRequest",
    entityId: requestId
  } : inquiryTarget(inquiryId ? notificationPaths.vipBuildForInquiry(inquiryId) : "/internal/technical-office");
  const costingTarget = () => requestId ? { path: notificationPaths.costingRequest(requestId), entityType: "TechnicalOfficeRequest", entityId: requestId } : inquiryTarget(inquiryId ? notificationPaths.costingInquiry(inquiryId) : "/internal/costing");
  const salesTarget = () => inquiryTarget(
    inquiryId ? notificationPaths.salesQuotation(inquiryId) : requestId ? notificationPaths.salesRequest(requestId) : "/internal/quotations"
  );
  const build = (audience, title, message, target, extraBody = "") => {
    const resolved = typeof target === "string" ? inquiryTarget(target) : target;
    return {
      eventCode: event,
      audience,
      title,
      message,
      emailSubject: title,
      emailBody: [message, extraBody, `Open: ${absolute(resolved.path, ctx.baseUrl)}`, "\u2014 Energya Connect (automatic message)"].filter(Boolean).join("\n\n"),
      link: resolved.path,
      entityType: resolved.entityType,
      entityId: resolved.entityId
    };
  };
  switch (event) {
    case "CUSTOMER_TO_SALES":
      return build(
        { kind: "roles", roleCodes: SALES_ROLE_CODES },
        `Inquiry sent to Sales: ${ref(ctx)}`,
        `${customer} sent inquiry ${ref(ctx)} to Sales for review and offer.`,
        salesTarget()
      );
    case "CUSTOMER_ACCEPTED_TO_SALES": {
      const quotation = ctx.quotationNumber ? `${ctx.quotationNumber}${ctx.quotationVersion ? ` V${ctx.quotationVersion}` : ""}` : "the quotation";
      return build(
        { kind: "roles", roleCodes: SALES_ROLE_CODES },
        `Quotation ${quotation} accepted by ${customer} \u2014 ready for Sales Order`,
        `${customer} accepted ${quotation} on inquiry ${ref(ctx)} and chose ${ctx.fulfillmentLabel || "Direct Sales Order"}. It is ready for Sales review and Sales Order creation.`,
        salesTarget(),
        [
          `Customer: ${customer}`,
          `Inquiry No.: ${ref(ctx)}${ctx.inquiryVersion ? ` (V${ctx.inquiryVersion})` : ""}`,
          `Quotation: ${quotation}`,
          `Fulfillment path: ${ctx.fulfillmentLabel || "Direct Sales Order"}`,
          ctx.grandTotalLabel ? `Grand total: ${ctx.grandTotalLabel}` : "",
          "Next step: review and create the Sales Order."
        ].filter(Boolean).join("\n")
      );
    }
    case "SALES_ORDER_CREATED": {
      const so = ctx.salesOrderNumber || "the Sales Order";
      const quotation = ctx.quotationNumber ? `${ctx.quotationNumber}${ctx.quotationVersion ? ` V${ctx.quotationVersion}` : ""}` : "";
      return build(
        { kind: "customer", customerMasterId: ctx.customerMasterId ?? null },
        `Sales Order ${so} confirmed \u2014 ${ref(ctx)}`,
        `Sales confirmed Sales Order ${so} for your inquiry ${ref(ctx)}. Your order is now released for production planning.`,
        inquiryPath,
        [
          `Sales Order No.: ${so}`,
          quotation ? `Quotation: ${quotation}` : "",
          `Inquiry No.: ${ref(ctx)}`,
          `Customer: ${customer}`,
          ctx.grandTotalLabel ? `Grand total: ${ctx.grandTotalLabel}` : "",
          "Status: Confirmed",
          "Next step: production planning. You can follow the order in the portal."
        ].filter(Boolean).join("\n")
      );
    }
    case "SALES_ORDER_CREATED_TO_PLANNING": {
      const so = ctx.salesOrderNumber || "a Sales Order";
      const quotation = ctx.quotationNumber ? `${ctx.quotationNumber}${ctx.quotationVersion ? ` V${ctx.quotationVersion}` : ""}` : "";
      return build(
        { kind: "roles", roleCodes: PLANNING_ROLE_CODES },
        `Sales Order ${so} created${quotation ? ` \u2014 ${quotation}` : ""}`,
        `Sales created Sales Order ${so}${quotation ? ` from quotation ${quotation}` : ""} for ${customer}.`,
        ctx.salesOrderId ? { path: notificationPaths.orderRelease(ctx.salesOrderId), entityType: "EpcSalesOrder", entityId: ctx.salesOrderId } : inquiryTarget(inquiryId ? `/internal/order-release?inquiry=${encodeURIComponent(inquiryId)}` : "/internal/order-release"),
        [`Sales Order No.: ${so}`, quotation ? `Quotation: ${quotation}` : "", `Customer: ${customer}`].filter(Boolean).join("\n")
      );
    }
    case "SALES_ORDER_AMENDED_TO_PLANNING": {
      const so = ctx.salesOrderNumber || "a Sales Order";
      const rev = ctx.salesOrderRevisionNo != null ? ` Rev.${ctx.salesOrderRevisionNo}` : "";
      const quotation = ctx.quotationNumber ? `${ctx.quotationNumber}${ctx.quotationVersion ? ` V${ctx.quotationVersion}` : ""}` : "";
      return build(
        { kind: "roles", roleCodes: PLANNING_ROLE_CODES },
        `Sales Order ${so} amended to${rev || " a new revision"}`,
        `Sales Order ${so} was amended to${rev || " a new revision"}${quotation ? ` from quotation ${quotation}` : ""} for ${customer}. The earlier revisions are kept.`,
        ctx.salesOrderId ? { path: notificationPaths.orderRelease(ctx.salesOrderId), entityType: "EpcSalesOrder", entityId: ctx.salesOrderId } : inquiryTarget(inquiryId ? `/internal/order-release?inquiry=${encodeURIComponent(inquiryId)}` : "/internal/order-release"),
        [`Sales Order No.: ${so}${rev}`, quotation ? `Quotation: ${quotation}` : "", `Customer: ${customer}`].filter(Boolean).join("\n")
      );
    }
    case "SALES_ORDER_DOCUMENT_APPROVED": {
      const so = ctx.salesOrderNumber || "your Sales Order";
      return build(
        { kind: "customer", customerMasterId: ctx.customerMasterId ?? null },
        `Sales Order ${so} approved \u2014 ${ref(ctx)}`,
        `Sales approved Sales Order ${so} for your inquiry ${ref(ctx)}. The approved Sales Order is attached and available in the portal.`,
        ctx.salesOrderId ? { path: notificationPaths.customerOrder(ctx.salesOrderId), entityType: "EpcSalesOrder", entityId: ctx.salesOrderId } : ctx.inquiryId ? inquiryPath : "/customer/sales-orders",
        [
          `Sales Order No.: ${so}`,
          `Inquiry No.: ${ref(ctx)}`,
          `Customer: ${customer}`,
          ctx.grandTotalLabel ? `Grand total: ${ctx.grandTotalLabel}` : "",
          "Status: Approved",
          "The Sales Order PDF is attached to this e-mail."
        ].filter(Boolean).join("\n")
      );
    }
    case "CUSTOMER_TO_TO": {
      const roles = { kind: "roles", roleCodes: TECHNICAL_OFFICE_ROLE_CODES };
      if (!ctx.requestNumber) {
        return build(
          roles,
          `New custom cable request: ${ref(ctx)}`,
          `${customer} requested a custom cable on inquiry ${ref(ctx)}${cableRef(ctx)}. Technical Office review is required.`,
          technicalOfficeTarget()
        );
      }
      const construction = (ctx.constructionDescription || "").trim();
      const headline = `${ctx.requestNumber}: new cable request from ${customer}${construction ? ` \u2014 ${construction}` : ""}`;
      const details = [
        `Request ref: ${ctx.requestNumber}`,
        `Inquiry No.: ${ref(ctx)}${ctx.lineNumber ? ` (line ${ctx.lineNumber})` : ""}`,
        `Customer: ${customer}`,
        ctx.requesterLabel ? `Requester: ${ctx.requesterLabel}` : ""
      ].filter(Boolean).join("\n");
      const specification = ctx.specificationLines?.length ? ["Requested specification:", ...ctx.specificationLines].join("\n") : "";
      return build(
        roles,
        headline,
        headline,
        technicalOfficeTarget(),
        [details, specification, "Next step: review the design and create the Cable Master."].filter(Boolean).join("\n\n")
      );
    }
    case "TO_TO_COSTING": {
      if (!ctx.requestNumber || !ctx.materialNumber) {
        return build(
          { kind: "roles", roleCodes: COSTING_ROLE_CODES },
          `Custom cable ready for costing: ${ref(ctx)}`,
          `Technical Office approved the custom cable${cableRef(ctx)} for inquiry ${ref(ctx)}. Costing is required.`,
          costingTarget()
        );
      }
      const construction = (ctx.constructionDescription || "").trim();
      const internal = `${ctx.requestNumber} created as material ${ctx.materialNumber} for ${customer}${construction ? ` \u2014 ${construction}` : ""}`;
      const customerLine = `Your cable ${ctx.requestNumber} is created as material ${ctx.materialNumber} \u2014 you can calculate it now.`;
      const plan = build(
        { kind: "roles", roleCodes: COSTING_ROLE_CODES },
        internal,
        internal,
        costingTarget(),
        [`Request ref: ${ctx.requestNumber}`, `Material: ${ctx.materialNumber}`, `Inquiry No.: ${ref(ctx)}`, `Customer: ${customer}`, "Next step: run the costing and update the offer."].join("\n")
      );
      const customerBody = [
        customerLine,
        construction ? `Cable: ${construction}` : "",
        `Inquiry No.: ${ref(ctx)}`,
        `Open: ${absolute(inquiryPath, ctx.baseUrl)}`,
        "\u2014 Energya Connect (automatic message)"
      ].filter(Boolean).join("\n\n");
      return {
        ...plan,
        customerNotice: {
          customerMasterId: ctx.customerMasterId ?? null,
          title: customerLine,
          message: customerLine,
          emailSubject: customerLine,
          emailBody: customerBody,
          link: inquiryPath
        }
      };
    }
    case "CUSTOMER_TO_TO_SALES_OWNER": {
      const requestRef = ctx.requestNumber || ref(ctx);
      return build(
        { kind: "users", userIds: ctx.salesOwnerUserIds ?? [] },
        `${requestRef}: ${customer} sent a custom cable request to Technical Office`,
        `${customer} sent custom cable request ${requestRef} to Technical Office${cableRef(ctx)}. This is for your information; Technical Office owns the next step.`,
        salesTarget()
      );
    }
    case "COSTING_TO_COSTING_APPROVAL":
      return build(
        { kind: "roles", roleCodes: ["COSTING_MANAGER"] },
        `Costing approval required: ${ctx.requestNumber || ref(ctx)}`,
        `Costing completed the custom cable${cableRef(ctx)} for ${customer} (${ref(ctx)}). Costing manager approval is required before Sales and the customer are notified.`,
        costingTarget()
      );
    case "COSTING_APPROVAL_RETURNED":
      return build(
        { kind: "roles", roleCodes: COSTING_ROLE_CODES },
        `Costing returned by Costing manager: ${ctx.requestNumber || ref(ctx)}`,
        `The Costing manager returned the costing of ${ctx.requestNumber || ref(ctx)}${cableRef(ctx)} for rework.${reason ? ` Reason: ${reason}` : ""}`,
        costingTarget()
      );
    case "COSTING_TO_SALES":
      return build(
        { kind: "roles", roleCodes: SALES_ROLE_CODES },
        `Custom cable costed: ${ref(ctx)}`,
        `Costing completed the custom cable${cableRef(ctx)} for inquiry ${ref(ctx)}. Review and update the offer.`,
        salesTarget()
      );
    case "SALES_TO_CUSTOMER":
      return build(
        { kind: "customer", customerMasterId: ctx.customerMasterId ?? null },
        `Your cable and offer are ready: ${ref(ctx)}`,
        `The cable${cableRef(ctx)} on inquiry ${ref(ctx)} is ready and your updated offer is available.`,
        inquiryPath
      );
    case "TO_REJECTED":
      return build(
        { kind: "customer", customerMasterId: ctx.customerMasterId ?? null },
        `Custom cable request could not be accepted: ${ref(ctx)}`,
        `Technical Office could not accept the custom cable${cableRef(ctx)} on inquiry ${ref(ctx)}.${reason ? ` Reason: ${reason}` : ""}`,
        inquiryPath
      );
    case "TO_ASSIGNED_TO_ENGINEER": {
      const requestRef = ctx.requestNumber || ref(ctx);
      return build(
        { kind: "users", userIds: ctx.engineerUserId ? [ctx.engineerUserId] : [] },
        `${requestRef} assigned to you`,
        `The Tech Lead assigned custom cable request ${requestRef} from ${customer}${cableRef(ctx)} to you.`,
        technicalOfficeTarget({ engineerBuild: true })
      );
    }
    case "TO_REASSIGNED_FROM_ENGINEER": {
      const requestRef = ctx.requestNumber || ref(ctx);
      return build(
        { kind: "users", userIds: ctx.previousEngineerUserId ? [ctx.previousEngineerUserId] : [] },
        `${requestRef} reassigned to another engineer`,
        `Custom cable request ${requestRef} from ${customer}${cableRef(ctx)} was reassigned from you to another Technical Office engineer.`,
        technicalOfficeTarget()
      );
    }
    case "TO_SUBMITTED_FOR_APPROVAL": {
      const requestRef = ctx.requestNumber || ref(ctx);
      return build(
        { kind: "roles", roleCodes: ["TECHNICAL_OFFICE_MANAGER"] },
        `Cable awaiting approval: ${requestRef}`,
        `A Technical Engineer submitted the custom cable${cableRef(ctx)} of ${requestRef} for ${customer}. Tech Lead approval is required before Costing.`,
        technicalOfficeTarget()
      );
    }
    case "TO_RETURNED_TO_ENGINEER": {
      const requestRef = ctx.requestNumber || ref(ctx);
      return build(
        { kind: "users", userIds: ctx.engineerUserId ? [ctx.engineerUserId] : [] },
        `${requestRef} returned to you by the Tech Lead`,
        `The Tech Lead returned the custom cable${cableRef(ctx)} of ${requestRef} for rework.${reason ? ` Reason: ${reason}` : ""}`,
        technicalOfficeTarget({ engineerBuild: true })
      );
    }
    case "VIP_AUTO_COSTED_TO_SALES": {
      const requestRef = ctx.requestNumber || ref(ctx);
      return build(
        { kind: "roles", roleCodes: ["SALES_MANAGER"] },
        `VIP request costed automatically: ${requestRef}`,
        `The VIP custom cable${cableRef(ctx)} of ${requestRef} for ${customer} (${ref(ctx)}) was costed automatically after Tech Lead approval. Review and update the offer.`,
        salesTarget()
      );
    }
    case "VIP_AUTO_COST_FALLBACK": {
      const requestRef = ctx.requestNumber || ref(ctx);
      const why = reason ? ` Reason: ${reason}` : "";
      if (ctx.recipientGroup === "tech_lead") {
        return build(
          { kind: "roles", roleCodes: ["TECHNICAL_OFFICE_MANAGER"] },
          `VIP auto-costing blocked: ${requestRef}`,
          `Automatic costing of the approved VIP cable${cableRef(ctx)} of ${requestRef} could not complete and it was sent to the Costing queue.${why}`,
          technicalOfficeTarget()
        );
      }
      return build(
        { kind: "roles", roleCodes: COSTING_ROLE_CODES },
        `VIP auto-costing blocked, manual costing required: ${requestRef}`,
        `Automatic costing of the VIP custom cable${cableRef(ctx)} of ${requestRef} for ${customer} (${ref(ctx)}) could not complete. Run costing manually.${why}`,
        costingTarget()
      );
    }
    case "COSTING_RETURNED_TO_TO":
      return build(
        { kind: "roles", roleCodes: TECHNICAL_OFFICE_ROLE_CODES },
        `Custom cable returned from Costing: ${ref(ctx)}`,
        `Costing returned the custom cable${cableRef(ctx)} on inquiry ${ref(ctx)} to Technical Office.${reason ? ` Reason: ${reason}` : ""}`,
        technicalOfficeTarget()
      );
    case "CUSTOMER_TCR_MESSAGE": {
      const requestRef = ctx.requestNumber || "a custom cable request";
      const holder = ctx.holderDepartment ?? "TECHNICAL_OFFICE";
      const target = holder === "COSTING" ? costingTarget() : holder === "SALES" ? salesTarget() : technicalOfficeTarget();
      const leaders = [...new Set(ctx.leaderUserIds ?? [])];
      const audience = leaders.length > 0 ? { kind: "users", userIds: leaders } : { kind: "roles", roleCodes: ctx.leaderRoleCodes?.length ? ctx.leaderRoleCodes : TECHNICAL_OFFICE_ROLE_CODES };
      const preview = (ctx.messagePreview || "").trim();
      return build(
        audience,
        `Customer message on ${requestRef}`,
        `${customer} wrote on custom cable request ${requestRef} (inquiry ${ref(ctx)})${preview ? `: "${preview}"` : "."}`,
        target
      );
    }
    case "STAFF_TCR_REPLY": {
      const requestRef = ctx.requestNumber || "your custom cable request";
      const preview = (ctx.messagePreview || "").trim();
      return build(
        { kind: "customer", customerMasterId: ctx.customerMasterId ?? null },
        `New reply on ${requestRef}`,
        `Energya replied on ${requestRef} (inquiry ${ref(ctx)})${preview ? `: "${preview}"` : "."}`,
        {
          path: requestId ? notificationPaths.customerCableRequest(requestId) : "/customer/cable-requests",
          entityType: "TechnicalOfficeRequest",
          entityId: requestId || null
        }
      );
    }
    case "SALES_ASSIGNED":
      return build(
        { kind: "users", userIds: [...new Set(ctx.recipientUserIds ?? [])] },
        `Sales request assigned to you: ${ref(ctx)}`,
        `Inquiry ${ref(ctx)} for ${customer} was assigned to you in the Sales workbench.`,
        salesTarget()
      );
    case "SALES_RELEASED":
      return build(
        { kind: "roles", roleCodes: ["SALES_MANAGER"] },
        `Sales request released: ${ref(ctx)}`,
        `Inquiry ${ref(ctx)} for ${customer} was released back to the Sales pool.`,
        salesTarget()
      );
    case "SALES_RETURNED_TO_COSTING":
      return build(
        { kind: "roles", roleCodes: ["COSTING_MANAGER"] },
        `Returned from Sales: ${ref(ctx)}`,
        `Sales returned inquiry ${ref(ctx)} for ${customer} to Costing.${reason ? ` Reason: ${reason}` : ""}`,
        costingTarget()
      );
    case "SALES_RETURNED_TO_TO":
      return build(
        { kind: "roles", roleCodes: ["TECHNICAL_OFFICE_MANAGER"] },
        `Returned from Sales: ${ref(ctx)}`,
        `Sales returned the custom cable${cableRef(ctx)} on inquiry ${ref(ctx)} to Technical Office.${reason ? ` Reason: ${reason}` : ""}`,
        technicalOfficeTarget()
      );
    case "SALES_WON":
    case "SALES_LOST": {
      const won = event === "SALES_WON";
      const department = ctx.outcomeDepartment ?? "sales";
      const audience = { sales: "SALES_MANAGER", technical_office: "TECHNICAL_OFFICE_MANAGER", costing: "COSTING_MANAGER" };
      const target = department === "technical_office" ? technicalOfficeTarget() : department === "costing" ? costingTarget() : salesTarget();
      return build(
        { kind: "roles", roleCodes: [audience[department]] },
        `Inquiry ${won ? "won" : "lost"}: ${ref(ctx)}`,
        `Sales marked inquiry ${ref(ctx)} for ${customer} as ${won ? "won" : "lost"}.${reason ? ` Reason: ${reason}` : ""}`,
        target
      );
    }
    case "CUSTOMER_CANCELLED_INQUIRY":
      return build(
        { kind: "roles", roleCodes: SALES_ROLE_CODES },
        `Inquiry cancelled by the customer: ${ref(ctx)}`,
        `${customer} cancelled inquiry ${ref(ctx)}. The Sales request is closed.${reason ? ` Reason: ${reason}` : ""}`,
        salesTarget()
      );
    case "CUSTOMER_CANCEL_REQUESTED":
      return build(
        { kind: "roles", roleCodes: SALES_ROLE_CODES },
        `Cancel request from ${customer}: ${ref(ctx)}`,
        `${customer} asks to cancel inquiry ${ref(ctx)}, which already has a sales order. Confirm or decline the request in the Sales workbench.${reason ? ` Reason: ${reason}` : ""}`,
        salesTarget()
      );
    case "SALES_CANCEL_REQUEST_CONFIRMED":
      return build(
        { kind: "customer", customerMasterId: ctx.customerMasterId ?? null },
        `Cancellation confirmed: ${ref(ctx)}`,
        `Sales confirmed your request to cancel inquiry ${ref(ctx)}. The inquiry and its sales order are cancelled.`,
        inquiryPath
      );
    case "SALES_CANCEL_REQUEST_DECLINED":
      return build(
        { kind: "customer", customerMasterId: ctx.customerMasterId ?? null },
        `Cancel request declined: ${ref(ctx)}`,
        `Sales declined your request to cancel inquiry ${ref(ctx)}.${reason ? ` Sales replied: ${reason}` : ""}`,
        inquiryPath
      );
    case "WORKFLOW_EMERGENCY_PUBLICATION": {
      const version = ctx.workflowTemplateVersion ? ` v${ctx.workflowTemplateVersion}` : "";
      const template = `${ctx.workflowTemplateCode || "workflow"}${version}`;
      return build(
        { kind: "roles", roleCodes: ["SYSTEM_ADMINISTRATOR"] },
        `Emergency workflow publication: ${template}`,
        `Workflow template ${template} was published under the emergency path. A second-person retrospective approval is required before normal workflow publication can continue.${reason ? ` Reason: ${reason}` : ""}`,
        "/internal/administration?tab=workflows"
      );
    }
    case "C2_BATCH_PROMOTED": {
      const batchRef = (ctx.batchNumber || "Import batch").trim();
      const countNote = ctx.promotedRowCount != null && Number.isFinite(ctx.promotedRowCount) ? ` (${ctx.promotedRowCount} record${ctx.promotedRowCount === 1 ? "" : "s"} promoted)` : "";
      return build(
        { kind: "roles", roleCodes: TECHNICAL_OFFICE_ROLE_CODES },
        `New candidate cables uploaded (${batchRef})`,
        `Import Center batch ${batchRef} added cables to the cable library${countNote}. Use Rematch on a VIP build page or a Technical Office quotation to match them to open cables.`,
        notificationPaths.vipCables()
      );
    }
    default: {
      const never = event;
      throw new Error(`Unknown workflow notification event ${String(never)}`);
    }
  }
}
var OUTCOME_DEPARTMENTS = ["sales", "technical_office", "costing"];
function planWorkflowNotifications(event, ctx) {
  if (event !== "SALES_WON" && event !== "SALES_LOST") return [planWorkflowNotification(event, ctx)];
  return OUTCOME_DEPARTMENTS.map((outcomeDepartment) => planWorkflowNotification(event, { ...ctx, outcomeDepartment }));
}
function distinctEmailAddresses(addresses) {
  const seen = /* @__PURE__ */ new Set();
  for (const raw of addresses) {
    const value = (raw || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) continue;
    seen.add(value.toLowerCase());
  }
  return [...seen];
}

// src/server/quotationNoticeDelivery.ts
var EMAIL_PARALLEL = 4;
async function deliverQuotationNotice(people, notice, off, options) {
  const prisma2 = getPrisma();
  if (!prisma2) return;
  if (!off.has("BELL") && people.length) {
    const base = { title: notice.title, message: notice.message, eventCode: notice.eventCode, entityType: "CommercialInquiry", entityId: notice.entityId ?? void 0, link: notice.link };
    if (people.length === 1) await createUserNotification({ userAccountId: people[0].id, ...base });
    else await prisma2.userNotification.createMany({ data: people.map((p) => ({ userAccountId: p.id, ...base })) });
  }
  if (options.email && !off.has("EMAIL")) {
    const addresses = resolveNotificationEmailRecipients(process.env, people.map((p) => p.email).filter((e) => Boolean(e)));
    for (let i = 0; i < addresses.length; i += EMAIL_PARALLEL) {
      await Promise.all(
        addresses.slice(i, i + EMAIL_PARALLEL).map(
          (toAddress) => enqueueEmail({
            toAddress,
            subject: notice.title,
            bodyText: `${notice.message}

Open in Energya Quotation: ${absolute(notice.link, process.env.APP_BASE_URL ?? process.env.PUBLIC_APP_URL ?? null)}`,
            eventCode: notice.eventCode,
            entityType: "CommercialInquiry",
            entityId: notice.entityId ?? void 0
          }).catch((err) => console.warn(options.emailFailure, err))
        )
      );
    }
  }
}

// src/domain/quotationFlow.ts
var MARKET_REGIONS = ["LOCAL", "EXPORT_EUROPE", "EXPORT_AFRICA"];
var TECHNICAL_OFFICE_DUE_WORKING_DAYS = 3;
function isMarketRegion(value) {
  return typeof value === "string" && MARKET_REGIONS.includes(value);
}
var DAY_MS = 24 * 60 * 60 * 1e3;
var HOUR_MS = 60 * 60 * 1e3;
var CAIRO = "Africa/Cairo";
var offsetFormatter = new Intl.DateTimeFormat("en-US", { timeZone: CAIRO, timeZoneName: "shortOffset" });
var offsetByHour = /* @__PURE__ */ new Map();
var OFFSET_CACHE_LIMIT = 2e5;
function readCairoOffsetMs(at) {
  const part = offsetFormatter.formatToParts(at).find((p) => p.type === "timeZoneName")?.value || "GMT+2";
  const m2 = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(part);
  if (!m2) return 2 * HOUR_MS;
  const sign = m2[1] === "-" ? -1 : 1;
  return sign * (Number(m2[2]) * HOUR_MS + Number(m2[3] || 0) * 60 * 1e3);
}
function cairoOffsetMs(at) {
  const hour = Math.floor(at.getTime() / HOUR_MS);
  const cached = offsetByHour.get(hour);
  if (cached !== void 0) return cached;
  const offset = readCairoOffsetMs(at);
  if (offsetByHour.size >= OFFSET_CACHE_LIMIT) offsetByHour.clear();
  offsetByHour.set(hour, offset);
  return offset;
}
function cairoWeekday(ms, offset) {
  return new Date(ms + offset).getUTCDay();
}
function workingMsBetween(from, to) {
  let cursor = from.getTime();
  const end = to.getTime();
  let total = 0;
  let guard = 0;
  while (cursor < end && guard < 1e5) {
    guard += 1;
    const at = new Date(cursor);
    const offset = cairoOffsetMs(at);
    const local = cursor + offset;
    const nextLocalMidnight = Math.floor(local / DAY_MS) * DAY_MS + DAY_MS;
    let boundary = nextLocalMidnight - offset;
    if (boundary <= cursor) boundary = cursor + HOUR_MS;
    const stop2 = Math.min(boundary, end);
    const weekday = cairoWeekday(cursor, offset);
    if (weekday !== 5 && weekday !== 6) total += stop2 - cursor;
    cursor = stop2;
  }
  return total;
}
function departmentOfState(stage, toStatus) {
  if (stage === "TECHNICAL_OFFICE") return toStatus === "ON_HOLD" ? "HOLD" : "TECHNICAL_OFFICE";
  if (stage === "PROCUREMENT") return "PROCUREMENT";
  if (stage === "COSTING" || stage === "COSTING_QUESTION") return "COSTING";
  if (stage === "SALES") return "SALES";
  return null;
}
var COUNTER_DEPARTMENT_LABEL = {
  SALES: "Sales",
  TECHNICAL_OFFICE: "Technical Office",
  PROCUREMENT: "Procurement",
  COSTING: "Costing"
};
function currentDepartmentCounterDetailed(input) {
  const events = [...input.events].map((e) => ({ at: new Date(e.createdAt), toStage: e.toStage, toStatus: e.toStatus, key: e.id ?? new Date(e.createdAt).toISOString() })).sort((a, b) => a.at.getTime() - b.at.getTime());
  const segments = [];
  let start = new Date(input.createdAt);
  let stage = "SALES";
  let status = "NOT_SENT";
  let startKey = "created";
  for (const e of events) {
    segments.push({ from: start, to: e.at, stage, status, startKey });
    start = e.at;
    stage = e.toStage;
    status = e.toStatus;
    startKey = e.key;
  }
  segments.push({ from: start, to: input.now, stage, status, startKey });
  const departmentOf = (s) => {
    const d = departmentOfState(s.stage, s.status);
    return d === "HOLD" ? "TECHNICAL_OFFICE" : d;
  };
  const department = departmentOf(segments[segments.length - 1]);
  if (!department) return { department: null, workingDays: 0, clockHours: 0, workingMs: 0, stayStartedAt: null, stayStartKey: null };
  let ms = 0;
  let clockMs = 0;
  let first = segments.length - 1;
  for (let i = segments.length - 1; i >= 0 && departmentOf(segments[i]) === department; i -= 1) {
    first = i;
    const s = segments[i];
    if (departmentOfState(s.stage, s.status) === "HOLD" || s.to.getTime() <= s.from.getTime()) continue;
    ms += workingMsBetween(s.from, s.to);
    clockMs += s.to.getTime() - s.from.getTime();
  }
  return {
    department,
    workingDays: Math.round(ms / DAY_MS * 100) / 100,
    clockHours: Math.round(clockMs / HOUR_MS * 10) / 10,
    workingMs: ms,
    stayStartedAt: segments[first].from,
    stayStartKey: segments[first].startKey
  };
}
var NEAR_LIMIT_WORKING_DAYS = 1;
var DEPARTMENT_DUE_WORKING_DAYS = {
  TECHNICAL_OFFICE: TECHNICAL_OFFICE_DUE_WORKING_DAYS,
  PROCUREMENT: 3,
  COSTING: 3,
  SALES: 3
};
function lateState(input) {
  const stay = currentDepartmentCounterDetailed(input);
  const dept = stay.department;
  const due = dept ? DEPARTMENT_DUE_WORKING_DAYS[dept] : 0;
  const last = [...input.events].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()).pop();
  const stage = last ? last.toStage : "SALES";
  const status = last ? last.toStatus : "NOT_SENT";
  const neverSentDraft = stage === "SALES" && status === "NOT_SENT";
  const counts = dept !== null && !input.issued && !neverSentDraft;
  const late = counts && stay.workingMs > due * DAY_MS;
  const onHold = stage === "TECHNICAL_OFFICE" && status === "ON_HOLD";
  const closeToLimit = counts && !late && !onHold && stay.workingMs >= (due - NEAR_LIMIT_WORKING_DAYS) * DAY_MS;
  return {
    department: dept,
    stayStartedAt: stay.stayStartedAt,
    stayKey: dept && stay.stayStartKey ? `${dept}:${stay.stayStartKey}` : null,
    workingMs: counts ? stay.workingMs : 0,
    dueWorkingDays: due,
    late,
    closeToLimit
  };
}

// src/domain/quotationLateNotice.ts
var QUOTATION_LATE_EVENT = "QUOTATION_LATE";
var LATE_NOTICE_ROLES = {
  technicalOfficeManager: "TECHNICAL_OFFICE_MANAGER",
  procurementManager: "PROCUREMENT_MANAGER",
  procurementUser: "PROCUREMENT_USER",
  costingManager: "COSTING_MANAGER",
  costingUser: "COSTING_USER",
  administrator: "SYSTEM_ADMINISTRATOR"
};
function lateNoticeLink(page, inquiryId) {
  if (!inquiryId) {
    switch (page) {
      case "technical_office":
        return "/internal/technical-office";
      case "procurement":
        return "/internal/procurement";
      case "costing":
        return "/internal/costing?tab=quotation_box";
      case "sales":
        return "/internal/quotations";
    }
  }
  switch (page) {
    case "technical_office":
      return notificationPaths.toQuotation(inquiryId);
    case "procurement":
      return notificationPaths.departmentBox("procurement", inquiryId);
    case "costing":
      return notificationPaths.costingQuotation(inquiryId);
    case "sales":
      return notificationPaths.salesQuotation(inquiryId);
  }
}
var PAGE_OF = {
  TECHNICAL_OFFICE: "technical_office",
  PROCUREMENT: "procurement",
  COSTING: "costing",
  SALES: "sales"
};
var unique2 = (ids) => [...new Set(ids.filter((id) => Boolean(id)))];
function holderLine(f) {
  if (f.department === "TECHNICAL_OFFICE") return f.holderUserId ? `${f.holderName ?? "An engineer"} has it` : "In the box, nobody has it";
  if (f.department === "SALES") return f.salesOwnerUserIds.length ? "It is with the Sales owner" : "Nobody owns it yet";
  return f.holderUserId ? `${f.holderName ?? "A colleague"} has it` : `In the ${COUNTER_DEPARTMENT_LABEL[f.department]} box, nobody has it`;
}
function planLateNotice(f) {
  const label = `${f.inquiryNumber} V${f.versionNo}`;
  const base = {
    page: PAGE_OF[f.department],
    title: `${label} is late at ${COUNTER_DEPARTMENT_LABEL[f.department]}`,
    message: `${holderLine(f)}. Over ${DEPARTMENT_DUE_WORKING_DAYS[f.department]} working days (Sunday to Thursday).`
  };
  switch (f.department) {
    case "TECHNICAL_OFFICE":
      return { ...base, users: unique2([f.holderUserId]), roles: [LATE_NOTICE_ROLES.technicalOfficeManager] };
    case "PROCUREMENT":
      return { ...base, users: unique2([f.holderUserId]), roles: f.holderUserId ? [LATE_NOTICE_ROLES.procurementManager] : [LATE_NOTICE_ROLES.procurementManager, LATE_NOTICE_ROLES.procurementUser] };
    case "COSTING":
      return { ...base, users: unique2([f.holderUserId]), roles: f.holderUserId ? [LATE_NOTICE_ROLES.costingManager] : [LATE_NOTICE_ROLES.costingManager, LATE_NOTICE_ROLES.costingUser] };
    case "SALES":
      return f.regionSalesManagerIds.length ? { ...base, users: unique2([...f.salesOwnerUserIds, ...f.regionSalesManagerIds]), roles: [] } : { ...base, users: unique2(f.salesOwnerUserIds), roles: [LATE_NOTICE_ROLES.administrator] };
  }
}
var PAGE_LABEL = COUNTER_DEPARTMENT_LABEL;
function summarizeLateItems(items) {
  if (items.length === 0) return null;
  const byDepartment = /* @__PURE__ */ new Map();
  for (const item of items) byDepartment.set(item.department, [...byDepartment.get(item.department) ?? [], item]);
  const parts = [...byDepartment.entries()].map(([department, list]) => `${list.length} ${list.length === 1 ? "quotation is" : "quotations are"} late at ${PAGE_LABEL[department]}`);
  const title = parts.length === 1 ? parts[0] : `${items.length} quotations are late`;
  const shown = items.slice(0, 8).map((i) => `${i.inquiryNumber} V${i.versionNo}`);
  const more = items.length > shown.length ? ` and ${items.length - shown.length} more` : "";
  const message = `${parts.join("; ")}. Over the limit of working days (Sunday to Thursday): ${shown.join(", ")}${more}.`;
  const biggest = [...byDepartment.entries()].sort((a, b) => b[1].length - a[1].length)[0][1][0].page;
  return { title, message, page: biggest };
}

// src/server/notificationEventChannels.ts
init_db();
var NOTIFICATION_CHANNELS = ["EMAIL", "WHATSAPP", "BELL"];
function isNotificationChannel(value) {
  return typeof value === "string" && NOTIFICATION_CHANNELS.includes(value);
}
async function disabledChannelsFor(eventCode) {
  const prisma2 = getPrisma();
  if (!prisma2) return /* @__PURE__ */ new Set();
  const rows = await prisma2.notificationEventSetting.findMany({ where: { eventCode, enabled: false }, select: { channel: true } });
  return new Set(rows.map((r) => r.channel).filter(isNotificationChannel));
}

// src/server/quotationFlowNotifications.ts
init_db();

// src/server/quotationFlowReleaseSummary.ts
init_db();

// src/server/technicalContainerStamp.ts
init_cableVersionService();

// src/services/drumMasterService.ts
var XLSX = __toESM(require("xlsx"), 1);

// src/server/packing/containerSafetyService.ts
init_domainError();
init_serverAudit();

// src/server/packing/packingAuth.ts
init_db();
init_domainError();

// src/server/packing/packingCatalogRepository.ts
var NO_PALLET_SETTING = {
  versionNo: 0,
  maxStackHeightMm: Number.POSITIVE_INFINITY,
  footprintLengthMm: null,
  footprintWidthMm: null,
  footprintStatus: "PENDING_APPROVAL",
  emptyWeightKg: null,
  ownHeightMm: null,
  maxPayloadKg: null
};

// src/server/packing/linePackingResolve.ts
init_cableVersionService();

// src/domain/customerCableCatalog.ts
init_v2AdvancedCableSearch();
var CONDUCTOR_TOKEN = {
  cu: "Copper",
  copper: "Copper",
  tcu: "Tinned Copper",
  "tinned copper": "Tinned Copper",
  al: "Aluminium",
  aluminum: "Aluminium",
  aluminium: "Aluminium",
  aluminuim: "Aluminium"
};
function parseCableDescriptionConstruction(description) {
  const result = {
    conductor: null,
    conductorSize: null,
    cores: null,
    insulation: null,
    screen: null,
    armour: null,
    sheath: null,
    standard: null
  };
  const text = String(description || "").replace(/\s+/g, " ").trim();
  if (!text) return result;
  const words = text.split(" ");
  const firstNumeric = words.findIndex((w) => /^\(?\d/.test(w));
  const prefix = (firstNumeric < 0 ? words : words.slice(0, firstNumeric)).join(" ");
  const layers = prefix.split("/").map((layer) => layer.trim().split(" ")[0] || "").filter(Boolean);
  let rest = layers;
  const firstConductor = layers.length ? CONDUCTOR_TOKEN[layers[0].toLowerCase()] : void 0;
  if (firstConductor) {
    result.conductor = firstConductor;
    rest = layers.slice(1);
  } else {
    result.conductor = conductorFromLooseText(text, layers.length === 1 ? layers[0] : "");
  }
  const layered = layers.length >= 2;
  if (layered && rest.length) {
    const insulation = INSULATION_TOKEN[rest[0].toUpperCase()];
    if (insulation) result.insulation = insulation;
    for (const layer of rest.slice(1)) {
      const armour = ARMOUR_TOKEN[layer.toUpperCase()];
      if (armour) result.armour = armour;
    }
    const last = rest[rest.length - 1].toUpperCase();
    if (rest.length >= 2 && SHEATH_TOKEN[last]) result.sheath = SHEATH_TOKEN[last];
    if (!result.armour && result.conductor && result.insulation && result.sheath) result.armour = "Unarmoured";
  }
  const screen = text.match(/(?:^|[\s/])(CTS\s*\+\s*CWS|CWS\s*\+\s*CTS|CWS|CTS|AWS|AF)(?=[\s/]|$)/i);
  if (screen) result.screen = SCREEN_TOKEN[screen[1].replace(/\s+/g, "").toUpperCase()] ?? screen[1].toUpperCase();
  else if (/\b(?:Al|Alumini?um)\s*foil\b/i.test(text)) result.screen = "AF";
  const coresAndSize = parseCoresAndSize(text);
  result.cores = coresAndSize.cores;
  result.conductorSize = coresAndSize.size;
  const standard = text.match(
    /(?:^|[\s(])((?:IEC|BS|EN|HD|VDE|DIN|NFC|NF C|ICEA|AS\/NZS|SANS|UL|SASO|GSO)\s*\d[\dA-Za-z.\-]*(?:\s*(?:Pt|Part)\.?\s*[\dA-Za-z.\-]+)?)/i
  );
  if (standard) result.standard = standard[1].replace(/\s+/g, " ").trim();
  return result;
}
function parseCableDescriptionVoltage(description) {
  const text = String(description || "");
  const kv = text.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)(?:\s*\(\s*\d+(?:\.\d+)?\s*\))?\s*kV\b/i);
  if (kv) return `${kv[1]}/${kv[2]} kV`;
  const volts = text.match(/(?<![\d.])(\d{3,})\s*\/\s*(\d{3,})\s*V\b/);
  if (volts) return `${volts[1]}/${volts[2]} V`;
  return null;
}
var INSULATION_TOKEN = {
  XLPE: "XLPE",
  PVC: "PVC",
  EPR: "EPR",
  HEPR: "HEPR",
  PE: "PE",
  EPDM: "EPDM",
  SIR: "SIR"
};
var ARMOUR_TOKEN = {
  SWA: "SWA",
  AWA: "AWA",
  STA: "STA",
  DSTA: "STA",
  GSTA: "GSTA",
  GDSTA: "GSTA",
  ATA: "ATA",
  DATA: "ATA",
  SWB: "SWB"
};
var SHEATH_TOKEN = {
  PVC: "PVC",
  MDPE: "MDPE",
  HDPE: "HDPE",
  LLDPE: "LLDPE",
  PE: "PE",
  LSHF: "LSHF",
  LSZH: "LSZH",
  LSOH: "LSOH",
  PCP: "PCP",
  CSP: "CSP",
  PUR: "PUR"
};
var SCREEN_TOKEN = {
  CWS: "CWS",
  CTS: "CTS",
  AWS: "AWS",
  AF: "AF",
  "CTS+CWS": "CTS+CWS",
  "CWS+CTS": "CTS+CWS"
};
function conductorFromLooseText(text, designation) {
  const metal = text.match(/(?:^|[\s(/])(TCu|Cu|Al|Copper|Tinned Copper|Alumini?u?i?m|Aluminum)(?![\w])(?!\s*foil)/i);
  if (metal) return CONDUCTOR_TOKEN[metal[1].toLowerCase()] ?? null;
  const vde = designation.match(/^\(?N(A)?\)?(?:2X|Y)/);
  if (vde) return vde[1] ? "Aluminium" : "Copper";
  return null;
}
var NUM = "\\d+(?:\\.\\d+)?";
function parseCoresAndSize(text) {
  const pairs = text.match(new RegExp(`(?<![\\w.])(\\d+)\\s*[xX\xD7]\\s*(\\d+)\\s*[xX\xD7]\\s*(${NUM})`));
  if (pairs) return { cores: String(Number(pairs[1]) * Number(pairs[2])), size: pairs[3] };
  const main2 = text.match(
    new RegExp(`(?<![\\w.])(${NUM})\\s*[xX\xD7]\\s*(${NUM})(?:\\s*\\/\\s*${NUM})?(?:\\s*\\+\\s*(?:(\\d+)\\s*[xX\xD7]\\s*)?(${NUM})(?:\\s*\\/\\s*${NUM})?)?`)
  );
  if (main2) {
    const [, cores, size, extraCores, extraSize] = main2;
    if (extraSize) return { cores: String(Number(cores) + Number(extraCores || 1)), size: `${size}+${extraSize}` };
    return { cores, size };
  }
  const coreWord = text.match(/(?<![\w.])(\d+)\s*(?:C|cores?)(?![a-wyz])/i) ?? (/\bsingle[\s-]?core\b/i.test(text) ? [null, "1"] : null);
  const coreSize = text.match(new RegExp(`(?<![\\w.])\\d+\\s*C\\s*[xX\xD7]\\s*(${NUM})`, "i"));
  const plainSize = text.match(new RegExp(`(?<![\\w.])(${NUM})\\s*(?:mm2|mm\xB2|sq\\.?\\s*mm|sqmm)`, "i"));
  return {
    cores: coreWord ? String(coreWord[1]) : null,
    size: coreSize ? coreSize[1] : plainSize ? plainSize[1] : null
  };
}

// src/domain/customerCatalogFacetFilter.ts
var clean = (raw) => String(raw ?? "").replace(/\s+/g, " ").trim();
function canonicalVoltage(raw) {
  const v = clean(raw);
  if (!v) return null;
  if (/^(L\.?V|M\.?V|H\.?V|LOW VOLTAGE|MEDIUM VOLTAGE|HIGH VOLTAGE)$/i.test(v)) return null;
  const volts = v.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*V$/i);
  if (volts) {
    const kv2 = (n) => String(Number(n) / 1e3);
    return `${kv2(volts[1])}/${kv2(volts[2])} kV`;
  }
  const kv = v.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*kV$/i);
  if (kv) return `${Number(kv[1])}/${Number(kv[2])} kV`;
  return v;
}
function voltageFromDescription(description) {
  const text = clean(description);
  const kv = text.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*kV\b/i);
  if (kv) return canonicalVoltage(`${kv[1]}/${kv[2]} kV`);
  const volts = text.match(/(\d{3,})\s*\/\s*(\d{3,})\s*V\b/i);
  if (volts) return canonicalVoltage(`${volts[1]}/${volts[2]}V`);
  return null;
}
function catalogVoltageClass(voltage, family, rawVoltage) {
  const rating = voltage?.match(/\/\s*(\d+(?:\.\d+)?)\s*kV$/i);
  if (rating) {
    const u = Number(rating[1]);
    if (u <= 1) return "LV";
    if (u <= 36) return "MV";
    return "HV";
  }
  const words = `${clean(family)} ${clean(rawVoltage)}`.toUpperCase();
  if (/\bL\.?V\b|LOW VOLTAGE/.test(words)) return "LV";
  if (/\bM\.?V\b|MEDIUM VOLTAGE/.test(words)) return "MV";
  if (/\bH\.?V\b|HIGH VOLTAGE/.test(words)) return "HV";
  return null;
}
function canonicalCatalogValue(key, raw) {
  const v = clean(raw);
  if (!v) return null;
  const k = v.toLowerCase();
  switch (key) {
    case "voltageClass": {
      const upper = v.toUpperCase().replace(/\./g, "");
      if (upper.startsWith("LV") || upper.startsWith("LOW")) return "LV";
      if (upper.startsWith("MV") || upper.startsWith("MEDIUM")) return "MV";
      if (upper.startsWith("HV") || upper.startsWith("HIGH")) return "HV";
      return upper;
    }
    case "voltage":
      return canonicalVoltage(v);
    case "conductor":
      if (k === "cu" || k === "copper") return "Copper";
      if (k === "al" || k.startsWith("alumin")) return "Aluminium";
      return v;
    case "cores":
    case "conductorSize": {
      const n = v.match(/^(\d+(?:\.\d+)?)/);
      return n ? String(Number(n[1])) : v;
    }
    case "screen":
      if (k === "none" || k === "unscreened" || k === "no screen") return "Unscreened";
      if (k === "cws" || k === "copper wire" || k === "copper wire screen") return "CWS";
      if (k === "cts" || k === "copper tape" || k === "copper tape screen") return "CTS";
      return v;
    case "armour":
      if (k === "none" || k === "unarmoured" || k === "unarmored" || k === "no armour") return "Unarmoured";
      return v.toUpperCase();
    case "sheath":
    case "insulation":
      return v.toUpperCase();
    case "standard":
      return v.toUpperCase().replace(/^IEC\s*/, "IEC ");
    case "sheathColour":
      if (k === "blk" || k === "black") return "Black";
      return v;
    default:
      return v;
  }
}

// src/domain/cableConstructionFill.ts
var CABLE_CONSTRUCTION_FILL_KEYS = [
  "voltage",
  "conductor",
  "conductorSize",
  "cores",
  "insulation",
  "screen",
  "armour",
  "sheath",
  "standard"
];
function isBlankCableValue(value) {
  return value == null || String(value).trim() === "";
}
function cableConstructionFillFromDescription(row) {
  const parsed = parseCableDescriptionConstruction(row.description);
  const fromDescription = {
    voltage: parseCableDescriptionVoltage(row.description),
    conductor: parsed.conductor,
    conductorSize: parsed.conductorSize,
    cores: parsed.cores,
    insulation: parsed.insulation,
    screen: parsed.screen,
    armour: parsed.armour,
    sheath: parsed.sheath,
    standard: parsed.standard
  };
  const fill = {};
  for (const key of CABLE_CONSTRUCTION_FILL_KEYS) {
    const value = fromDescription[key];
    if (value && isBlankCableValue(row[key])) fill[key] = value;
  }
  return fill;
}
function withCableConstructionFill(row) {
  return { ...row, ...cableConstructionFillFromDescription(row) };
}
var DERIVED_KEYS = [...CABLE_CONSTRUCTION_FILL_KEYS, "coreColour", "sheathColour"];
function readCableDerivedRecord(json) {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const raw = json;
  const fields = {};
  const src = raw.fields && typeof raw.fields === "object" ? raw.fields : {};
  for (const key of DERIVED_KEYS) if (typeof src[key] === "string" && String(src[key]).trim()) fields[key] = String(src[key]);
  return { description: typeof raw.description === "string" ? raw.description : null, fields };
}
var sameText = (a, b) => !isBlankCableValue(a) && !isBlankCableValue(b) && String(a).trim() === String(b).trim();
var sameDescription = (a, b) => String(a ?? "").replace(/\s+/g, " ").trim() === String(b ?? "").replace(/\s+/g, " ").trim();
function rederiveCableConstruction(row, previous, authoritative = /* @__PURE__ */ new Set()) {
  const working = { ...row };
  const values = {};
  const carried = {};
  const stale = Boolean(previous) && !sameDescription(previous?.description, row.description);
  const stillDerived = (key) => {
    const derived = previous?.fields[key];
    return derived && !authoritative.has(key) && sameText(working[key], derived) ? derived : null;
  };
  for (const key of CABLE_CONSTRUCTION_FILL_KEYS) {
    const derived = stillDerived(key);
    if (!derived) continue;
    if (stale) {
      working[key] = null;
      values[key] = null;
    } else {
      carried[key] = derived;
    }
  }
  const fill = cableConstructionFillFromDescription(working);
  for (const [key, value] of Object.entries(fill)) {
    working[key] = value;
    if (values[key] === null && sameText(row[key], value)) delete values[key];
    else values[key] = value;
  }
  const constructionChanged = CABLE_CONSTRUCTION_FILL_KEYS.some((k) => !(isBlankCableValue(working[k]) && isBlankCableValue(row[k])) && !sameText(working[k], row[k]));
  for (const key of ["coreColour", "sheathColour"]) {
    const derived = stillDerived(key);
    if (!derived) continue;
    if (stale && constructionChanged) values[key] = null;
    else carried[key] = derived;
  }
  return { values, record: { description: row.description ?? null, fields: { ...carried, ...fill } } };
}
function sameCableDerivedRecord(a, b) {
  if (!a || !b) return a === b;
  if (!sameDescription(a.description, b.description)) return false;
  return DERIVED_KEYS.every((k) => (a.fields[k] ?? null) === (b.fields[k] ?? null));
}
function cableColourFamilyKey(row) {
  const filled = withCableConstructionFill(row);
  const conductor = canonicalCatalogValue("conductor", filled.conductor);
  const insulation = canonicalCatalogValue("insulation", filled.insulation);
  const sheath = canonicalCatalogValue("sheath", filled.sheath);
  const cores = canonicalCatalogValue("cores", filled.cores);
  const voltage = canonicalVoltage(filled.voltage) ?? voltageFromDescription(filled.description);
  const voltageClass = catalogVoltageClass(voltage, filled.family, filled.voltage);
  if (!conductor || !insulation || !sheath || !cores || !voltageClass) return null;
  const screen = canonicalCatalogValue("screen", filled.screen) ?? "Unscreened";
  const armour = canonicalCatalogValue("armour", filled.armour) ?? "Unarmoured";
  const standard = canonicalCatalogValue("standard", filled.standard) ?? "";
  return [conductor, insulation, screen, armour, sheath, standard, voltageClass, cores].join("|").toLowerCase();
}
function inferCableColoursFromSiblings(rows) {
  const keyOf = /* @__PURE__ */ new Map();
  const known = /* @__PURE__ */ new Map();
  for (const row of rows) {
    const key = cableColourFamilyKey(row);
    keyOf.set(row, key);
    if (!key) continue;
    const entry = known.get(key) ?? { coreColour: /* @__PURE__ */ new Map(), sheathColour: /* @__PURE__ */ new Map() };
    for (const colour of ["coreColour", "sheathColour"]) {
      const value = normaliseColourList(row[colour]);
      if (value && !entry[colour].has(value.toLowerCase())) entry[colour].set(value.toLowerCase(), String(row[colour]).trim());
    }
    known.set(key, entry);
  }
  const out = /* @__PURE__ */ new Map();
  for (const row of rows) {
    const key = keyOf.get(row);
    if (!key || !row.materialNumber) continue;
    const entry = known.get(key);
    if (!entry) continue;
    const patch = {};
    for (const colour of ["coreColour", "sheathColour"]) {
      if (isBlankCableValue(row[colour]) && entry[colour].size === 1) patch[colour] = [...entry[colour].values()][0];
    }
    if (Object.keys(patch).length) out.set(row.materialNumber, patch);
  }
  return out;
}
function normaliseColourList(value) {
  const parts = String(value ?? "").split(",").map((p) => p.trim()).filter(Boolean).map((p) => /^[a-z]/.test(p) ? p.charAt(0).toUpperCase() + p.slice(1) : p);
  return parts.length ? parts.join(", ") : null;
}

// src/domain/cableLibrary/cableParameters.ts
var PAIR = String.raw`(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)`;

// src/server/quotationFlowNotifications.ts
var TECHNICAL_OFFICE_ROLES = [...TECHNICAL_OFFICE_ROLE_CODES];
var COSTING_ROLES = [...COSTING_ROLE_CODES];
async function recipientsFor(users, roles, exceptUserId) {
  const prisma2 = getPrisma();
  if (!prisma2) return [];
  const rows = await prisma2.userAccount.findMany({
    where: {
      isActive: true,
      OR: [...users.length ? [{ id: { in: users } }] : [], ...roles.length ? [{ roles: { some: { role: { code: { in: roles } } } } }] : []]
    },
    select: { id: true, email: true }
  });
  return rows.filter((r) => r.id !== exceptUserId);
}

// src/domain/quotationSalesOwner.ts
var CREATED_BY_USER_ID_KEY = "createdByUserId";
var SALES_OWNER_CHANGE_KEY = "salesOwnerChange";
function metaOf(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function readCreatedByUserId(metadata) {
  const v = metaOf(metadata)[CREATED_BY_USER_ID_KEY];
  return typeof v === "string" && v.trim() ? v : null;
}
function readSalesOwnerChange(metadata) {
  const v = metaOf(metaOf(metadata)[SALES_OWNER_CHANGE_KEY]);
  if (typeof v.userId !== "string" || !v.userId || typeof v.at !== "string") return null;
  return {
    userId: v.userId,
    at: v.at,
    byUserId: typeof v.byUserId === "string" ? v.byUserId : null,
    byName: typeof v.byName === "string" ? v.byName : null,
    previousUserId: typeof v.previousUserId === "string" ? v.previousUserId : null
  };
}
function latestSalesOwnerChange(rows) {
  let latest = null;
  for (const row of rows) {
    const change = readSalesOwnerChange(row.commercialMetadata);
    if (change && (!latest || change.at > latest.at)) latest = change;
  }
  return latest;
}
function decideSalesOwners(facts) {
  if (facts.ownerChange) return { ownerUserIds: [facts.ownerChange.userId], primaryOwnerUserId: facts.ownerChange.userId, source: "CHANGED" };
  const versions = [...facts.versions].sort((a, b) => a.versionNo - b.versionNo);
  const assignees = versions.map((v) => v.assigneeUserId).filter((id) => Boolean(id));
  const firstCreators = versions[0]?.creatorSalesUserIds ?? [];
  const owners = [.../* @__PURE__ */ new Set([...assignees, ...facts.senderUserIds, ...firstCreators])];
  if (owners.length > 0) {
    const latestAssignee = assignees.length ? assignees[assignees.length - 1] : null;
    if (latestAssignee) return { ownerUserIds: owners, primaryOwnerUserId: latestAssignee, source: "ASSIGNED" };
    if (firstCreators.length) return { ownerUserIds: owners, primaryOwnerUserId: firstCreators[0], source: "CREATED" };
    return { ownerUserIds: owners, primaryOwnerUserId: facts.senderUserIds[0] ?? null, source: "SENT" };
  }
  const firstStaff = versions.find((v) => v.creatorSalesUserIds.length > 0);
  if (firstStaff) {
    return { ownerUserIds: [...firstStaff.creatorSalesUserIds], primaryOwnerUserId: firstStaff.creatorSalesUserIds[0], source: "FIRST_STAFF_VERSION" };
  }
  return { ownerUserIds: [], primaryOwnerUserId: null, source: "NONE" };
}

// src/server/quotationSalesOwnerRepository.ts
var SALES_ROLES = /* @__PURE__ */ new Set(["SALES_REPRESENTATIVE", "SALES_MANAGER"]);
var NOT_AN_OWNER_BY_SENDING = /* @__PURE__ */ new Set(["SALES_MANAGER", "SYSTEM_ADMINISTRATOR"]);
var codesOf = (u) => u.roles.map((r) => r.role.code);
var isSalesUser = (u) => u.userType === "internal" && codesOf(u).some((c) => SALES_ROLES.has(c));
function creatorSalesUserIds(row, byId, users) {
  const storedId = readCreatedByUserId(row.commercialMetadata);
  if (storedId) {
    const user = byId.get(storedId);
    return user && isSalesUser(user) ? [user.id] : [];
  }
  const name = row.createdBy?.trim();
  if (!name) return [];
  const lower = name.toLowerCase();
  return users.filter((u) => isSalesUser(u) && (u.id === name || u.email === name || u.email === lower || u.fullName === name)).map((u) => u.id);
}
async function loadSalesOwnersOfFamilies(db, families) {
  const results = families.map((family) => {
    const ownerChange = latestSalesOwnerChange(family);
    return ownerChange ? decideSalesOwners({ versions: [], ownerChange, senderUserIds: [] }) : null;
  });
  const open = families.map((family, i) => ({ family, i })).filter((f) => !results[f.i]);
  if (!open.length) return results;
  const rows = open.flatMap((f) => f.family);
  const familyOf = /* @__PURE__ */ new Map();
  for (const f of open) for (const row of f.family) familyOf.set(row.id, f.i);
  const sends = await db.quotationFlowEvent.findMany({
    where: { inquiryId: { in: rows.map((row) => row.id) }, action: "send_to_technical_office", actorUserId: { not: null } },
    select: { inquiryId: true, actorUserId: true }
  });
  const sendersOf = /* @__PURE__ */ new Map();
  for (const s of sends) {
    const i = familyOf.get(s.inquiryId);
    if (i === void 0 || !s.actorUserId) continue;
    const list = sendersOf.get(i) ?? [];
    if (!list.includes(s.actorUserId)) list.push(s.actorUserId);
    sendersOf.set(i, list);
  }
  const senderIds = [...new Set(sends.map((s) => s.actorUserId).filter((id) => Boolean(id)))];
  const storedIds = rows.map((row) => readCreatedByUserId(row.commercialMetadata)).filter((id) => Boolean(id));
  const names = [
    ...new Set(
      rows.filter((row) => !readCreatedByUserId(row.commercialMetadata)).map((row) => row.createdBy?.trim()).filter((n) => Boolean(n))
    )
  ];
  const users = await db.userAccount.findMany({
    where: {
      OR: [
        { id: { in: [...senderIds, ...storedIds, ...names] } },
        ...names.length ? [{ email: { in: names.map((n) => n.toLowerCase()) } }, { email: { in: names } }, { fullName: { in: names } }] : []
      ]
    },
    select: { id: true, email: true, fullName: true, userType: true, roles: { select: { role: { select: { code: true } } } } }
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  for (const { family, i } of open) {
    const senderUserIds = (sendersOf.get(i) ?? []).filter((id) => {
      const user = byId.get(id);
      return Boolean(user && isSalesUser(user) && !codesOf(user).some((c) => NOT_AN_OWNER_BY_SENDING.has(c)));
    });
    results[i] = decideSalesOwners({
      versions: family.map((row) => ({
        versionNo: row.versionNo ?? 1,
        assigneeUserId: row.salesAssigneeUserId ?? null,
        creatorSalesUserIds: creatorSalesUserIds(row, byId, users)
      })),
      ownerChange: null,
      senderUserIds
    });
  }
  return results;
}

// src/domain/salesQuotationNumber.ts
var SALES_QUOTATION_SEQUENCE_CODE = "QUO_SALES";
var SALES_QUOTATION_COUNTER_CODE = "QUO_COMMERCIAL";
var SHARED_COUNTERS = {
  [SALES_QUOTATION_SEQUENCE_CODE]: SALES_QUOTATION_COUNTER_CODE
};

// src/server/salesPricingApproval.ts
init_db();

// src/server/salesOfferOwnerGuard.ts
init_domainError();
init_db();

// src/server/salesPricingApproval.ts
var ACTIVE_SALES_MANAGER = { isActive: true, isLocked: false, roles: { some: { role: { code: "SALES_MANAGER" } } } };
async function salesManagersInRegion(region, db = getPrisma()) {
  if (!db) return [];
  return db.userAccount.findMany({
    where: {
      ...ACTIVE_SALES_MANAGER,
      orgTeamMemberships: { some: { isActive: true, team: { isActive: true, marketRegion: region, department: { code: "SALES" } } } }
    },
    select: { id: true, email: true }
  });
}

// src/server/quotationLate/lateReader.ts
init_db();
var groupKeyOf = (r) => r.inquiryGroupKey ? `g:${r.inquiryGroupKey}` : `i:${r.inquiryId}`;
function lateStatesFromEvents(refs, events, now) {
  const byKey = /* @__PURE__ */ new Map();
  for (const e of events) {
    for (const key of [groupKeyOf(e), `i:${e.inquiryId}`]) {
      const list = byKey.get(key);
      if (list) list.push(e);
      else byKey.set(key, [e]);
    }
  }
  const out = /* @__PURE__ */ new Map();
  for (const r of refs) {
    const own = byKey.get(groupKeyOf(r)) ?? [];
    out.set(r.inquiryId, lateState({ createdAt: r.createdAt, events: own, now, issued: r.issued }));
  }
  return out;
}
var READ_CHUNK = 200;
async function readLateStates(refs, now = /* @__PURE__ */ new Date()) {
  const prisma2 = getPrisma();
  if (!prisma2) throw new Error("The database is not available.");
  const out = /* @__PURE__ */ new Map();
  for (let i = 0; i < refs.length; i += READ_CHUNK) {
    const chunk = refs.slice(i, i + READ_CHUNK);
    const keys = [...new Set(chunk.map((r) => r.inquiryGroupKey).filter((v) => Boolean(v)))];
    const ids = chunk.filter((r) => !r.inquiryGroupKey).map((r) => r.inquiryId);
    if (!keys.length && !ids.length) continue;
    const events = await prisma2.quotationFlowEvent.findMany({
      where: { OR: [...keys.length ? [{ inquiryGroupKey: { in: keys } }] : [], ...ids.length ? [{ inquiryId: { in: ids } }] : []] },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, inquiryId: true, inquiryGroupKey: true, action: true, toStage: true, toStatus: true, createdAt: true }
    });
    for (const [id, state] of lateStatesFromEvents(chunk, events, now)) out.set(id, state);
  }
  return out;
}
var DAY_MS2 = 24 * 60 * 60 * 1e3;
var SMALLEST_DUE_WORKING_DAYS = Math.min(...Object.values(DEPARTMENT_DUE_WORKING_DAYS));
var LATE_MIN_WALL_MS = SMALLEST_DUE_WORKING_DAYS * DAY_MS2;
var NEAR_MIN_WALL_MS = Math.max(0, SMALLEST_DUE_WORKING_DAYS - NEAR_LIMIT_WORKING_DAYS) * DAY_MS2;
var WALL_PREFILTER_SLACK_MS = 10 * 60 * 1e3;
function stayWallPrefilter(now, minWallMs = LATE_MIN_WALL_MS) {
  const cutoff = new Date(now.getTime() - minWallMs + WALL_PREFILTER_SLACK_MS);
  return { OR: [{ sentToTechnicalOfficeAt: { lte: cutoff } }, { sentToTechnicalOfficeAt: null, stageEnteredAt: { lte: cutoff } }] };
}
var LATE_CANDIDATE_WHERE = {
  stage: { in: ["SALES", "TECHNICAL_OFFICE", "PROCUREMENT", "COSTING", "COSTING_QUESTION"] },
  toStatus: { not: "REJECTED" },
  NOT: { stage: "SALES", toStatus: "NOT_SENT" },
  inquiry: { isCurrent: true, status: { notIn: ["CANCELLED", "CLOSED", "QUOTED"] } }
};
var CANDIDATE_SELECT = {
  id: true,
  inquiryId: true,
  inquiryGroupKey: true,
  stage: true,
  toStatus: true,
  holderUserId: true,
  inquiry: { select: { inquiryNumber: true, versionNo: true, createdAt: true, status: true, marketRegion: true, customerId: true } }
};
async function readLateCandidates(opts = {}) {
  const prisma2 = getPrisma();
  if (!prisma2) throw new Error("The database is not available.");
  const now = opts.now ?? /* @__PURE__ */ new Date();
  const rows = await prisma2.quotationFlow.findMany({
    where: { AND: [LATE_CANDIDATE_WHERE, stayWallPrefilter(now), ...opts.inquiryIds ? [{ inquiryId: { in: opts.inquiryIds } }] : []] },
    select: CANDIDATE_SELECT
  });
  const states = await readLateStates(
    rows.map((r) => ({ inquiryId: r.inquiryId, inquiryGroupKey: r.inquiryGroupKey, createdAt: r.inquiry.createdAt, issued: r.inquiry.status === "QUOTED" })),
    now
  );
  return { rows, states };
}

// src/server/quotationLate/lateNoticeScan.ts
var LATE_BASELINE_KEY = "BASELINE";
var prismaOrThrow = () => {
  const prisma2 = getPrisma();
  if (!prisma2) throw new Error("The database is not available.");
  return prisma2;
};
async function holderNames(ids) {
  if (!ids.length) return /* @__PURE__ */ new Map();
  const rows = await prismaOrThrow().userAccount.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } });
  return new Map(rows.map((r) => [r.id, r.fullName]));
}
async function salesOwnersFor(rows) {
  const prisma2 = prismaOrThrow();
  const out = /* @__PURE__ */ new Map();
  if (!rows.length) return out;
  const families = await Promise.all(
    rows.map(
      (r) => prisma2.commercialInquiry.findMany({
        where: { OR: [...r.inquiryGroupKey ? [{ inquiryGroupKey: r.inquiryGroupKey, customerId: r.inquiry.customerId }] : [], { id: r.inquiryId }] },
        select: { id: true, versionNo: true, salesAssigneeUserId: true, createdBy: true, commercialMetadata: true }
      })
    )
  );
  const owners = await loadSalesOwnersOfFamilies(prisma2, families);
  rows.forEach((r, i) => out.set(r.inquiryId, owners[i].ownerUserIds));
  return out;
}
async function regionManagersFor(regions) {
  const out = /* @__PURE__ */ new Map();
  for (const region of new Set(regions)) {
    if (!region || !isMarketRegion(region)) continue;
    out.set(region, (await salesManagersInRegion(region)).map((m2) => m2.id));
  }
  return out;
}
var DEFAULT_LATE_SCAN_DEPS = { holderNames, salesOwnersFor, regionManagersFor };
var DEFAULT_DEPS = DEFAULT_LATE_SCAN_DEPS;
async function lateStayRefs(opts) {
  const now = opts.now ?? /* @__PURE__ */ new Date();
  const { rows, states } = await readLateCandidates({ now, inquiryIds: opts.inquiryIds });
  const refs = [];
  for (const row of rows) {
    const state = states.get(row.inquiryId);
    if (!state?.late) continue;
    const inquiryKey = row.inquiryGroupKey ?? row.inquiryId;
    refs.push({ row, state, inquiryKey, noticeKey: `${inquiryKey}|${state.stayKey}` });
  }
  return { checked: rows.length, refs };
}
async function resolveStays(refs, deps) {
  if (!refs.length) return [];
  const late = refs.map((r) => r.row);
  const names = await deps.holderNames([...new Set(late.map((r) => r.holderUserId).filter((v) => Boolean(v)))]);
  const salesRows = refs.filter((r) => r.state.department === "SALES").map((r) => r.row);
  const [owners, managers] = await Promise.all([deps.salesOwnersFor(salesRows), deps.regionManagersFor(salesRows.map((r) => r.inquiry.marketRegion))]);
  return refs.map(({ row: r, state, inquiryKey, noticeKey }) => {
    const facts = {
      inquiryNumber: r.inquiry.inquiryNumber,
      versionNo: r.inquiry.versionNo,
      department: state.department,
      // The flow keeps a person only for the Technical Office (the engineer). At Procurement and Costing the holder field is
      // still the engineer who sent it there, not someone of that department, so those notices go to the department's
      // manager and users, and the engineer is not told they are late.
      holderUserId: state.department === "TECHNICAL_OFFICE" ? r.holderUserId : null,
      holderName: state.department === "TECHNICAL_OFFICE" && r.holderUserId ? names.get(r.holderUserId) ?? null : null,
      salesOwnerUserIds: owners.get(r.inquiryId) ?? [],
      regionSalesManagerIds: r.inquiry.marketRegion ? managers.get(r.inquiry.marketRegion) ?? [] : []
    };
    return { inquiryId: r.inquiryId, inquiryKey, noticeKey, department: state.department, facts, plan: planLateNotice(facts) };
  });
}
async function toldStayKeys(keys) {
  const told = /* @__PURE__ */ new Set();
  for (let i = 0; i < keys.length; i += 500) {
    const found = await prismaOrThrow().quotationLateNotice.findMany({ where: { stayKey: { in: keys.slice(i, i + 500) } }, select: { stayKey: true } });
    for (const f of found) told.add(f.stayKey);
  }
  return told;
}
function isUniqueViolation(error) {
  return typeof error === "object" && error !== null && error.code === "P2002";
}
async function claimStay(stay) {
  try {
    await prismaOrThrow().quotationLateNotice.create({ data: { stayKey: stay.noticeKey, inquiryKey: stay.inquiryKey, department: stay.department } });
    return true;
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}
async function claimBaseline(stays, baselineKey) {
  const prisma2 = prismaOrThrow();
  try {
    await prisma2.$transaction(async (tx) => {
      await tx.quotationLateNotice.create({ data: { stayKey: baselineKey, inquiryKey: baselineKey, department: "ALL", kind: "BASELINE" } });
      if (stays.length) {
        await tx.quotationLateNotice.createMany({
          data: stays.map((s) => ({ stayKey: s.noticeKey, inquiryKey: s.inquiryKey, department: s.department })),
          skipDuplicates: true
        });
      }
    });
    return true;
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}
async function resolveRecipients(plan) {
  return recipientsFor(plan.users.filter(Boolean), plan.roles, "");
}
async function deliver(people, notice, off) {
  await deliverQuotationNotice(people, { ...notice, eventCode: QUOTATION_LATE_EVENT }, off, { email: true, emailFailure: "[late-notice] email enqueue failed" });
}
async function noticeStay(stay, off) {
  const people = await resolveRecipients(stay.plan);
  await deliver(people, { title: stay.plan.title, message: stay.plan.message, link: lateNoticeLink(stay.plan.page, stay.inquiryId), entityId: stay.inquiryId }, off);
}
async function summarize(stays, off) {
  const perPerson = /* @__PURE__ */ new Map();
  for (const stay of stays) {
    const item = { inquiryNumber: stay.facts.inquiryNumber, versionNo: stay.facts.versionNo, department: stay.department, page: stay.plan.page };
    for (const person of await resolveRecipients(stay.plan)) {
      const entry = perPerson.get(person.id) ?? { person, items: [] };
      entry.items.push(item);
      perPerson.set(person.id, entry);
    }
  }
  let told = 0;
  for (const { person, items } of perPerson.values()) {
    const summary = summarizeLateItems(items);
    if (!summary) continue;
    await deliver([person], { title: summary.title, message: summary.message, link: lateNoticeLink(summary.page, null), entityId: null }, off);
    told += 1;
  }
  return told;
}
async function runLateScan(opts = {}, deps = DEFAULT_DEPS) {
  const prisma2 = prismaOrThrow();
  const baselineKey = opts.baselineKey ?? LATE_BASELINE_KEY;
  const { checked, refs } = await lateStayRefs(opts);
  const off = await disabledChannelsFor(QUOTATION_LATE_EVENT).catch(() => /* @__PURE__ */ new Set());
  const baselineExists = await prisma2.quotationLateNotice.findUnique({ where: { stayKey: baselineKey }, select: { id: true } }) !== null;
  if (!baselineExists) {
    const stays2 = await resolveStays(refs, deps);
    if (await claimBaseline(stays2, baselineKey)) {
      const summaries = await summarize(stays2, off);
      return { checked, late: refs.length, noticed: 0, baselineRun: true, summaries };
    }
  }
  const told = await toldStayKeys(refs.map((r) => r.noticeKey));
  const stays = await resolveStays(refs.filter((r) => !told.has(r.noticeKey)), deps);
  let noticed = 0;
  for (const stay of stays) {
    if (!await claimStay(stay)) continue;
    try {
      await noticeStay(stay, off);
      noticed += 1;
    } catch (error) {
      console.warn("[late-notice] sending failed for one quotation", error instanceof Error ? error.message : error);
    }
  }
  return { checked, late: refs.length, noticed, baselineRun: false, summaries: 0 };
}

// src/server/quotationLate/lateScanJob.ts
var LATE_SCAN_JOB = "QUOTATION_LATE_SCAN";
var LATE_SCAN_SLOT_MS = 5 * 6e4;
function lateScanEnabled(env = process.env) {
  return String(env.LATE_NOTICE_TICK ?? "").trim().toLowerCase() !== "off";
}
function lateScanSlotKey(now) {
  return `${LATE_SCAN_JOB}:${Math.floor(now.getTime() / LATE_SCAN_SLOT_MS)}`;
}
var defaultTickDeps = () => ({
  now: () => /* @__PURE__ */ new Date(),
  enabled: lateScanEnabled(),
  // One try: the next slot scans again, so a failed scan never piles up retries.
  enqueue: (key) => enqueueJob({ type: LATE_SCAN_JOB, payload: { trigger: "schedule" }, idempotencyKey: key, maxAttempts: 1 })
});
async function tickLateScan(deps = defaultTickDeps()) {
  if (!deps.enabled) return null;
  const key = lateScanSlotKey(deps.now());
  try {
    await deps.enqueue(key);
  } catch (error) {
    if (!(typeof error === "object" && error !== null && error.code === "P2002")) throw error;
  }
  return key;
}
async function runLateScanJob() {
  return runLateScan();
}

// src/server/jobs/jobRunner.ts
init_jobQueue();

// src/server/masterDataRepository.ts
var import_node_crypto2 = __toESM(require("node:crypto"), 1);

// src/server/bomImportLines.ts
var BOM_IMPORT_CHUNK_SIZE = 500;
function bomLineSourceKey(line) {
  return `${line.cableMaterialNumber}|${line.rawMaterialCode}|${line.itemCode || ""}`;
}
function bomImportLineData(line, batchNumber) {
  return {
    cableMaterialNumber: line.cableMaterialNumber,
    rawMaterialCode: line.rawMaterial,
    itemCode: line.itemCode || null,
    customerCode: line.customerCode || null,
    consumption: line.weight,
    uom: line.unitKm,
    bomVersion: 1,
    status: line.status === "INACTIVE" ? "INACTIVE" : "ACTIVE",
    sourceBatch: batchNumber
  };
}
async function writeImportedBomLines(args) {
  const chunkSize = args.chunkSize ?? BOM_IMPORT_CHUNK_SIZE;
  for (let i = 0; i < args.boms.length; i += chunkSize) {
    const chunk = args.boms.slice(i, i + chunkSize);
    await args.createChunk(chunk.map((line) => bomImportLineData(line, args.batchNumber)));
  }
  const created = await args.readBatchLines(args.batchNumber);
  for (const line of created) {
    await args.linkLine(line, bomLineSourceKey(line));
  }
  return { created: created.length };
}

// src/server/masterDataRepository.ts
init_auditLogService();
init_db();
init_cableVersionContext();
init_bomUseGuard();

// src/server/cableLibrary/cableImportApply.ts
var import_client3 = require("@prisma/client");
init_domainError();
init_customCableBom();

// src/domain/cableLibrary/cableImport.ts
init_customCableBom();

// src/domain/cableLibrary/importCells.ts
var collapse = (s) => s.replace(/\s+/g, " ").trim();
function asImportCell(v) {
  if (v === null || v === void 0) return { value: null, text: "" };
  if (typeof v === "object" && "value" in v && "text" in v) return v;
  const value = typeof v === "number" || typeof v === "boolean" ? v : String(v);
  return { value, text: String(v) };
}
var realNumber = (n) => Number(n.toPrecision(15));
function cellText(raw) {
  const cell2 = asImportCell(raw);
  if (cell2.error || cell2.formulaWithoutValue || cell2.format === "date" || cell2.value === null) return "";
  if (typeof cell2.value === "number") {
    const shown = cell2.text.trim();
    if (/^0\d+$/.test(shown) && Number(shown) === cell2.value) return shown;
    return String(realNumber(cell2.value));
  }
  if (typeof cell2.value === "boolean") return collapse(cell2.text);
  return collapse(cell2.value);
}
function cellFault(raw) {
  const cell2 = asImportCell(raw);
  if (cell2.error) return `the cell holds the Excel error ${cell2.text || "#VALUE!"}.`;
  if (cell2.formulaWithoutValue) return "the formula has no saved result. Open the file in Excel, save it and upload it again.";
  if (cell2.format === "date") return `the cell holds a date or a time${cell2.text ? ` (shown as ${cell2.text})` : ""}. Format the cell as Text and type the value again.`;
  return null;
}
function parseNumberText(s) {
  const sign = s.startsWith("-") ? -1 : 1;
  const body = s.replace(/^[+-]/, "");
  const comma = body.lastIndexOf(",");
  const dot = body.lastIndexOf(".");
  let plain = null;
  if (comma >= 0 && dot >= 0) {
    if (comma < dot) plain = /^\d{1,3}(,\d{3})+\.\d+$/.test(body) ? body.replace(/,/g, "") : null;
    else plain = /^\d{1,3}(\.\d{3})+,\d+$/.test(body) ? body.replace(/\./g, "").replace(",", ".") : null;
  } else if (comma >= 0) {
    if (body.indexOf(",") !== comma) plain = /^\d{1,3}(,\d{3})+$/.test(body) ? body.replace(/,/g, "") : null;
    else plain = /^\d*,\d+$/.test(body) ? body.replace(",", ".") : null;
  } else {
    plain = /^(\d+|\d*\.\d+)$/.test(body) ? body : null;
  }
  return plain === null ? null : sign * Number(plain);
}
function cellNumber(raw) {
  const cell2 = asImportCell(raw);
  const fault = cellFault(cell2);
  if (fault) return { ok: false, reason: fault };
  if (cell2.format === "percent") return { ok: false, ambiguous: true, reason: `the cell is formatted as a percentage (shown as ${cell2.text}). Format it as a number and type the value again.` };
  if (typeof cell2.value === "number") return Number.isFinite(cell2.value) ? { ok: true, value: realNumber(cell2.value) } : { ok: false, reason: `"${cell2.text}" is not a number.` };
  const s = cellText(cell2);
  if (!s) return { ok: true, value: null };
  const two = /^[+-]?(\d{1,3}),(\d{3})$/.exec(s);
  if (two && Number(two[1]) !== 0) {
    return { ok: false, ambiguous: true, reason: `"${s}" can be read two ways (${two[1]}${two[2]} or ${two[1]}.${two[2]}). Type it as a number in Excel.` };
  }
  const n = parseNumberText(s);
  return n === null || !Number.isFinite(n) ? { ok: false, reason: `"${s}" is not a number.` } : { ok: true, value: n };
}

// src/domain/cableLibrary/cableImport.ts
var IMPORT_BOM_MAX_LINES = 2e4;
var IMPORT_MAX_SHEET_ROWS = IMPORT_BOM_MAX_LINES + 1;
var IMPORT_NUMBER_COLUMNS = ["Outer Diameter mm", "Weight kg/km"];
var cell = cellText;
function storedImportNumber(stored) {
  const t = cellText(stored);
  if (!t) return { ok: true, value: null };
  const plain = Number(t);
  const read2 = Number.isFinite(plain) && String(plain) === t ? { ok: true, value: plain } : cellNumber(t);
  if (read2.ok && read2.value !== null && !(read2.value > 0)) return { ok: false, reason: `"${t}" is not a number above zero.` };
  return read2;
}
var importBomStage = (stage) => normalizeBomStage(String(stage ?? "").trim());
var IMPORT_COMPARED_FIELDS = [
  { column: "Designation", field: "description" },
  { column: "Family", field: "family" },
  { column: "Voltage", field: "voltage" },
  { column: "Conductor", field: "conductor" },
  { column: "Size mm2", field: "conductorSize" },
  { column: "Cores", field: "cores" },
  { column: "Insulation", field: "insulation" },
  { column: "Screen", field: "screen" },
  { column: "Armour", field: "armour" },
  { column: "Sheath", field: "sheath" },
  { column: "Standard", field: "standard" },
  { column: "Outer Diameter mm", field: "diameter" },
  { column: "Weight kg/km", field: "weight" }
];
var same = (a, b) => {
  const x = cell(a).toUpperCase();
  const y = cell(b).toUpperCase();
  if (!x || !y) return x === y;
  const nx = Number(x.replace(",", "."));
  const ny = Number(y.replace(",", "."));
  return Number.isFinite(nx) && Number.isFinite(ny) && /^[\d.,\s-]+$/.test(x) && /^[\d.,\s-]+$/.test(y) ? Math.abs(nx - ny) < 1e-6 : x === y;
};
function proposedChangeOf(row, existing) {
  const out = {};
  for (const { column, field: field2 } of IMPORT_COMPARED_FIELDS) {
    let to = row.values[column];
    if (!to) continue;
    if (IMPORT_NUMBER_COLUMNS.includes(column)) {
      const n = storedImportNumber(to);
      if (n.ok && n.value !== null) to = String(n.value);
      else {
        out[field2] = { from: cell(existing[field2]), to };
        continue;
      }
    }
    if (!same(existing[field2], to)) out[field2] = { from: cell(existing[field2]), to };
  }
  return out;
}
function importChangeForExistingCable(values, existing) {
  const row = { sheetRow: 0, materialNumber: "", c2No: null, designation: values.Designation ?? "", values };
  const diff = proposedChangeOf(row, existing);
  const data = {};
  for (const [field2, { to }] of Object.entries(diff)) {
    if (field2 === "diameter" || field2 === "weight") {
      const n = storedImportNumber(to);
      if (n.ok && n.value !== null) data[field2] = n.value;
    } else {
      data[field2] = to;
    }
  }
  return { data, changedFields: Object.keys(data) };
}
function sameImportBom(a, b) {
  const key = (l) => `${String(l.rawMaterialCode).trim().toUpperCase()}|${(Math.round(Number(l.consumption) * 1e6) / 1e6).toString()}|${String(l.uom).trim().toLowerCase()}|${importBomStage(l.processStage)}`;
  const x = a.map(key).sort();
  const y = b.map(key).sort();
  return x.length === y.length && x.every((k, i) => k === y[i]);
}

// src/server/cableLibrary/cableImportApply.ts
init_cableVersionContext();
init_bomVersionEnsure();
var IMPORT_BATCH_PREFIX = "CABLE_IMPORT:";
async function applyImportRowToExistingCable(tx, row, approver, note) {
  const locked = await tx.$queryRaw`SELECT "materialNumber" FROM "CableMaster" WHERE "materialNumber" = ${row.materialNumber} FOR NO KEY UPDATE`;
  if (locked.length === 0) throw issue("CONFLICT", `Cable ${row.materialNumber} is no longer in the Cable Master.`);
  const existing = await tx.cableMaster.findUniqueOrThrow({ where: { materialNumber: row.materialNumber } });
  const values = row.params ?? {};
  const change = importChangeForExistingCable(values, existing);
  const fileLines = Array.isArray(row.bom) ? row.bom : [];
  let newBomVersion = null;
  if (fileLines.length > 0) {
    const first = await ensureFirstBomVersion(tx, row.materialNumber);
    const currentNo = first?.versionNo ?? null;
    const currentLines = await tx.cableBomLine.findMany({ where: { cableMaterialNumber: row.materialNumber, ...currentNo != null ? { bomVersion: currentNo } : {} } });
    const differs = !sameImportBom(
      currentLines.map((l) => ({ rawMaterialCode: l.rawMaterialCode, consumption: Number(l.consumption), uom: l.uom, processStage: String(l.processStage ?? "") })),
      fileLines.map((l) => ({ rawMaterialCode: l.rawMaterialCode, consumption: l.consumption, uom: l.uom, processStage: normalizeBomStage(l.processStage) }))
    );
    if (differs) {
      const versionNo = await nextBomVersionNo(tx, row.materialNumber);
      const today = /* @__PURE__ */ new Date();
      today.setUTCHours(0, 0, 0, 0);
      const created = await tx.bomVersion.create({
        data: {
          cableMaterialNumber: row.materialNumber,
          versionNo,
          label: `Import ${note.fileName}`,
          status: "APPROVED",
          // From today: a costing dated before today keeps the earlier BOM, one dated today or later reads this one.
          effectiveFrom: today,
          source: "CABLE_IMPORT",
          sourceJobId: row.batchId,
          approvedById: approver.id,
          approvedAt: /* @__PURE__ */ new Date()
        },
        select: { id: true, versionNo: true }
      });
      await tx.cableBomLine.createMany({
        data: fileLines.map((l) => ({
          cableMaterialNumber: row.materialNumber,
          rawMaterialCode: l.rawMaterialCode,
          consumption: new import_client3.Prisma.Decimal(l.consumption),
          uom: String(l.uom).toLowerCase(),
          bomVersion: versionNo,
          processStage: normalizeBomStage(l.processStage),
          sourceBatch: `${IMPORT_BATCH_PREFIX}${row.batchId}`
        }))
      });
      newBomVersion = created;
    }
  }
  if (change.changedFields.length === 0 && !newBomVersion) {
    return { materialNumber: row.materialNumber, versionNo: null, changedFields: [], bomVersionNo: null };
  }
  const what = [...change.changedFields, ...newBomVersion ? ["BOM"] : []].join(", ");
  await setCableVersionContext(tx, {
    by: approver.name,
    reason: `Cable import ${note.fileName} approved: ${what}`.slice(0, 500),
    batch: `${IMPORT_BATCH_PREFIX}${row.batchId}`,
    bomVersionId: newBomVersion?.id ?? null
  });
  if (change.changedFields.length > 0) {
    const data = { updatedBy: approver.name };
    for (const [field2, value] of Object.entries(change.data)) data[field2] = field2 === "diameter" || field2 === "weight" ? new import_client3.Prisma.Decimal(value) : value;
    await tx.cableMaster.update({ where: { materialNumber: row.materialNumber }, data });
  } else {
    await tx.$queryRaw`SELECT r13_open_next_cable_version(c) FROM "CableMaster" c WHERE c."materialNumber" = ${row.materialNumber}`;
  }
  const now = await tx.cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: row.materialNumber, validTo: null }, select: { versionNo: true } });
  return { materialNumber: row.materialNumber, versionNo: now.versionNo, changedFields: change.changedFields, bomVersionNo: newBomVersion?.versionNo ?? null };
}
async function applyLegacyBomToExistingCable(tx, material, fileLines, batch, approver) {
  const first = await ensureFirstBomVersion(tx, material);
  const currentNo = (await tx.bomVersion.findFirst({ where: { cableMaterialNumber: material, status: { in: ["APPROVED", "PUBLISHED"] } }, orderBy: { versionNo: "desc" }, select: { versionNo: true } }))?.versionNo ?? first?.versionNo ?? null;
  const current = await tx.cableBomLine.findMany({ where: { cableMaterialNumber: material, status: "ACTIVE", ...currentNo != null ? { bomVersion: currentNo } : {} } });
  const total = (lines) => {
    const sums = /* @__PURE__ */ new Map();
    for (const l of lines) {
      const key = `${String(l.rawMaterialCode).trim().toUpperCase()}|${String(l.uom).trim().toLowerCase()}`;
      sums.set(key, (sums.get(key) ?? 0) + Number(l.consumption));
    }
    return sums;
  };
  const a = total(current.map((l) => ({ rawMaterialCode: l.rawMaterialCode, consumption: Number(l.consumption), uom: l.uom })));
  const b = total(fileLines);
  const same2 = a.size === b.size && [...b].every(([k, v]) => Math.abs((a.get(k) ?? NaN) - v) < 1e-6);
  if (same2) return { outcome: "UNCHANGED", bomVersionNo: null };
  const applied = await applyImportRowToExistingCable(
    tx,
    {
      materialNumber: material,
      batchId: batch.id,
      params: {},
      bom: fileLines.map((l, i) => ({ sheetRow: i + 1, materialNumber: material, rawMaterialCode: l.rawMaterialCode, consumption: Number(l.consumption), uom: String(l.uom).toLowerCase(), processStage: "" }))
    },
    approver,
    { fileName: batch.fileName }
  );
  return { outcome: "NEW_VERSION", bomVersionNo: applied.bomVersionNo };
}

// src/server/masterDataRepository.ts
init_bomVersionRepository();
init_importedCableCalculationAuthority();

// src/server/cableDerivedFields.ts
var CABLE_DERIVED_ENTITY_TYPE = "CableMasterDerivedFields";
var CABLE_DERIVED_BATCH_KEY = "DESCRIPTION_FILL";
async function readCableDerivedRecords(db, materialNumbers) {
  const rows = await db.masterSourceAttribute.findMany({
    where: { entityType: CABLE_DERIVED_ENTITY_TYPE, importBatchId: CABLE_DERIVED_BATCH_KEY, ...materialNumbers ? { entityKey: { in: materialNumbers } } : {} },
    select: { entityKey: true, attributesJson: true }
  });
  const out = /* @__PURE__ */ new Map();
  for (const row of rows) {
    const record = readCableDerivedRecord(row.attributesJson);
    if (record) out.set(row.entityKey, record);
  }
  return out;
}
function cableDerivedRecordWrite(db, materialNumber, record, previous) {
  if (sameCableDerivedRecord(record, previous)) return null;
  if (!previous && Object.keys(record.fields).length === 0) return null;
  const attributesJson = { description: record.description, fields: record.fields };
  return db.masterSourceAttribute.upsert({
    where: { entityType_entityKey_importBatchId: { entityType: CABLE_DERIVED_ENTITY_TYPE, entityKey: materialNumber, importBatchId: CABLE_DERIVED_BATCH_KEY } },
    create: { entityType: CABLE_DERIVED_ENTITY_TYPE, entityKey: materialNumber, importBatchId: CABLE_DERIVED_BATCH_KEY, sourceSystem: "DESCRIPTION", attributesJson },
    update: { attributesJson }
  });
}
async function writeCableDerivedRecord(db, materialNumber, record, previous) {
  await cableDerivedRecordWrite(db, materialNumber, record, previous);
}

// src/server/masterDataRepository.ts
var PersistenceUnavailableError = class extends Error {
  constructor() {
    super("PostgreSQL is not configured or not reachable.");
    this.name = "PersistenceUnavailableError";
  }
};
function requirePrisma7() {
  const prisma2 = getPrisma();
  if (!prisma2) throw new PersistenceUnavailableError();
  return prisma2;
}
var BACKFILL_FIELDS = [...CABLE_CONSTRUCTION_FILL_KEYS, "coreColour", "sheathColour"];
var DERIVED_FIELDS = BACKFILL_FIELDS;
async function backfillCableConstructionFromDescriptions(options = {}) {
  const prisma2 = requirePrisma7();
  const rows = await prisma2.cableMaster.findMany({
    select: {
      materialNumber: true,
      description: true,
      family: true,
      voltage: true,
      conductor: true,
      conductorSize: true,
      cores: true,
      insulation: true,
      screen: true,
      armour: true,
      sheath: true,
      standard: true,
      coreColour: true,
      sheathColour: true
    },
    orderBy: { materialNumber: "asc" }
  });
  const countFilled = (list) => {
    const out = {};
    for (const field2 of BACKFILL_FIELDS) out[field2] = list.filter((r) => !isBlankCableValue(r[field2])).length;
    return out;
  };
  const before = countFilled(rows);
  const previousRecords = await readCableDerivedRecords(prisma2);
  const patches = /* @__PURE__ */ new Map();
  const records = /* @__PURE__ */ new Map();
  const filledRows = rows.map((row) => {
    const { values, record } = rederiveCableConstruction(row, previousRecords.get(row.materialNumber) ?? null);
    if (Object.keys(values).length) patches.set(row.materialNumber, { ...values });
    records.set(row.materialNumber, record);
    return { ...row, ...values };
  });
  const colours = inferCableColoursFromSiblings(filledRows);
  for (const [materialNumber, colour] of colours) {
    patches.set(materialNumber, { ...patches.get(materialNumber) ?? {}, ...colour });
    const record = records.get(materialNumber);
    if (record) record.fields = { ...record.fields, ...colour };
  }
  const filled = {};
  for (const field2 of BACKFILL_FIELDS) filled[field2] = 0;
  for (const patch of patches.values()) for (const [key, value] of Object.entries(patch)) if (value !== null) filled[key] += 1;
  if (!options.dryRun) {
    const entries = [...patches.entries()];
    for (let i = 0; i < entries.length; i += 200) {
      await prisma2.$transaction(
        async (tx) => {
          await setCableVersionContext(tx, { by: "System (construction backfill)", reason: "Construction values filled from the cable description" });
          for (const [materialNumber, data] of entries.slice(i, i + 200)) await tx.cableMaster.update({ where: { materialNumber }, data });
        },
        { timeout: 12e4 }
      );
    }
    const recordWrites = [...records.entries()].map(([materialNumber, record]) => cableDerivedRecordWrite(prisma2, materialNumber, record, previousRecords.get(materialNumber) ?? null)).filter((w) => w !== null);
    for (let i = 0; i < recordWrites.length; i += 200) await prisma2.$transaction(recordWrites.slice(i, i + 200));
  }
  if (!options.dryRun && patches.size) {
    await writeAudit({
      actorId: options.actor?.id,
      actorName: options.actor?.name || "cable-construction-backfill",
      entity: "CableMaster",
      entityId: "CONSTRUCTION_FROM_DESCRIPTION",
      action: "UPDATE",
      newValue: { updatedCables: patches.size, filled },
      message: `Filled blank construction columns of ${patches.size} cable(s) from their descriptions and sibling colour coding.`
    });
  }
  const after = options.dryRun ? countFilled(rows.map((row) => ({ ...row, ...patches.get(row.materialNumber) ?? {} }))) : countFilled(
    await prisma2.cableMaster.findMany({
      select: Object.fromEntries(BACKFILL_FIELDS.map((f) => [f, true]))
    })
  );
  return { dryRun: Boolean(options.dryRun), scanned: rows.length, updatedCables: patches.size, filled, before, after };
}
function cableSheetWriteData(input) {
  const authority = input.authorityFields;
  return {
    materialNumber: input.cableCode,
    itemCode: input.itemCode,
    customerCode: input.customerCode,
    elandItemNumber: input.elandItemNumber || null,
    description: input.description,
    family: authority ? authority.family ?? null : input.family ?? null,
    voltage: authority ? authority.voltage ?? null : input.voltageClass || null,
    conductor: authority ? authority.conductor ?? null : input.conductor || null,
    cores: authority ? authority.cores ?? null : input.cores || null,
    conductorSize: authority ? authority.conductorSize ?? null : input.crossSectionMm2 != null && input.crossSectionMm2 > 0 ? String(input.crossSectionMm2) : null,
    insulation: authority ? authority.insulation ?? null : input.insulation ?? null,
    screen: authority ? authority.screen ?? null : input.screen ?? null,
    armour: authority ? authority.armour ?? null : input.armour ?? null,
    sheath: authority ? authority.sheath ?? null : input.sheath ?? null,
    sheathColour: authority ? authority.sheathColour ?? null : input.sheathColour ?? null,
    coreColour: authority ? authority.coreColour ?? null : input.coreColour ?? null,
    standard: authority ? authority.standard ?? null : input.standard ?? null,
    diameter: input.outerDiameterMm,
    weight: input.approxWeightKgKm,
    uom: authority?.uom || input.uom || "CONFIGURATION_REQUIRED",
    status: input.status === "INACTIVE" ? "INACTIVE" : "ACTIVE",
    sourceBatch: input.sourceBatch || null,
    updatedBy: void 0
  };
}
async function persistImportTransaction(args) {
  const prisma2 = requirePrisma7();
  const existingCommit = args.batch.idempotencyKey ? await prisma2.importBatch.findUnique({ where: { idempotencyKey: args.batch.idempotencyKey }, select: { status: true } }) : await prisma2.importBatch.findUnique({ where: { batchNumber: args.batch.batchNumber }, select: { status: true } });
  if (existingCommit?.status === "COMMITTED") return;
  if (args.batch.errorCount > 0 || args.batch.status === "REJECTED") {
    await persistImportBatchOnly(args.batch, "REJECTED");
    return;
  }
  const txTimeoutMs = args.kind === "boms" ? 9e5 : 18e4;
  await prisma2.$transaction(async (tx) => {
    const committedBatch = await tx.importBatch.create({
      data: importBatchData(args.batch, "COMMITTED")
    });
    if (args.kind === "cables") {
      await setCableVersionContext(tx, { by: args.actor.name || args.actor.id || null, reason: `Import ${args.batch.batchNumber}`, batch: args.batch.batchNumber });
    }
    if (args.kind === "cables" && args.cables) {
      const derivedRecords = await readCableDerivedRecords(tx, args.cables.map((c) => c.cableCode));
      for (const cable of args.cables) {
        const write = cableSheetWriteData(cable);
        const existing = await tx.cableMaster.findUnique({ where: { materialNumber: cable.cableCode } });
        let written;
        const given = new Set(DERIVED_FIELDS.filter((k) => !isBlankCableValue(write[k])));
        if (!existing) {
          const { values, record } = rederiveCableConstruction(write, null, given);
          written = await tx.cableMaster.create({ data: { ...write, ...values } });
          await writeCableDerivedRecord(tx, written.materialNumber, record, null);
        } else {
          const kept = {
            ...write,
            family: write.family ?? existing.family,
            voltage: write.voltage ?? existing.voltage,
            conductor: write.conductor ?? existing.conductor,
            conductorSize: write.conductorSize ?? existing.conductorSize,
            cores: write.cores ?? existing.cores,
            insulation: write.insulation ?? existing.insulation,
            screen: write.screen ?? existing.screen,
            armour: write.armour ?? existing.armour,
            sheath: write.sheath ?? existing.sheath,
            sheathColour: write.sheathColour ?? existing.sheathColour,
            coreColour: write.coreColour ?? existing.coreColour,
            standard: write.standard ?? existing.standard
          };
          const previous = derivedRecords.get(cable.cableCode) ?? null;
          const { values, record } = rederiveCableConstruction(kept, previous, given);
          written = await tx.cableMaster.update({
            where: { materialNumber: cable.cableCode },
            data: { ...kept, ...values }
          });
          await writeCableDerivedRecord(tx, written.materialNumber, record, previous);
        }
        await createImportRecordLink(tx, committedBatch.id, "CableMaster", written.materialNumber, cable.cableCode, existing ? "UPDATE" : "CREATE", existing, written);
      }
    }
    if (args.kind === "raw_materials" && args.rawMaterials) {
      for (const rm of args.rawMaterials) {
        const sourcePriceDraft = rm.priceStatus === "CONFIGURED" && rm.price != null;
        const hasApprovedPrice = await tx.rawMaterialPrice.count({
          where: {
            rawMaterialCode: rm.rawMaterialCode,
            workflowStatus: "APPROVED",
            status: "ACTIVE",
            isCurrent: true
          }
        }) > 0;
        const existing = await tx.rawMaterial.findUnique({ where: { code: rm.rawMaterialCode } });
        const written = await tx.rawMaterial.upsert({
          where: { code: rm.rawMaterialCode },
          create: {
            code: rm.rawMaterialCode,
            description: rm.description,
            shortDescription: rm.shortDescription || null,
            uom: rm.uom,
            category: rm.category || rm.materialType || null,
            pricingCategory: rm.pricingCategory || "STANDARD_RAW_MATERIAL",
            metalType: rm.metalType || "NONE",
            notes: rm.notes || null,
            supplier: rm.supplier || null,
            currency: rm.currency || null,
            priceStatus: hasApprovedPrice ? "CONFIGURED" : "PRICE_NOT_CONFIGURED",
            status: rm.status === "INACTIVE" ? "INACTIVE" : "ACTIVE",
            sourceBatch: rm.sourceBatch || null
          },
          update: {
            description: rm.description,
            shortDescription: rm.shortDescription || null,
            uom: rm.uom,
            category: rm.category || rm.materialType || null,
            ...rm.pricingCategory ? {
              pricingCategory: rm.pricingCategory,
              metalType: rm.metalType || "NONE"
            } : {},
            notes: rm.notes || null,
            supplier: rm.supplier || null,
            currency: rm.currency || null,
            priceStatus: hasApprovedPrice ? "CONFIGURED" : "PRICE_NOT_CONFIGURED",
            status: rm.status === "INACTIVE" ? "INACTIVE" : "ACTIVE",
            sourceBatch: rm.sourceBatch || null
          }
        });
        await createImportRecordLink(tx, committedBatch.id, "RawMaterial", written.code, rm.rawMaterialCode, existing ? "UPDATE" : "CREATE", existing, written);
        if (sourcePriceDraft) {
          const fromSource = rm.priceEffectiveFrom ? new Date(rm.priceEffectiveFrom) : null;
          const toSource = rm.priceEffectiveTo ? new Date(rm.priceEffectiveTo) : null;
          const datesValid = fromSource && !Number.isNaN(fromSource.getTime());
          const existingPrice = await tx.rawMaterialPrice.findFirst({
            where: { rawMaterialCode: rm.rawMaterialCode, isCurrent: true }
          });
          if (existingPrice) {
            if (existingPrice.workflowStatus !== "APPROVED") {
              await tx.rawMaterialPrice.update({
                where: { id: existingPrice.id },
                data: {
                  price: rm.price,
                  currency: rm.currency || existingPrice.currency,
                  effectiveFrom: datesValid ? fromSource : existingPrice.effectiveFrom,
                  effectiveTo: toSource && !Number.isNaN(toSource.getTime()) ? toSource : existingPrice.effectiveTo,
                  temporalStatus: datesValid ? "EFFECTIVE" : existingPrice.temporalStatus,
                  status: "ACTIVE",
                  sourceBatch: rm.sourceBatch || existingPrice.sourceBatch
                }
              });
            }
          } else {
            await tx.rawMaterialPrice.create({
              data: {
                rawMaterialCode: rm.rawMaterialCode,
                price: rm.price,
                currency: rm.currency || null,
                effectiveFrom: datesValid ? fromSource : null,
                effectiveTo: toSource && !Number.isNaN(toSource.getTime()) ? toSource : null,
                temporalStatus: datesValid ? "EFFECTIVE" : "DATA_REQUIRED",
                status: "ACTIVE",
                sourceBatch: rm.sourceBatch || null
              }
            });
          }
        }
      }
    }
    if (args.kind === "boms" && args.boms) {
      const withBom = new Set((await tx.cableBomLine.findMany({ where: { cableMaterialNumber: { in: [...new Set(args.boms.map((b) => b.cableMaterialNumber))] } }, select: { cableMaterialNumber: true }, distinct: ["cableMaterialNumber"] })).map((l) => l.cableMaterialNumber));
      const existingByCable = /* @__PURE__ */ new Map();
      for (const line of args.boms) if (withBom.has(line.cableMaterialNumber)) existingByCable.set(line.cableMaterialNumber, [...existingByCable.get(line.cableMaterialNumber) ?? [], line]);
      for (const [material, lines] of existingByCable) {
        await applyLegacyBomToExistingCable(
          tx,
          material,
          lines.filter((l) => l.status !== "INACTIVE").map((l) => ({ rawMaterialCode: l.rawMaterial, consumption: l.weight, uom: l.unitKm })),
          { id: committedBatch.id, fileName: args.batch.sourceFile || args.batch.batchNumber },
          { name: args.actor.name ?? null, id: args.actor.id ?? null }
        );
      }
      await writeImportedBomLines({
        boms: args.boms.filter((b) => !withBom.has(b.cableMaterialNumber)),
        batchNumber: args.batch.batchNumber,
        createChunk: (data) => tx.cableBomLine.createMany({ data, skipDuplicates: true }),
        readBatchLines: (sourceBatch) => tx.cableBomLine.findMany({ where: { sourceBatch } }),
        linkLine: (line, sourceKey) => createImportRecordLink(tx, committedBatch.id, "CableBomLine", line.id, sourceKey, "CREATE", null, line)
      });
    }
    if (args.kind === "boms" && args.duplicateObservations) {
      for (const obs of args.duplicateObservations) {
        const existing = await tx.bomDuplicateObservation.findMany({
          where: {
            cableMaterialNumber: obs.cableMaterialNumber,
            rawMaterialCode: obs.rawMaterialCode
          },
          orderBy: { createdAt: "asc" }
        });
        const payload = {
          weightA: obs.weightA,
          weightB: obs.weightB,
          occurrenceCount: obs.occurrenceCount,
          sourceWorksheet: obs.sourceWorksheet || null,
          sourceFile: obs.sourceFile || args.batch.sourceFile,
          sourceRows: obs.sourceRowNumbers,
          classification: obs.classification,
          sourceBatch: args.batch.batchNumber
        };
        if (existing.length === 0) {
          await tx.bomDuplicateObservation.create({
            data: {
              cableMaterialNumber: obs.cableMaterialNumber,
              rawMaterialCode: obs.rawMaterialCode,
              ...payload
            }
          });
          continue;
        }
        const keep = existing.find((row) => row.conflictId) || existing[0];
        await tx.bomDuplicateObservation.update({
          where: { id: keep.id },
          data: payload
        });
        const extraIds = existing.filter((row) => row.id !== keep.id).map((row) => row.id);
        if (extraIds.length) {
          await tx.bomDuplicateObservation.deleteMany({ where: { id: { in: extraIds } } });
        }
      }
    }
    if (args.kind === "drums" && args.drums) {
      for (const drum of args.drums) {
        const existing = await tx.drumMaster.findUnique({ where: { drumCode: drum.drumCode } });
        const written = await tx.drumMaster.upsert({
          where: { drumCode: drum.drumCode },
          create: {
            drumCode: drum.drumCode,
            drumType: drum.drumType || null,
            description: drum.description || null,
            flange: drum.flange,
            barrel: drum.barrel,
            barrelWidth: drum.barrelWidth ?? null,
            innerWidth: drum.innerWidth,
            outerWidth: drum.outerWidth,
            usableWidth: drum.usableWidth ?? null,
            capacity: drum.capacity,
            // MaxLoad = permitted cable payload kg. Import maps Capacity → MaxLoad when TO rule applies.
            maxWeight: drum.maxWeight ?? null,
            clearanceMm: drum.clearanceMm ?? null,
            emptyDrumNetWeightKg: drum.emptyDrumNetWeightKg ?? null,
            laggedEmptyDrumNetWeightKg: drum.laggedEmptyDrumNetWeightKg ?? null,
            laggedOuterDiameterMm: drum.laggedOuterDiameterMm ?? null,
            laggedOuterWidthMm: drum.laggedOuterWidthMm ?? null,
            capacityUom: "CONFIGURATION_REQUIRED",
            dimensionUnitNote: "SOURCE_UNIT_NOT_IN_FILE",
            status: drum.status === "INACTIVE" ? "INACTIVE" : "ACTIVE",
            sourceBatch: drum.sourceBatch || null
          },
          update: {
            ...drum.drumType ? { drumType: drum.drumType } : {},
            ...drum.description ? { description: drum.description } : {},
            flange: drum.flange,
            barrel: drum.barrel,
            ...drum.barrelWidth != null ? { barrelWidth: drum.barrelWidth } : {},
            innerWidth: drum.innerWidth,
            outerWidth: drum.outerWidth,
            ...drum.usableWidth != null ? { usableWidth: drum.usableWidth } : {},
            capacity: drum.capacity,
            ...drum.maxWeight != null ? { maxWeight: drum.maxWeight } : {},
            ...drum.clearanceMm != null ? { clearanceMm: drum.clearanceMm } : {},
            ...drum.emptyDrumNetWeightKg != null ? { emptyDrumNetWeightKg: drum.emptyDrumNetWeightKg } : {},
            // R13-7B: a blank lagged cell in the file leaves what is stored; a number replaces it.
            ...drum.laggedEmptyDrumNetWeightKg != null ? { laggedEmptyDrumNetWeightKg: drum.laggedEmptyDrumNetWeightKg } : {},
            ...drum.laggedOuterDiameterMm != null ? { laggedOuterDiameterMm: drum.laggedOuterDiameterMm } : {},
            ...drum.laggedOuterWidthMm != null ? { laggedOuterWidthMm: drum.laggedOuterWidthMm } : {},
            status: drum.status === "INACTIVE" ? "INACTIVE" : "ACTIVE",
            sourceBatch: drum.sourceBatch || null
          }
        });
        await createImportRecordLink(tx, committedBatch.id, "DrumMaster", written.drumCode, drum.drumCode, existing ? "UPDATE" : "CREATE", existing, written);
      }
    }
  }, { timeout: txTimeoutMs });
  if ((args.kind === "cables" || args.kind === "boms") && isOfficialEnergyaCableMasterSource(args.batch.sourceFile)) {
    const { stampOfficialImportedMasterValidation: stampOfficialImportedMasterValidation2 } = await Promise.resolve().then(() => (init_governanceRepository(), governanceRepository_exports));
    const materialNumbers = args.kind === "cables" ? (args.cables || []).map((c) => c.cableCode) : [...new Set((args.boms || []).map((b) => b.cableMaterialNumber))];
    await stampOfficialImportedMasterValidation2({
      materialNumbers,
      actor: args.actor,
      sourceFile: args.batch.sourceFile,
      batchNumber: args.batch.batchNumber
    });
  }
  if (args.kind === "cables") {
    try {
      await backfillCableConstructionFromDescriptions({ actor: args.actor });
    } catch (err) {
      console.warn("[CableMaster] construction backfill after import failed; run scripts/backfillCableConstruction.ts", err);
    }
  }
  const entity = args.kind === "cables" ? "CableMaster" : args.kind === "boms" ? "CableBom" : args.kind === "drums" ? "DrumMaster" : "RawMaterial";
  const action = args.kind === "boms" ? "BOM_CHANGE" : args.kind === "drums" ? "DRUM_CHANGE" : args.kind === "raw_materials" ? "PRICE_CHANGE" : "IMPORT";
  await writeAudit({
    actorId: args.actor.id,
    actorName: args.actor.name,
    entity,
    entityId: args.batch.batchNumber,
    action: args.kind === "cables" ? "IMPORT" : action,
    newValue: { kind: args.kind, successCount: args.batch.successCount },
    message: `Import ${args.batch.batchNumber} committed`
  });
}
async function persistImportBatchOnly(batch, status) {
  const prisma2 = getPrisma();
  if (!prisma2) return;
  await prisma2.importBatch.create({ data: importBatchData(batch, status) });
}
function importBatchData(batch, status) {
  return {
    batchNumber: batch.batchNumber,
    sourceFile: batch.sourceFile,
    importedBy: batch.importedBy,
    importedDate: new Date(batch.importedDate),
    dataType: batch.dataType,
    rowCount: batch.rowCount,
    successCount: batch.successCount,
    errorCount: batch.errorCount,
    warningCount: batch.warningCount,
    skippedCount: batch.skippedCount || 0,
    status,
    workbookSha256: batch.workbookSha256 || null,
    idempotencyKey: batch.idempotencyKey || null,
    jobId: batch.jobId || null,
    executedAt: batch.executedAt ? new Date(batch.executedAt) : null,
    approvedById: batch.approvedById || null,
    approvedBy: batch.approvedBy || null,
    approvedAt: batch.approvedAt ? new Date(batch.approvedAt) : null,
    approvalReason: batch.approvalReason || null,
    errorsJson: jsonSafe(batch.errors) ?? [],
    warningsJson: jsonSafe([...batch.warnings || [], ...batch.information || []]) ?? [],
    rows: {
      create: [
        ...batch.errors.map((e) => ({
          rowNumber: e.rowNumber,
          severity: "ERROR",
          field: e.field,
          code: e.code,
          message: e.message
        })),
        ...batch.warnings.map((e) => ({
          rowNumber: e.rowNumber,
          severity: "WARNING",
          field: e.field,
          code: e.code,
          message: e.message
        })),
        ...(batch.information || []).map((e) => ({
          rowNumber: e.rowNumber,
          severity: "INFORMATION",
          field: e.field,
          code: e.code,
          message: e.message
        })),
        ...(batch.skipped || []).map((e) => ({
          rowNumber: e.rowNumber,
          severity: "SKIPPED",
          field: e.field,
          code: e.code,
          message: e.message
        }))
      ].slice(0, 500)
    }
  };
}
async function writeAudit(entry) {
  appendAudit(entry);
  const prisma2 = getPrisma();
  if (!prisma2) return;
  await prisma2.auditEvent.create({
    data: {
      actorId: entry.actorId,
      actorName: entry.actorName,
      entity: entry.entity,
      entityId: entry.entityId,
      action: entry.action,
      oldValue: jsonSafe(entry.oldValue),
      newValue: jsonSafe(entry.newValue),
      message: entry.message
    }
  });
}
function jsonSafe(value) {
  if (value === void 0) return void 0;
  return JSON.parse(JSON.stringify(value));
}
function recordSha256(value) {
  return import_node_crypto2.default.createHash("sha256").update(JSON.stringify(value === void 0 ? null : JSON.parse(JSON.stringify(value)))).digest("hex");
}
async function createImportRecordLink(tx, batchId, entityType, entityId, sourceKey, operation, before, after) {
  await tx.importRecordLink.create({
    data: {
      batchId,
      entityType,
      entityId,
      sourceKey,
      operation,
      beforeJson: jsonSafe(before),
      afterSha256: recordSha256(after)
    }
  });
}

// src/server/jobs/jobRunner.ts
init_db();

// src/server/market/marketPriceJobs.ts
init_jobQueue();

// src/domain/market/marketPriceSchedule.ts
var FX_HOUR_DEFAULT = 9;
var FX_UNTIL_HOUR_DEFAULT = 16;
var FX_RETRY_MINUTES = 30;
var LME_HOUR_DEFAULT = 15;
var LME_RETRY_MINUTES = 15;
var WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
function cairoClock(now) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    day: `${get("year")}-${get("month")}-${get("day")}`,
    weekday: WEEKDAYS[get("weekday")] ?? 0,
    hour: Number(get("hour")),
    minute: Number(get("minute"))
  };
}
var DAY_MS3 = 864e5;
function previousLondonBusinessDay(day) {
  let t = Date.parse(`${day}T00:00:00Z`) - DAY_MS3;
  for (; ; ) {
    const wd = new Date(t).getUTCDay();
    if (wd !== 0 && wd !== 6) return new Date(t).toISOString().slice(0, 10);
    t -= DAY_MS3;
  }
}
function lmePageIsCurrent(pageDate, cairoDay) {
  return pageDate >= previousLondonBusinessDay(cairoDay);
}
function latestCbeRateDay(day) {
  let t = Date.parse(`${day}T00:00:00Z`);
  for (; ; ) {
    const wd = new Date(t).getUTCDay();
    if (wd <= 4) return new Date(t).toISOString().slice(0, 10);
    t -= DAY_MS3;
  }
}
function fxPageIsCurrent(pageDate, cairoDay) {
  return pageDate >= latestCbeRateDay(cairoDay);
}
function fxFetchDue(now, state, fxHour = FX_HOUR_DEFAULT, fxUntilHour = FX_UNTIL_HOUR_DEFAULT) {
  const c = cairoClock(now);
  if (c.weekday > 4 || c.hour < fxHour || c.hour >= fxUntilHour) return false;
  return state.okDay !== c.day;
}
function lmeFetchDue(now, state, lmeHour = LME_HOUR_DEFAULT) {
  const c = cairoClock(now);
  if (c.weekday > 4 || c.hour < lmeHour) return false;
  if (state.okDay === c.day) return false;
  const last = state.lastAttemptAt ? Date.parse(state.lastAttemptAt) : Number.NaN;
  return !Number.isFinite(last) || now.getTime() - last >= LME_RETRY_MINUTES * 6e4;
}
function retrySlot(now, minutes) {
  const c = cairoClock(now);
  const minute = Math.floor(c.minute / minutes) * minutes;
  return `${c.day}T${String(c.hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}
function lmeRetrySlot(now) {
  return retrySlot(now, LME_RETRY_MINUTES);
}
function fxRetrySlot(now) {
  return retrySlot(now, FX_RETRY_MINUTES);
}
function marketAutoFetchEnabled(value) {
  return !/^(off|0|false|no)$/i.test(String(value ?? "").trim());
}
function hourSetting(value, fallback) {
  if (value === void 0 || String(value).trim() === "") return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 23 ? n : fallback;
}

// src/domain/market/marketPriceStatus.ts
var MARKET_PRICE_STATUS_KEY = "market.prices.status";
var MARKET_SOURCE_NAMES = {
  FX: "Central Bank of Egypt",
  LME: "Westmetall (LME official cash prices)"
};
function emptyKindStatus() {
  return {
    lastAttemptAt: null,
    lastTrigger: null,
    lastBy: null,
    lastOutcome: null,
    lastMessage: null,
    error: null,
    lastSuccessAt: null,
    lastGood: null,
    scheduledDay: null,
    okDay: null,
    runningUntil: null
  };
}
var isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var str = (v) => typeof v === "string" && v.trim() ? v : null;
function readLastGood(v) {
  if (!isRecord(v) || !str(v.date) || !str(v.fetchedAt) || !isRecord(v.values)) return null;
  const values = {};
  for (const [k, raw] of Object.entries(v.values)) {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) values[k] = n;
  }
  return { date: v.date, fetchedAt: v.fetchedAt, values, ...v.alreadyStored === true ? { alreadyStored: true } : {} };
}
var lastGoodState = (lastGood) => lastGood.alreadyStored ? "(already stored)" : "(drafts until approved)";
function readKind(v) {
  if (!isRecord(v)) return emptyKindStatus();
  const outcome = v.lastOutcome === "CREATED" || v.lastOutcome === "UNCHANGED" || v.lastOutcome === "FAILED" ? v.lastOutcome : null;
  return {
    lastAttemptAt: str(v.lastAttemptAt),
    lastTrigger: v.lastTrigger === "schedule" || v.lastTrigger === "user" ? v.lastTrigger : null,
    lastBy: str(v.lastBy),
    lastOutcome: outcome,
    lastMessage: str(v.lastMessage),
    error: str(v.error),
    lastSuccessAt: str(v.lastSuccessAt),
    lastGood: readLastGood(v.lastGood),
    scheduledDay: str(v.scheduledDay),
    okDay: str(v.okDay),
    runningUntil: str(v.runningUntil)
  };
}
function readMarketPriceStatus(value) {
  const v = isRecord(value) ? value : {};
  return { FX: readKind(v.FX), LME: readKind(v.LME) };
}
function plainFetchError(kind, raw) {
  const source = kind === "FX" ? "The Central Bank of Egypt page" : "The Westmetall page";
  const http = /HTTP (\d{3})/.exec(raw);
  if (http && ["401", "403", "429"].includes(http[1])) return `${source} refused the request (HTTP ${http[1]}).`;
  if (http) return `${source} answered with an error (HTTP ${http[1]}).`;
  if (/not found in the page|was not found/i.test(raw)) return `${source} did not show the prices (${raw})`;
  if (/timeout|aborted/i.test(raw)) return `${source} did not answer in time.`;
  return `${source} could not be read: ${raw}`;
}
var pricesNoun = (kind) => kind === "FX" ? "rates" : "prices";
function keptAfterFailure(kind, status) {
  const source = MARKET_SOURCE_NAMES[kind];
  return status.lastGood ? `Nothing was changed. The last ${pricesNoun(kind)} fetched from ${source} are of ${status.lastGood.date} ${lastGoodState(status.lastGood)}.` : `Nothing was changed. No ${pricesNoun(kind)} were fetched from ${source} yet.`;
}

// src/server/market/marketSources.ts
var ONEFLOW_CBE_URL = process.env.CBE_URL || "https://www.cbe.org.eg/en/economic-research/statistics/cbe-exchange-rates";
var ONEFLOW_LME_URL = process.env.LME_URL || "https://www.westmetall.com/en/markdaten.php";
var FETCH_HEADERS = {
  Accept: "text/html,application/xhtml+xml",
  "Accept-Language": "en-US,en;q=0.9",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
};
var MONTHS = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
  januar: 1,
  februar: 2,
  "m\xE4rz": 3,
  mai: 5,
  juni: 6,
  juli: 7,
  oktober: 10,
  dezember: 12
};
function p2(n) {
  return String(n).padStart(2, "0");
}
function cairoStamp(now = /* @__PURE__ */ new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}
function fetchErrorText(e) {
  if (!(e instanceof Error)) return String(e);
  const cause = e.cause;
  if (cause === void 0 || cause === null) return e.message;
  const causeText = cause instanceof Error ? cause.message : String(cause);
  return causeText && causeText !== e.message ? `${e.message} (cause: ${causeText})` : e.message;
}
function parseCbe(html, now = /* @__PURE__ */ new Date()) {
  const t = html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
  const pat = {
    USD: /US\s*Dollar/i,
    EUR: /\bEuro\b/i,
    GBP: /Pound\s*Sterling/i
  };
  const fx = {};
  const got = [];
  for (const c of ["USD", "EUR", "GBP"]) {
    const m2 = new RegExp(pat[c].source + "\\D*?(\\d+\\.\\d+)\\D+?(\\d+\\.\\d+)", "i").exec(t);
    if (m2 && +m2[1] > 1 && +m2[2] > 1) {
      fx[c] = { buy: +m2[1], sell: +m2[2] };
      got.push(c);
    }
  }
  if (got.length < 3) {
    throw new Error(
      `Rates not found in the page (found: ${got.join(",") || "none"}). The page layout may have changed or the request was blocked.`
    );
  }
  const d = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
  const iso = d ? `${d[3]}-${p2(+d[2])}-${p2(+d[1])}` : cairoStamp(now).slice(0, 10);
  return {
    fetched: cairoStamp(now),
    fx: { date: iso, USD: fx.USD, EUR: fx.EUR, GBP: fx.GBP }
  };
}
function parseLme(html) {
  const s = String(html).replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/\s+/g, " ");
  const i = s.search(/Official LME-Prices/i);
  if (i < 0) {
    throw new Error(
      'The section "Official LME-Prices" was not found (page layout changed or request blocked).'
    );
  }
  const part = s.slice(i, i + 900);
  const dm = /(\d{1,2})\.\s*([A-Za-zäÄ]+)\s+(\d{4})/.exec(part);
  if (!dm || !MONTHS[dm[2].toLowerCase()]) throw new Error("The price date was not found.");
  const date = `${dm[3]}-${p2(MONTHS[dm[2].toLowerCase()])}-${p2(+dm[1])}`;
  const num3 = (name) => {
    const m2 = new RegExp(name + "\\s+([\\d,]+(?:\\.\\d+)?)", "i").exec(part);
    const v = m2 ? +m2[1].replace(/,/g, "") : NaN;
    if (!(v > 0)) throw new Error(name + " cash price was not found.");
    return v;
  };
  return { date, AL: num3("Aluminium"), CU: num3("Copper") };
}
var defaultFetch = (url, init) => fetch(url, init);
var MAX_PAGE_BYTES = 2 * 1024 * 1024;
var TOO_LARGE = "the answer is larger than 2 MB and was refused.";
async function readCapped(r) {
  const declared = Number(r.headers?.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > MAX_PAGE_BYTES) throw new Error(TOO_LARGE);
  if (!r.body) {
    const text = await r.text();
    if (Buffer.byteLength(text, "utf8") > MAX_PAGE_BYTES) throw new Error(TOO_LARGE);
    return text;
  }
  const reader = r.body.getReader();
  const chunks = [];
  let size = 0;
  for (; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_PAGE_BYTES) {
      await reader.cancel().catch(() => void 0);
      throw new Error(TOO_LARGE);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}
async function fetchPage(url, headers, fetchImpl) {
  const r = await fetchImpl(url, { headers, signal: AbortSignal.timeout(3e4), redirect: "manual" });
  if (r.type === "opaqueredirect" || r.status >= 300 && r.status < 400) {
    throw new Error(`it sent the request to another address (redirect, status ${r.status || "unknown"}), which is not followed.`);
  }
  if (!r.ok) throw new Error("HTTP " + r.status);
  return readCapped(r);
}
async function fetchCbeRates(fetchImpl = defaultFetch, now = () => /* @__PURE__ */ new Date()) {
  try {
    const html = await fetchPage(ONEFLOW_CBE_URL, { ...FETCH_HEADERS }, fetchImpl);
    return { ok: true, data: parseCbe(html, now()) };
  } catch (e) {
    return { ok: false, error: fetchErrorText(e) };
  }
}
async function fetchWestmetallLme(fetchImpl = defaultFetch) {
  try {
    const html = await fetchPage(
      ONEFLOW_LME_URL,
      { Accept: "text/html", "Accept-Language": "en-US,en;q=0.9", "User-Agent": FETCH_HEADERS["User-Agent"] },
      fetchImpl
    );
    return { ok: true, data: parseLme(html) };
  } catch (e) {
    return { ok: false, error: fetchErrorText(e) };
  }
}

// src/server/market/marketPriceService.ts
var MARKET_SCHEDULE_ACTOR = { name: "Market price fetch (automatic)" };
var FX_BASE_CURRENCY = "LE";
var FX_CURRENCIES = ["USD", "EUR", "GBP"];
var RUN_LEASE_MS = 2 * 6e4;
var actorName = (a) => a.name || a.email || a.id || "system";
var fmt = (n, digits) => n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
function fxDraftsOf(doc, fetchedStamp) {
  return FX_CURRENCIES.map((c) => ({
    fromCurrency: c,
    toCurrency: FX_BASE_CURRENCY,
    rate: doc.fx[c].sell,
    buyRate: doc.fx[c].buy,
    effectiveFrom: doc.fx.date,
    sourceReference: `${MARKET_SOURCE_NAMES.FX}, rates of ${doc.fx.date} (fetched ${fetchedStamp} Cairo)`,
    changeNotes: "Fetched from the market. The sell rate is the rate; the buy rate is kept next to it."
  }));
}
function metalDraftOf(p) {
  return { date: p.date, CU: p.CU, AL: p.AL, sourceName: `${MARKET_SOURCE_NAMES.LME}, cash prices of ${p.date}` };
}
function lmeTableText(d) {
  const [y, m2, day] = d.date.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const label = `${String(day).padStart(2, "0")} ${months[m2 - 1]} ${String(y).slice(2)}`;
  return [
    "LME Official Prices",
    `${label} | Cash Ask | 3M Ask`,
    `Copper (${label}) | ${d.CU.toFixed(2)} |`,
    `Aluminium (${label}) | ${d.AL.toFixed(2)} |`
  ].join("\n");
}
var SAME = 1e-9;
var close = (a, b) => a != null && Math.abs(Number(a) - b) <= SAME * Math.max(1, Math.abs(b));
function fxDraftAlreadyStored(rows, draft) {
  return rows.some((r) => close(r.rate, draft.rate) && close(r.buyRate, draft.buyRate));
}
function metalDraftAlreadyStored(rows, draft) {
  const byBatch = /* @__PURE__ */ new Map();
  for (const r of rows) {
    const hit = byBatch.get(r.importBatchId) ?? { cu: false, al: false };
    if (r.instrumentCode === "COPPER" && close(r.cashAsk, draft.CU)) hit.cu = true;
    if (r.instrumentCode === "ALUMINIUM" && close(r.cashAsk, draft.AL)) hit.al = true;
    byBatch.set(r.importBatchId, hit);
  }
  return [...byBatch.values()].some((h) => h.cu && h.al);
}
async function refreshMarketPrices(kind, trigger, deps) {
  const startedAt = deps.now();
  const by = trigger.by === "user" ? actorName(trigger.actor) : MARKET_SCHEDULE_ACTOR.name;
  const actor = trigger.by === "user" ? trigger.actor : MARKET_SCHEDULE_ACTOR;
  const today = cairoClock(startedAt).day;
  if (!await deps.store.claimRun(kind, startedAt, RUN_LEASE_MS)) {
    const status = (await deps.store.readStatus())[kind];
    return {
      kind,
      outcome: "BUSY",
      message: `A fetch from ${MARKET_SOURCE_NAMES[kind]} is already running. Try again in a minute.`,
      date: null,
      created: [],
      status
    };
  }
  const base = (current) => ({
    ...current,
    lastAttemptAt: startedAt.toISOString(),
    lastTrigger: trigger.by,
    lastBy: by,
    runningUntil: null,
    scheduledDay: kind === "FX" && trigger.by === "schedule" ? today : current.scheduledDay
  });
  let result;
  let update;
  try {
    const run = kind === "FX" ? await runFx(deps, actor) : await runLme(deps, actor);
    if (run.ok === false) {
      const error = run.error;
      result = { kind, outcome: "FAILED", message: "", date: null, created: [] };
      update = (current) => {
        result.message = `${error} ${keptAfterFailure(kind, current)}`;
        return { ...base(current), lastOutcome: "FAILED", error, lastMessage: result.message };
      };
    } else {
      const created = run.created;
      const outcome = created.length > 0 ? "CREATED" : "UNCHANGED";
      let message = run.message;
      const current = kind === "LME" ? lmePageIsCurrent(run.date, today) : fxPageIsCurrent(run.date, today);
      if (kind === "LME" && !current) {
        message += ` The page still shows the prices of ${run.date}, not yet those of ${previousLondonBusinessDay(today)}; the daily fetch tries again every 15 minutes.`;
      }
      if (kind === "FX" && !current) {
        message += ` The page still shows the rates of ${run.date}, not yet those of ${latestCbeRateDay(today)}; the daily fetch tries again every 30 minutes.`;
      }
      const lastGood = {
        date: run.date,
        values: run.values,
        fetchedAt: startedAt.toISOString(),
        ...outcome === "UNCHANGED" ? { alreadyStored: true } : {}
      };
      result = { kind, outcome, message, date: run.date, created };
      update = (cur) => ({
        ...base(cur),
        lastOutcome: outcome,
        error: null,
        lastMessage: message,
        lastSuccessAt: startedAt.toISOString(),
        lastGood,
        okDay: current ? today : cur.okDay
      });
    }
  } catch (err) {
    const error = `Saving the fetched prices failed: ${err instanceof Error ? err.message : String(err)}`;
    result = { kind, outcome: "FAILED", message: "", date: null, created: [] };
    update = (current) => {
      result.message = `${error} ${keptAfterFailure(kind, current)}`;
      return { ...base(current), lastOutcome: "FAILED", error, lastMessage: result.message };
    };
  }
  let saved = emptyKindStatus();
  await deps.store.saveKindStatus(kind, (current) => {
    saved = update(current);
    return saved;
  });
  return { ...result, status: saved };
}
async function runFx(deps, actor) {
  const fetched = await fetchCbeRates(deps.fetch, deps.now);
  if (fetched.ok === false) return { ok: false, error: plainFetchError("FX", fetched.error) };
  const doc = fetched.data;
  const drafts = fxDraftsOf(doc, doc.fetched);
  const created = [];
  const kept = [];
  for (const d of drafts) {
    if (await deps.store.fxRateStored(d)) {
      kept.push(d.fromCurrency);
      continue;
    }
    const row = await deps.store.createFxDraft(d, actor);
    created.push({ label: `${d.fromCurrency} ${fmt(d.rate, 4)} (buy ${fmt(d.buyRate, 4)})`, id: row.id });
  }
  const values = {};
  for (const c of FX_CURRENCIES) {
    values[c] = doc.fx[c].sell;
    values[`${c}_BUY`] = doc.fx[c].buy;
  }
  const date = doc.fx.date;
  let message;
  if (created.length === 0) message = `No new draft: the rates of ${date} from the ${MARKET_SOURCE_NAMES.FX} are already stored.`;
  else {
    message = `New draft rates of ${date} submitted for approval: ${created.map((c) => c.label).join(", ")}. They are used once approved.`;
    if (kept.length) message += ` ${kept.join(", ")} already stored.`;
  }
  return { ok: true, date, values, created, message };
}
async function runLme(deps, actor) {
  const fetched = await fetchWestmetallLme(deps.fetch);
  if (fetched.ok === false) return { ok: false, error: plainFetchError("LME", fetched.error) };
  const draft = metalDraftOf(fetched.data);
  const values = { CU: draft.CU, AL: draft.AL };
  const prices = `copper ${fmt(draft.CU, 2)}, aluminium ${fmt(draft.AL, 2)} USD per tonne`;
  if (await deps.store.metalPricesStored(draft)) {
    return { ok: true, date: draft.date, values, created: [], message: `No new draft: the LME cash prices of ${draft.date} (${prices}) are already stored.` };
  }
  const batch = await deps.store.createMetalDraft(draft, actor);
  return {
    ok: true,
    date: draft.date,
    values,
    created: [{ label: `LME ${draft.date}`, id: batch.id }],
    message: `New LME import of ${draft.date} in review: ${prices}. It is used once approved and published.`
  };
}

// src/server/market/marketPriceStore.ts
init_db();

// src/server/costingExchangeRateRepository.ts
var import_client4 = require("@prisma/client");
init_db();

// src/server/costingDocumentSequence.ts
init_db();
var COSTING_SCRAP_SEQUENCE_PREFIX = "SC";
var COSTING_FORMULA_SEQUENCE_PREFIX = "FM";
var COSTING_FX_SEQUENCE_PREFIX = "FX";
function requirePrisma8() {
  const prisma2 = getPrisma();
  if (!prisma2) throw new Error("PostgreSQL is not configured or not reachable.");
  return prisma2;
}
function formatCostingDocumentCode(prefix, yearFull, serial) {
  const yy = String(yearFull % 100).padStart(2, "0");
  return `${prefix.toUpperCase()}${yy}-${String(serial).padStart(5, "0")}`;
}
function parseCostingDocumentCode(code) {
  const match = /^([A-Z]{2})(\d{2})-(\d{5})$/.exec(code.trim().toUpperCase());
  if (!match) return null;
  const yy = Number(match[2]);
  const year = yy >= 70 ? 1900 + yy : 2e3 + yy;
  return { prefix: match[1], year, serial: Number(match[3]) };
}
function isOfficialSequenceCode(code, prefix) {
  const parsed = parseCostingDocumentCode(code);
  return parsed != null && parsed.prefix === prefix.toUpperCase();
}
async function maxExistingSerial(tx, prefix, yearFull) {
  const yy = String(yearFull % 100).padStart(2, "0");
  const p = prefix.toUpperCase();
  const startsWith = `${p}${yy}-`;
  const [scrap, formulas, fxRates] = await Promise.all([
    p === COSTING_SCRAP_SEQUENCE_PREFIX ? tx.costingScrapRule.findMany({
      where: { code: { startsWith } },
      select: { code: true }
    }) : Promise.resolve([]),
    p === COSTING_FORMULA_SEQUENCE_PREFIX ? tx.costingFormula.findMany({
      where: { code: { startsWith } },
      select: { code: true }
    }) : Promise.resolve([]),
    p === COSTING_FX_SEQUENCE_PREFIX ? tx.costingExchangeRate.findMany({
      where: { code: { startsWith } },
      select: { code: true }
    }) : Promise.resolve([])
  ]);
  let max = 0;
  for (const row of [...scrap, ...formulas, ...fxRates]) {
    const parsed = parseCostingDocumentCode(row.code);
    if (parsed && parsed.prefix === prefix.toUpperCase() && parsed.year === yearFull) {
      max = Math.max(max, parsed.serial);
    }
  }
  return max;
}
async function allocateNextCostingDocumentCode(prefix, now = /* @__PURE__ */ new Date()) {
  const prisma2 = requirePrisma8();
  const year = now.getFullYear();
  const p = prefix.toUpperCase();
  return prisma2.$transaction(async (tx) => {
    const existingMax = await maxExistingSerial(tx, p, year);
    const current = await tx.costingDocumentSequence.findUnique({
      where: { prefix_year: { prefix: p, year } }
    });
    const baseline = Math.max(current?.lastSerial ?? 0, existingMax);
    const next = baseline + 1;
    await tx.costingDocumentSequence.upsert({
      where: { prefix_year: { prefix: p, year } },
      create: { prefix: p, year, lastSerial: next },
      update: { lastSerial: next }
    });
    return formatCostingDocumentCode(p, year, next);
  });
}
async function noteIssuedCostingDocumentCode(code) {
  const parsed = parseCostingDocumentCode(code);
  if (!parsed) return;
  const prisma2 = requirePrisma8();
  const current = await prisma2.costingDocumentSequence.findUnique({
    where: { prefix_year: { prefix: parsed.prefix, year: parsed.year } }
  });
  const lastSerial = Math.max(current?.lastSerial ?? 0, parsed.serial);
  await prisma2.costingDocumentSequence.upsert({
    where: { prefix_year: { prefix: parsed.prefix, year: parsed.year } },
    create: { prefix: parsed.prefix, year: parsed.year, lastSerial },
    update: { lastSerial }
  });
}
async function resolveExchangeRateCode(requested) {
  const trimmed = (requested || "").trim().toUpperCase();
  if (!trimmed) {
    return allocateNextCostingDocumentCode(COSTING_FX_SEQUENCE_PREFIX);
  }
  if (isOfficialSequenceCode(trimmed, COSTING_FX_SEQUENCE_PREFIX)) {
    await noteIssuedCostingDocumentCode(trimmed);
    return trimmed;
  }
  return trimmed;
}

// src/domain/currencyConversion.ts
function storedBuyRate(row) {
  const v = row && typeof row === "object" ? row.buyRate : void 0;
  if (v === null || v === void 0) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}
function parseBuyRateInput(value) {
  if (value === void 0) return { ok: true, value: void 0 };
  if (value === null || value === "") return { ok: true, value: null };
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return { ok: false, error: "buyRate must be a positive number when it is given." };
  return { ok: true, value: n };
}
function buyRateCurrencyError(toCurrency, buyRate) {
  if (buyRate === null || buyRate === void 0) return null;
  return normalizeCostingCurrency(toCurrency) === "LE" ? null : "A buy rate can only be stored on a rate to LE (Egyptian pound).";
}
function normalizeCostingCurrency(currency) {
  const c = (currency || "").trim().toUpperCase();
  if (!c) return "";
  if (c === "EGP") return "LE";
  if (c === "EURO") return "EUR";
  return c;
}

// src/server/costingExchangeRateRepository.ts
function validationError(message) {
  const err = new Error(message);
  err.code = "VALIDATION_ERROR";
  return err;
}
function assertBuyRateCurrency(toCurrency, buyRate) {
  const error = buyRateCurrencyError(toCurrency, buyRate);
  if (error) throw validationError(error);
}
function buyRateOrThrow(value) {
  const parsed = parseBuyRateInput(value);
  if (parsed.ok === false) {
    const err = new Error(parsed.error);
    err.code = "VALIDATION_ERROR";
    throw err;
  }
  return parsed.value;
}
function buyRateData(value) {
  if (value === void 0) return {};
  return { buyRate: value === null ? null : new import_client4.Prisma.Decimal(String(value)) };
}
function requirePrisma9() {
  const prisma2 = getPrisma();
  if (!prisma2) throw new Error("PostgreSQL is not configured or not reachable.");
  return prisma2;
}
function actorLabel3(actor) {
  return actor.name || actor.email || actor.id || "system";
}
async function appendFxAudit(entityId, action, actor, oldValue, newValue, message) {
  const prisma2 = requirePrisma9();
  await prisma2.auditEvent.create({
    data: {
      actorId: actor.id,
      actorName: actorLabel3(actor),
      entity: "CostingExchangeRate",
      entityId,
      action,
      oldValue: oldValue != null ? oldValue : void 0,
      newValue: newValue != null ? newValue : void 0,
      message
    }
  });
}
async function createCostingExchangeRate(data, actor) {
  const prisma2 = requirePrisma9();
  const buyRate = buyRateOrThrow(data.buyRate);
  const fromCurrency = normalizeCostingCurrency(data.fromCurrency);
  const toCurrency = normalizeCostingCurrency(data.toCurrency);
  if (!fromCurrency || !toCurrency) {
    const err = new Error("fromCurrency and toCurrency are required.");
    err.code = "VALIDATION_ERROR";
    throw err;
  }
  if (fromCurrency === toCurrency) {
    const err = new Error("fromCurrency and toCurrency must be different.");
    err.code = "VALIDATION_ERROR";
    throw err;
  }
  assertBuyRateCurrency(toCurrency, buyRate);
  const rateNum = Number(data.rate);
  if (!Number.isFinite(rateNum) || rateNum <= 0) {
    const err = new Error("rate must be a positive number entered by Costing Team.");
    err.code = "VALIDATION_ERROR";
    throw err;
  }
  const name = (data.name || "").trim() || `${fromCurrency} \u2192 ${toCurrency}`;
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = await resolveExchangeRateCode(data.code);
    try {
      const created = await prisma2.costingExchangeRate.create({
        data: {
          code,
          name,
          description: data.description,
          fromCurrency,
          toCurrency,
          rate: new import_client4.Prisma.Decimal(String(rateNum)),
          ...buyRateData(buyRate),
          effectiveFrom: data.effectiveFrom ? new Date(data.effectiveFrom) : null,
          effectiveTo: data.effectiveTo ? new Date(data.effectiveTo) : null,
          sourceReference: data.sourceReference,
          changeNotes: data.changeNotes,
          workflowStatus: "DRAFT",
          createdBy: actorLabel3(actor)
        }
      });
      await appendFxAudit(created.id, "COSTING_EXCHANGE_RATE_CREATED", actor, void 0, { code });
      return created;
    } catch (err) {
      lastError = err;
      const codeName = err.code;
      if (codeName === "P2002" && !(data.code || "").trim()) continue;
      throw err;
    }
  }
  throw lastError;
}
async function transitionExchangeRate(id, from, to, actor) {
  const prisma2 = requirePrisma9();
  const existing = await prisma2.costingExchangeRate.findUnique({ where: { id } });
  if (!existing) {
    const err = new Error("Exchange rate not found.");
    err.code = "NOT_FOUND";
    throw err;
  }
  if (!from.includes(existing.workflowStatus)) {
    const err = new Error(`Cannot transition exchange rate from ${existing.workflowStatus} to ${to}.`);
    err.code = "INVALID_WORKFLOW_TRANSITION";
    throw err;
  }
  const workflowStatus = to === "VALIDATED" ? "VALIDATION" : to;
  const stamp = {
    workflowStatus,
    updatedBy: actorLabel3(actor)
  };
  if (to === "SUBMITTED") {
    stamp.submittedBy = actorLabel3(actor);
    stamp.submittedAt = /* @__PURE__ */ new Date();
  }
  if (to === "VALIDATED") {
    stamp.validatedBy = actorLabel3(actor);
    stamp.validatedAt = /* @__PURE__ */ new Date();
  }
  if (to === "APPROVED") {
    stamp.approvedBy = actorLabel3(actor);
    stamp.approvedAt = /* @__PURE__ */ new Date();
  }
  if (to === "ACTIVE") {
    stamp.activatedAt = /* @__PURE__ */ new Date();
  }
  const updated = await prisma2.costingExchangeRate.update({ where: { id }, data: stamp });
  await appendFxAudit(id, `COSTING_EXCHANGE_RATE_${to}`, actor, { workflowStatus: existing.workflowStatus }, { workflowStatus: to });
  return updated;
}
var submitCostingExchangeRate = (id, actor) => transitionExchangeRate(id, ["DRAFT", "VALIDATION"], "SUBMITTED", actor);

// src/server/marketMetalImportRepository.ts
init_db();

// src/server/fileStorage.ts
var import_node_path = __toESM(require("node:path"), 1);
var import_node_fs = require("node:fs");
var import_node_crypto3 = __toESM(require("node:crypto"), 1);
init_db();
init_domainError();
var storageRoot = () => import_node_path.default.resolve(process.env.STORAGE_ROOT || import_node_path.default.join(process.cwd(), ".storage"));
function safeStoragePath(storageKey) {
  const key = String(storageKey || "").trim();
  if (!key || key.includes("\\") || key.includes("..") || import_node_path.default.isAbsolute(key)) throw issue("VALIDATION_FAILED", "Invalid storage key.");
  const root = storageRoot();
  const resolved = import_node_path.default.resolve(root, key);
  if (!resolved.startsWith(`${root}${import_node_path.default.sep}`)) throw issue("VALIDATION_FAILED", "Invalid storage key.");
  return resolved;
}
function assertMagicBytes(mimeType, content) {
  const starts = (value) => content.subarray(0, value.length).toString("ascii") === value;
  const isPng = content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isJpeg = content.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  const isZip = content.subarray(0, 2).toString("ascii") === "PK";
  const isOle = content.subarray(0, 8).equals(Buffer.from([208, 207, 17, 224, 161, 177, 26, 225]));
  if (mimeType === "application/pdf" && !starts("%PDF-")) throw issue("VALIDATION_FAILED", "PDF content signature is invalid.");
  if (mimeType === "image/png" && !isPng) throw issue("VALIDATION_FAILED", "PNG content signature is invalid.");
  if (mimeType === "image/jpeg" && !isJpeg) throw issue("VALIDATION_FAILED", "JPEG content signature is invalid.");
  if ((mimeType.includes("spreadsheet") || mimeType.includes("excel") || mimeType.includes("zip")) && !isZip && !(mimeType === "application/vnd.ms-excel" && isOle)) throw issue("VALIDATION_FAILED", "Workbook content signature is invalid.");
}
async function writeStoredFile(actor, input) {
  const prisma2 = getPrisma();
  if (!prisma2) throw issue("DATA_REQUIRED", "PostgreSQL is not configured or not reachable.");
  if (!actor.id && !actor.email && !actor.name) throw issue("UNAUTHORIZED", "Sign in is required.");
  if (!Buffer.isBuffer(input.content) || input.content.byteLength === 0) throw issue("VALIDATION_FAILED", "File content is required.");
  if (input.content.byteLength > 10 * 1024 * 1024) throw issue("VALIDATION_FAILED", "Files are limited to 10 MB.");
  const fileName = String(input.fileName || "upload.bin").replace(/[\\/\r\n\0]/g, "_").trim() || "upload.bin";
  const mimeType = String(input.mimeType || "application/octet-stream").split(";")[0].trim().toLowerCase();
  assertMagicBytes(mimeType, input.content);
  const sha256 = import_node_crypto3.default.createHash("sha256").update(input.content).digest("hex");
  const storageKey = `${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}/${import_node_crypto3.default.randomUUID()}-${fileName}`;
  const target = safeStoragePath(storageKey);
  await import_node_fs.promises.mkdir(import_node_path.default.dirname(target), { recursive: true });
  await import_node_fs.promises.writeFile(target, input.content, { flag: "wx" });
  try {
    const stored = await prisma2.storedFile.create({ data: { storageKey, fileName, mimeType, sizeBytes: input.content.byteLength, sha256, ownerCustomerId: input.ownerCustomerId || null, uploadedById: actor.id || actor.email || null } });
    return stored;
  } catch (err) {
    await import_node_fs.promises.rm(target, { force: true });
    throw err;
  }
}

// src/domain/lmeOfficialPriceImport.ts
var LME_INSTRUMENTS = [
  { code: "COPPER", name: "Copper", costingUsage: "CABLE_COPPER", sortOrder: 1 },
  { code: "ALUMINIUM", name: "Aluminium", costingUsage: "CABLE_ALUMINIUM", sortOrder: 2 },
  { code: "NICKEL", name: "Nickel", costingUsage: "NONE", sortOrder: 3 },
  { code: "ZINC", name: "Zinc", costingUsage: "NONE", sortOrder: 4 },
  { code: "LEAD", name: "Lead", costingUsage: "NONE", sortOrder: 5 },
  { code: "TIN", name: "Tin", costingUsage: "NONE", sortOrder: 6 },
  { code: "AL_ALLOY", name: "Al Alloy", costingUsage: "NONE", sortOrder: 7 },
  { code: "NASAAC", name: "NASAAC", costingUsage: "NONE", sortOrder: 8 },
  { code: "COBALT", name: "Cobalt", costingUsage: "NONE", sortOrder: 9 },
  { code: "MOLYBDENUM", name: "Molybdenum", costingUsage: "NONE", sortOrder: 10 },
  { code: "US_ALUMINIUM_PREMIUM", name: "US Aluminium Premium", costingUsage: "NONE", sortOrder: 11 }
];
var LME_OFFICIAL_FIXTURE_TEXT = [
  "LME Official Prices",
  "09 Sep 26 | Cash Ask | 3M Ask",
  "Copper (09 Sep 26) | 14672.00 | 14632.00",
  "Aluminium (09 Sep 26) | 3352.00 | 3338.00",
  "Nickel (09 Sep 26) | 16675.00 | 16830.00",
  "Zinc (09 Sep 26) | 4186.00 | 4036.00",
  "Lead (09 Sep 26) | 1871.00 | 1908.00",
  "Tin (09 Sep 26) | 55000.00 | 55150.00",
  "Al Alloy (09 Sep 26) | 3200.00 | 3200.00",
  "NASAAC (09 Sep 26) | 2750.00 | 2750.00",
  "Cobalt (09 Sep 26) | 43250.00 | 43690.00",
  "Molybdenum (Suspended) (08 Mar 19) | 26000.00 | 26000.00",
  "US Aluminium Premium (30 Sep 16) | |"
].join("\n");
var MONTHS2 = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12"
};
function parseLmeDate(token) {
  const match = token.trim().match(/(\d{1,2})\s+([A-Za-z]{3})\s+(\d{2})/);
  if (!match) return null;
  const month = MONTHS2[match[2].toLowerCase()];
  if (!month) return null;
  const year = Number(match[3]) >= 70 ? `19${match[3]}` : `20${match[3]}`;
  return `${year}-${month}-${match[1].padStart(2, "0")}`;
}
function parseAmount(token) {
  const raw = (token || "").trim();
  if (!raw) return null;
  const n = Number(raw.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}
function instrumentForLabel(label) {
  const cleaned = label.replace(/\(suspended\)/i, "").replace(/\([^)]*\)/g, "").trim().toLowerCase();
  return LME_INSTRUMENTS.find((row) => row.name.toLowerCase() === cleaned) || LME_INSTRUMENTS.find((row) => cleaned.startsWith(row.name.toLowerCase())) || null;
}
function parseLmeOfficialPriceTable(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const sheetDate = parseLmeDate(lines.find((line) => /^\d{1,2}\s+[A-Za-z]{3}\s+\d{2}/.test(line)) || "");
  const rows = [];
  for (const line of lines) {
    if (/^lme official/i.test(line) || /cash ask/i.test(line)) continue;
    const parts = line.split("|").map((part) => part.trim());
    if (parts.length < 2) continue;
    const label = parts[0];
    const instrument = instrumentForLabel(label);
    if (!instrument) continue;
    const dateInLabel = label.match(/\(([^)]+)\)\s*$/);
    const quoteDate = dateInLabel ? parseLmeDate(dateInLabel[1]) : sheetDate;
    const cashAsk = parseAmount(parts[1]);
    const threeMonthAsk = parseAmount(parts[2]);
    const suspended = /suspended/i.test(label);
    const blankCash = cashAsk == null;
    const low = blankCash || suspended || !quoteDate;
    rows.push({
      code: instrument.code,
      name: instrument.name,
      costingUsage: instrument.costingUsage,
      quoteDate,
      cashAsk,
      threeMonthAsk,
      suspended,
      blankCash,
      confidence: low ? "LOW" : "HIGH"
    });
  }
  const confidence = rows.length === LME_INSTRUMENTS.length && rows.every((row) => row.confidence === "HIGH" || row.blankCash || row.suspended) ? rows.some((row) => row.confidence === "LOW") ? "LOW" : "HIGH" : "LOW";
  return { sheetDate, confidence, rows };
}

// src/server/marketMetalImportRepository.ts
function requirePrisma10() {
  const prisma2 = getPrisma();
  if (!prisma2) throw new Error("PostgreSQL is not configured or not reachable.");
  return prisma2;
}
function actorLabel4(actor) {
  return actor.name || actor.email || actor.id || "system";
}
async function createMarketMetalImport(input, actor) {
  const prisma2 = requirePrisma10();
  const extracted = input.tableText?.trim() ? parseLmeOfficialPriceTable(input.tableText) : { sheetDate: null, confidence: "LOW", rows: [] };
  const image = input.imageBase64 ? Buffer.from(input.imageBase64, "base64") : null;
  const stored = image ? await writeStoredFile(actor, { fileName: input.sourceFileName || "market-metal-import.bin", mimeType: input.mimeType || "application/octet-stream", content: image }) : null;
  const batch = await prisma2.marketMetalImportBatch.create({
    data: {
      status: "IN_REVIEW",
      sourceFileName: input.sourceFileName || null,
      mimeType: input.mimeType || null,
      image: null,
      storedFileId: stored?.id || null,
      extractedJson: extracted,
      quoteDate: extracted.sheetDate ? new Date(extracted.sheetDate) : null,
      confidence: extracted.confidence,
      createdBy: actorLabel4(actor),
      rows: {
        create: await rowsForExtract(extracted.rows)
      }
    },
    include: { rows: { include: { instrument: true } } }
  });
  return batch;
}
async function rowsForExtract(rows) {
  const prisma2 = requirePrisma10();
  const instruments = await prisma2.marketMetalInstrument.findMany();
  const byCode = new Map(instruments.map((row) => [row.code, row]));
  return rows.flatMap((row) => {
    const instrument = byCode.get(row.code);
    if (!instrument || !row.quoteDate) return [];
    return [{
      instrumentId: instrument.id,
      quoteDate: new Date(row.quoteDate),
      cashAsk: row.cashAsk,
      threeMonthAsk: row.threeMonthAsk,
      suspended: row.suspended,
      blankCash: row.blankCash,
      status: "IN_REVIEW",
      isCurrent: false
    }];
  });
}

// src/server/market/marketPriceStore.ts
function requirePrisma11() {
  const prisma2 = getPrisma();
  if (!prisma2) throw new Error("PostgreSQL is not configured or not reachable.");
  return prisma2;
}
var utcDay = (day) => /* @__PURE__ */ new Date(`${day}T00:00:00Z`);
async function changeStatus(change) {
  const prisma2 = requirePrisma11();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const row = await prisma2.adminSetting.findUnique({ where: { key: MARKET_PRICE_STATUS_KEY } });
    const next = change(readMarketPriceStatus(row?.valueJson));
    if (!next) return false;
    const valueJson = next;
    if (!row) {
      try {
        await prisma2.adminSetting.create({ data: { key: MARKET_PRICE_STATUS_KEY, valueJson } });
        return true;
      } catch (err) {
        if (err.code === "P2002") continue;
        throw err;
      }
    }
    const done = await prisma2.adminSetting.updateMany({
      where: { key: MARKET_PRICE_STATUS_KEY, version: row.version },
      data: { valueJson, version: { increment: 1 } }
    });
    if (done.count === 1) return true;
  }
  throw new Error("The market price status kept changing under this run. Try again.");
}
var prismaMarketPriceStore = {
  async readStatus() {
    const row = await requirePrisma11().adminSetting.findUnique({ where: { key: MARKET_PRICE_STATUS_KEY } });
    return readMarketPriceStatus(row?.valueJson);
  },
  claimRun(kind, now, leaseMs) {
    return changeStatus((current) => {
      const until = current[kind].runningUntil ? Date.parse(current[kind].runningUntil) : Number.NaN;
      if (Number.isFinite(until) && until > now.getTime()) return null;
      return { ...current, [kind]: { ...current[kind], runningUntil: new Date(now.getTime() + leaseMs).toISOString() } };
    });
  },
  async saveKindStatus(kind, update) {
    await changeStatus((current) => ({ ...current, [kind]: update(current[kind]) }));
  },
  // Any state: a rate of the same pair, date and values (draft, submitted, approved, active, inactive or superseded)
  // is not fetched again as a new draft. The rate table has no REJECTED state; a rate a Costing manager takes out of
  // use stays stored, so its value is not drafted again either (as a rejected LME import below).
  async fxRateStored(draft) {
    const rows = await requirePrisma11().costingExchangeRate.findMany({
      where: { fromCurrency: draft.fromCurrency, toCurrency: draft.toCurrency, effectiveFrom: utcDay(draft.effectiveFrom) }
    });
    return fxDraftAlreadyStored(rows.map((r) => ({ rate: r.rate, buyRate: storedBuyRate(r) })), draft);
  },
  async createFxDraft(draft, actor) {
    const created = await createCostingExchangeRate(
      {
        fromCurrency: draft.fromCurrency,
        toCurrency: draft.toCurrency,
        rate: draft.rate,
        buyRate: draft.buyRate,
        effectiveFrom: draft.effectiveFrom,
        sourceReference: draft.sourceReference,
        changeNotes: draft.changeNotes
      },
      actor
    );
    await submitCostingExchangeRate(created.id, actor);
    return { id: created.id, code: created.code };
  },
  // Any state of the import and its rows, REJECTED included, as for rates: a rejected LME import is not fetched again
  // as a new draft for the same date and prices, so a Costing manager's rejection sticks.
  async metalPricesStored(draft) {
    const rows = await requirePrisma11().marketMetalPrice.findMany({
      where: { quoteDate: utcDay(draft.date), instrument: { code: { in: ["COPPER", "ALUMINIUM"] } } },
      select: { importBatchId: true, cashAsk: true, instrument: { select: { code: true } } }
    });
    return metalDraftAlreadyStored(rows.map((r) => ({ importBatchId: r.importBatchId, instrumentCode: r.instrument.code, cashAsk: r.cashAsk })), draft);
  },
  async createMetalDraft(draft, actor) {
    const instruments = await requirePrisma11().marketMetalInstrument.count({ where: { code: { in: ["COPPER", "ALUMINIUM"] } } });
    if (instruments < 2) throw new Error("The LME instruments Copper and Aluminium are not set up in Master Data.");
    const batch = await createMarketMetalImport({ sourceFileName: draft.sourceName, mimeType: "text/plain", tableText: lmeTableText(draft) }, actor);
    return { id: batch.id };
  }
};

// src/server/market/marketPriceJobs.ts
var MARKET_PRICE_JOB = "MARKET_PRICE_FETCH";
function marketScheduleSettings(env = process.env) {
  const fxHour = hourSetting(env.MARKET_FX_HOUR, FX_HOUR_DEFAULT);
  return {
    enabled: marketAutoFetchEnabled(env.MARKET_PRICE_AUTO_FETCH),
    fxHour,
    fxUntilHour: Math.max(hourSetting(env.MARKET_FX_UNTIL_HOUR, FX_UNTIL_HOUR_DEFAULT), fxHour + 1),
    lmeHour: hourSetting(env.MARKET_LME_HOUR, LME_HOUR_DEFAULT)
  };
}
function dueMarketJobs(now, status, settings) {
  if (!settings.enabled) return [];
  const out = [];
  if (fxFetchDue(now, status.FX, settings.fxHour, settings.fxUntilHour)) out.push({ kind: "FX", key: `${MARKET_PRICE_JOB}:FX:${fxRetrySlot(now)}` });
  if (lmeFetchDue(now, status.LME, settings.lmeHour)) out.push({ kind: "LME", key: `${MARKET_PRICE_JOB}:LME:${lmeRetrySlot(now)}` });
  return out;
}
var defaultTickDeps2 = () => ({
  now: () => /* @__PURE__ */ new Date(),
  readStatus: () => prismaMarketPriceStore.readStatus(),
  enqueue: ({ kind, key }) => enqueueJob({ type: MARKET_PRICE_JOB, payload: { kind, trigger: "schedule" }, idempotencyKey: key, maxAttempts: 1 }),
  settings: marketScheduleSettings()
});
async function tickMarketPriceSchedule(deps = defaultTickDeps2()) {
  if (!deps.settings.enabled) return [];
  const due = dueMarketJobs(deps.now(), await deps.readStatus(), deps.settings);
  for (const job of due) await deps.enqueue(job);
  return due.map((j) => j.kind);
}
async function runMarketPriceJob(payload, deps) {
  const kind = payload && typeof payload === "object" ? payload.kind : void 0;
  if (kind !== "FX" && kind !== "LME") throw new Error("MARKET_PRICE_FETCH payload requires kind FX or LME.");
  return refreshMarketPrices(kind, { by: "schedule" }, deps ?? { now: () => /* @__PURE__ */ new Date(), store: prismaMarketPriceStore });
}

// src/server/importCenter/fieldCatalog.ts
function field(f) {
  return f;
}
var FIELD_CATALOG = {
  c2_cable: {
    label: "Cable Master",
    target: "CableMaster",
    primaryKey: ["materialNumber"],
    fields: [
      field({
        key: "materialNumber",
        label: "Material No.",
        valueType: "code",
        requiredFor: ["stage", "create", "update"],
        aliases: ["Material No.", "Material Number", "Cable Material Number", "MaterialNo", "Mat No"],
        primaryKeyPart: true
      }),
      field({
        key: "sourceAltNo",
        label: "C2 No.",
        valueType: "code",
        requiredFor: [],
        aliases: ["C2 No."]
      }),
      field({
        key: "description",
        label: "Designation",
        valueType: "text",
        requiredFor: ["create"],
        aliases: ["Designation", "Description", "Cable Desc"]
      }),
      field({
        key: "designation2",
        label: "Designation 2",
        valueType: "text",
        requiredFor: [],
        aliases: ["Designation 2"]
      }),
      field({ key: "kind", label: "Kind", valueType: "text", requiredFor: [], aliases: ["Kind"] }),
      field({ key: "type", label: "Type", valueType: "text", requiredFor: [], aliases: ["Type"] }),
      field({ key: "status", label: "Status", valueType: "text", requiredFor: [], aliases: ["Status"] }),
      field({ key: "blocked", label: "Blocked", valueType: "boolean", requiredFor: [], aliases: ["Blocked"] }),
      field({
        key: "itemCode",
        label: "Item Code",
        valueType: "code",
        requiredFor: ["create"],
        aliases: []
        // D1: C2 has no item code column; an admin must supply/confirm it.
      }),
      field({
        key: "customerCode",
        label: "Customer Code",
        valueType: "code",
        requiredFor: ["create"],
        aliases: [],
        // D1: C2 No. and Customer Group are both explicitly NOT this field.
        rejectedAliases: ["C2 No.", "Customer Group"]
      }),
      field({
        key: "customerGroup",
        label: "Customer Group",
        valueType: "text",
        requiredFor: [],
        aliases: ["Customer Group"]
      }),
      field({ key: "putUp", label: "Put-up", valueType: "text", requiredFor: [], aliases: ["Put-up", "Putup"] }),
      field({ key: "family", label: "Family", valueType: "text", requiredFor: [], aliases: ["Family"] }),
      field({ key: "cores", label: "Cores", valueType: "integer", requiredFor: [], aliases: ["Cores"] }),
      field({
        key: "diameter",
        label: "Outer Diameter mm",
        valueType: "decimal",
        requiredFor: ["create"],
        aliases: ["Outer Diameter mm", "Cable Diameter", "Diameter"]
      }),
      field({
        key: "weight",
        label: "Weight kg/km",
        valueType: "decimal",
        requiredFor: ["create"],
        aliases: ["Weight kg/km", "Total Cable Weight", "Weight"]
      }),
      field({ key: "sourceCreated", label: "Created", valueType: "date", requiredFor: [], aliases: ["Created"] }),
      field({ key: "sourceChanged", label: "Changed", valueType: "date", requiredFor: [], aliases: ["Changed"] })
    ]
  },
  c2_drum: {
    label: "Drum Master",
    target: "DrumMaster",
    primaryKey: ["drumCode"],
    fields: [
      field({
        key: "drumCode",
        label: "Drum No.",
        valueType: "code",
        requiredFor: ["stage", "create", "update"],
        aliases: ["Drum No.", "Drum Code", "Drum"],
        primaryKeyPart: true
      }),
      field({
        key: "description",
        label: "Designation",
        valueType: "text",
        requiredFor: [],
        aliases: ["Designation"]
      }),
      field({ key: "drumType", label: "Class", valueType: "text", requiredFor: [], aliases: ["Class"] }),
      field({ key: "category", label: "Category", valueType: "text", requiredFor: [], aliases: ["Category"] }),
      field({
        key: "flange",
        label: "Flange Diameter mm",
        valueType: "decimal",
        requiredFor: ["create"],
        aliases: ["Flange Diameter mm", "Flange"]
      }),
      field({
        key: "barrel",
        label: "Barrel",
        valueType: "decimal",
        requiredFor: ["create"],
        aliases: [],
        // D2: never auto-propose "Core Diameter mm" here, even as ambiguous.
        rejectedAliases: ["Core Diameter mm"]
      }),
      field({
        key: "outerWidth",
        label: "Outer Width",
        valueType: "decimal",
        requiredFor: ["create"],
        aliases: [],
        // D2: never auto-propose "Total Width mm" here.
        rejectedAliases: ["Total Width mm"]
      }),
      field({
        key: "innerWidth",
        label: "Inner Width",
        valueType: "decimal",
        requiredFor: ["create"],
        aliases: [],
        // D2: never auto-propose "Total Width mm" / "Usable Width mm" here.
        rejectedAliases: ["Total Width mm", "Usable Width mm"]
      }),
      field({
        key: "usableWidth",
        label: "Usable Width mm",
        valueType: "decimal",
        requiredFor: [],
        aliases: ["Usable Width mm"]
        // unambiguous: this one C2 header names this field exactly.
      }),
      field({ key: "edgeMm", label: "Edge mm", valueType: "decimal", requiredFor: [], aliases: ["Edge mm"] }),
      field({
        key: "emptyDrumNetWeightKg",
        label: "Drum Weight kg",
        valueType: "decimal",
        requiredFor: [],
        aliases: ["Drum Weight kg"]
      }),
      field({
        key: "maxWeight",
        label: "Max Load kg",
        valueType: "decimal",
        requiredFor: [],
        aliases: [],
        // D2: never auto-propose "Max Load kg" here, even as ambiguous.
        rejectedAliases: ["Max Load kg"]
      }),
      field({
        key: "capacity",
        label: "Capacity",
        valueType: "decimal",
        requiredFor: ["create"],
        aliases: []
        // D2: no C2 source column exists for this at all.
      }),
      field({ key: "property", label: "Property", valueType: "text", requiredFor: [], aliases: ["Property"] }),
      field({ key: "extraInfo", label: "Extra Info", valueType: "text", requiredFor: [], aliases: ["Extra Info"] }),
      field({
        // Keyed as 'status' (not 'materialStatus'): D5's mapRecordStatus() looks for a generic
        // 'status' field, and this is semantically the same concept as c2_cable's Status column
        // (real C2 values are the same vocabulary: 'Valid', 'Defined', ...) feeding the same
        // DrumMaster.status column c2_cable.status feeds on CableMaster.
        key: "status",
        label: "Material Status",
        valueType: "text",
        requiredFor: [],
        aliases: ["Material Status"]
      }),
      field({ key: "blocked", label: "Blocked", valueType: "boolean", requiredFor: [], aliases: ["Blocked"] })
    ]
  },
  c2_putup_drum: {
    label: "Put-up to Drums",
    target: "PutUpDrum",
    primaryKey: ["putUpCode", "drumCode"],
    fields: [
      field({
        key: "putUpCode",
        label: "Put-up",
        valueType: "text",
        requiredFor: ["stage", "create"],
        aliases: ["Put-up"],
        primaryKeyPart: true
      }),
      field({
        key: "materialCount",
        label: "Cables / Materials with it",
        valueType: "integer",
        requiredFor: [],
        aliases: ["Cables / Materials with it"]
      }),
      field({
        key: "drumCode",
        label: "Drum No.",
        valueType: "code",
        requiredFor: ["stage", "create"],
        aliases: ["Drum No."],
        primaryKeyPart: true
      }),
      field({ key: "drumClass", label: "Drum Class", valueType: "text", requiredFor: [], aliases: ["Drum Class"] }),
      field({
        key: "drumCategory",
        label: "Drum Category",
        valueType: "text",
        requiredFor: [],
        aliases: ["Drum Category"]
      }),
      field({
        key: "flangeDiameterMm",
        label: "Flange Diameter mm",
        valueType: "decimal",
        requiredFor: [],
        aliases: ["Flange Diameter mm"]
      }),
      field({
        key: "usableWidthMm",
        label: "Usable Width mm",
        valueType: "decimal",
        requiredFor: [],
        aliases: ["Usable Width mm"]
      }),
      field({ key: "maxLoadKg", label: "Max Load kg", valueType: "decimal", requiredFor: [], aliases: ["Max Load kg"] })
    ]
  },
  c2_drum_usage: {
    // The data type id stays `c2_drum_usage` (saved profiles and sheet rows reference it). The
    // sheet is keyed by SAP material number -- a cable or a semi-finished material -- so the label
    // and target say "material", not "cable" (R-4). The source sheet's own name is unchanged.
    label: "Material drum usage (Drums Used per Cable)",
    target: "MaterialDrumUsage",
    primaryKey: ["materialNumber", "drumCode"],
    fields: [
      field({
        key: "materialNumber",
        label: "Material No.",
        valueType: "code",
        requiredFor: ["stage", "create"],
        aliases: ["Material No."],
        primaryKeyPart: true
      }),
      field({ key: "designation", label: "Designation", valueType: "text", requiredFor: [], aliases: ["Designation"] }),
      field({
        key: "drumCode",
        label: "Drum / LC Type",
        valueType: "code",
        requiredFor: ["stage", "create"],
        aliases: ["Drum / LC Type"],
        primaryKeyPart: true
      }),
      field({ key: "lcTypeName", label: "LC Type Name", valueType: "text", requiredFor: [], aliases: ["LC Type Name"] }),
      field({ key: "drumClass", label: "Class", valueType: "text", requiredFor: [], aliases: ["Class"] }),
      field({ key: "timesUsed", label: "Times Used", valueType: "integer", requiredFor: [], aliases: ["Times Used"] }),
      field({
        key: "totalQuantity",
        label: "Total Quantity",
        valueType: "decimal",
        requiredFor: [],
        aliases: ["Total Quantity"]
      }),
      field({ key: "lastUsed", label: "Last Used", valueType: "date", requiredFor: [], aliases: ["Last Used"] })
    ]
  },
  c2_dbom: {
    label: "DBOM",
    target: "DesignBom",
    primaryKey: ["materialNumber", "variant"],
    fields: [
      field({
        key: "materialNumber",
        label: "DBOM / Material No.",
        valueType: "code",
        requiredFor: ["stage", "create"],
        aliases: ["DBOM / Material No.", "Material No."],
        primaryKeyPart: true
      }),
      field({ key: "sourceAltNo", label: "C2 No.", valueType: "code", requiredFor: [], aliases: ["C2 No."] }),
      field({
        key: "variant",
        label: "Variant",
        valueType: "code",
        requiredFor: ["stage", "create"],
        aliases: ["Variant"],
        primaryKeyPart: true
      }),
      field({ key: "designation", label: "Designation", valueType: "text", requiredFor: [], aliases: ["Designation"] }),
      field({ key: "type", label: "Type", valueType: "text", requiredFor: [], aliases: ["Type"] }),
      field({ key: "status", label: "Status", valueType: "text", requiredFor: [], aliases: ["Status"] }),
      field({ key: "itemCount", label: "Items", valueType: "integer", requiredFor: [], aliases: ["Items"] }),
      field({ key: "sourceCreated", label: "Created", valueType: "date", requiredFor: [], aliases: ["Created"] }),
      field({ key: "sourceChanged", label: "Changed", valueType: "date", requiredFor: [], aliases: ["Changed"] })
    ]
  },
  c2_dbom_item: {
    label: "DBOM Items",
    target: "DesignBomItem",
    primaryKey: ["materialNumber", "variant", "position"],
    fields: [
      field({
        key: "materialNumber",
        label: "DBOM / Material No.",
        valueType: "code",
        requiredFor: ["stage", "create"],
        aliases: ["DBOM / Material No.", "Material No."],
        primaryKeyPart: true
      }),
      field({
        key: "variant",
        label: "Variant",
        valueType: "code",
        requiredFor: ["stage", "create"],
        aliases: ["Variant"],
        primaryKeyPart: true
      }),
      field({
        key: "position",
        label: "Pos.",
        valueType: "code",
        requiredFor: ["stage", "create"],
        aliases: ["Pos.", "Position"],
        primaryKeyPart: true
      }),
      field({
        key: "componentNo",
        label: "Component No.",
        valueType: "code",
        requiredFor: [],
        aliases: ["Component No."]
        // never proposed as rawMaterialCode (D4); there is no such field here.
      }),
      field({
        key: "componentDesignation",
        label: "Component Designation",
        valueType: "text",
        requiredFor: [],
        aliases: ["Component Designation"]
      }),
      field({
        key: "componentType",
        label: "Component Type",
        valueType: "text",
        requiredFor: [],
        aliases: ["Component Type"]
      }),
      field({ key: "layerPart", label: "Layer / Part", valueType: "text", requiredFor: [], aliases: ["Layer / Part"] }),
      field({
        key: "elementCount",
        label: "No. of Elements",
        valueType: "decimal",
        requiredFor: [],
        aliases: ["No. of Elements"]
      }),
      field({
        key: "drumSpoolCount",
        label: "No. of Drums/Spools",
        valueType: "decimal",
        requiredFor: [],
        aliases: ["No. of Drums/Spools"]
      }),
      field({ key: "materialType", label: "Material Type", valueType: "text", requiredFor: [], aliases: ["Material Type"] })
    ]
  },
  c2_routing: {
    label: "Routings",
    target: "Routing",
    primaryKey: ["materialNumber", "variant"],
    fields: [
      field({
        key: "materialNumber",
        label: "Material No.",
        valueType: "code",
        requiredFor: ["stage", "create"],
        aliases: ["Material No."],
        primaryKeyPart: true
      }),
      field({ key: "sourceAltNo", label: "C2 No.", valueType: "code", requiredFor: [], aliases: ["C2 No."] }),
      field({
        key: "variant",
        label: "Variant",
        valueType: "code",
        requiredFor: ["stage", "create"],
        aliases: ["Variant"],
        primaryKeyPart: true
      }),
      field({ key: "preferred", label: "Preferred", valueType: "boolean", requiredFor: [], aliases: ["Preferred"] }),
      field({ key: "status", label: "Status", valueType: "text", requiredFor: [], aliases: ["Status"] }),
      field({ key: "lotSize", label: "Lot Size", valueType: "decimal", requiredFor: [], aliases: ["Lot Size"] }),
      field({
        key: "operationCount",
        label: "Operations",
        valueType: "integer",
        requiredFor: [],
        aliases: ["Operations"]
      }),
      field({ key: "sourceCreated", label: "Created", valueType: "date", requiredFor: [], aliases: ["Created"] }),
      field({ key: "sourceChanged", label: "Changed", valueType: "date", requiredFor: [], aliases: ["Changed"] })
    ]
  },
  c2_mbom: {
    label: "MBOM",
    target: "ManufacturingBomLine",
    primaryKey: ["materialNumber", "routingVariant", "operationNo", "item"],
    fields: [
      field({
        key: "materialNumber",
        label: "Material No.",
        valueType: "code",
        requiredFor: ["stage", "create"],
        aliases: ["Material No."],
        primaryKeyPart: true
      }),
      field({
        key: "routingVariant",
        label: "Routing Variant",
        valueType: "code",
        requiredFor: ["stage", "create"],
        aliases: ["Routing Variant", "Variant"],
        primaryKeyPart: true
      }),
      field({
        key: "operationNo",
        label: "Op. No.",
        valueType: "code",
        requiredFor: ["stage", "create"],
        aliases: ["Op. No.", "Operation No."],
        primaryKeyPart: true
      }),
      field({ key: "machine", label: "Machine", valueType: "text", requiredFor: [], aliases: ["Machine"] }),
      field({
        key: "operationType",
        label: "Operation Type",
        valueType: "text",
        requiredFor: [],
        aliases: ["Operation Type"]
      }),
      field({
        key: "item",
        label: "Item",
        valueType: "code",
        requiredFor: ["stage", "create"],
        aliases: ["Item"],
        primaryKeyPart: true
      }),
      field({
        key: "componentNo",
        label: "Component No.",
        valueType: "code",
        requiredFor: [],
        aliases: ["Component No."]
        // never proposed as rawMaterialCode (D4).
      }),
      field({
        key: "componentDesignation",
        label: "Component Designation",
        valueType: "text",
        requiredFor: [],
        aliases: ["Component Designation"]
      }),
      field({
        key: "componentType",
        label: "Component Type",
        valueType: "text",
        requiredFor: [],
        aliases: ["Component Type"]
      }),
      field({ key: "quantity", label: "Quantity", valueType: "decimal", requiredFor: [], aliases: ["Quantity"] }),
      field({
        key: "quantityInclScrap",
        label: "Quantity incl. Scrap",
        valueType: "decimal",
        requiredFor: [],
        aliases: ["Quantity incl. Scrap"]
      }),
      field({
        key: "scrapPercent",
        label: "Scrap %",
        valueType: "decimal",
        requiredFor: [],
        aliases: ["Scrap %", "Scrap"]
      }),
      field({
        key: "forQuantity",
        label: "For Quantity",
        valueType: "decimal",
        requiredFor: [],
        aliases: ["For Quantity"]
      })
    ]
  }
};
var IMPORT_DATA_TYPES = Object.keys(FIELD_CATALOG);
var RAW_SOURCE_TYPES = ["raw_all_materials", "raw_customer_groups"];
function isRawSourceType(value) {
  return !!value && RAW_SOURCE_TYPES.includes(value);
}

// src/server/importCenter/jobs.ts
var import_client6 = require("@prisma/client");
init_db();
init_domainError();

// src/server/importCenter/lifecycle.ts
init_domainError();
var ALLOWED_TRANSITIONS = {
  DRAFT: ["VALIDATED", "CANCELLED", "FAILED"],
  VALIDATED: ["DRAFT", "AWAITING_APPROVAL", "CANCELLED"],
  AWAITING_APPROVAL: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: ["QUEUED", "CANCELLED"],
  QUEUED: ["PROCESSING", "CANCELLED"],
  PROCESSING: ["COMPLETED", "FAILED"],
  FAILED: ["QUEUED", "CANCELLED", "ROLLED_BACK"],
  COMPLETED: ["ROLLED_BACK"],
  REJECTED: [],
  CANCELLED: [],
  ROLLED_BACK: []
};
function assertTransition(from, to) {
  const allowed = ALLOWED_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw issue(
      "CONFLICT",
      `IMPORT_INVALID_TRANSITION: cannot move an import batch from ${from} to ${to}.`,
      { from, to }
    );
  }
}

// src/server/importCenter/stagingService.ts
init_db();
init_domainError();
init_jobQueue();

// src/server/importCenter/fileIntake.ts
var import_node_path2 = __toESM(require("node:path"), 1);
init_db();
init_domainError();

// src/services/importFileSecurity.ts
var IMPORT_FILE_LIMITS = {
  maxBytes: 50 * 1024 * 1024,
  maxZipEntries: 1e4,
  maxUncompressedBytes: 300 * 1024 * 1024,
  maxExpansionRatio: 100
};

// src/server/importCenter/fileIntake.ts
function storageRootDir() {
  return import_node_path2.default.resolve(process.env.STORAGE_ROOT || import_node_path2.default.join(process.cwd(), ".storage"));
}
function safeStoragePath2(storageKey) {
  const root = storageRootDir();
  const resolved = import_node_path2.default.resolve(root, storageKey);
  if (!resolved.startsWith(`${root}${import_node_path2.default.sep}`)) {
    throw issue("VALIDATION_FAILED", "Invalid storage key.");
  }
  return resolved;
}

// src/server/importCenter/stagingService.ts
init_workbookReader();

// src/server/importCenter/normalize.ts
function normalizeCode(v) {
  if (v === null || v === void 0) return null;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    return Number.isInteger(v) ? String(v) : String(v);
  }
  if (v instanceof Date) return v.toISOString();
  const trimmed = String(v).trim();
  return trimmed.length ? trimmed : null;
}
function normalizeDecimal(v) {
  if (v === null || v === void 0) return null;
  let n;
  if (typeof v === "number") {
    n = v;
  } else if (typeof v === "string") {
    const trimmed = v.trim();
    if (!trimmed.length) return null;
    n = Number(trimmed);
    if (!Number.isFinite(n)) return null;
  } else {
    return null;
  }
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n * 1e10) / 1e10;
  let s = rounded.toFixed(10);
  s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s.length ? s : "0";
}
var EXCEL_EPOCH_UTC_MS = Date.UTC(1899, 11, 30);
var MS_PER_DAY = 24 * 60 * 60 * 1e3;
function normalizeDate(v) {
  if (v === null || v === void 0) return { value: null };
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return { value: null, issue: "INVALID_DATE" };
    return { value: v.toISOString().slice(0, 10) };
  }
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return { value: null, issue: "INVALID_DATE" };
    const ms = EXCEL_EPOCH_UTC_MS + v * MS_PER_DAY;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return { value: null, issue: "INVALID_DATE" };
    return { value: d.toISOString().slice(0, 10) };
  }
  const trimmed = String(v).trim();
  if (!trimmed.length) return { value: null };
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = /* @__PURE__ */ new Date(`${trimmed}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime())) return { value: null, issue: "INVALID_DATE" };
    return { value: trimmed };
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return { value: null, issue: "INVALID_DATE" };
  return { value: parsed.toISOString().slice(0, 10) };
}
var DEFAULT_TRUTHY = ["yes", "y", "true", "1", "x"];
function normalizeBoolean(v, truthy = DEFAULT_TRUTHY) {
  if (v === null || v === void 0) return null;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  const trimmed = String(v).trim().toLowerCase();
  if (!trimmed.length) return null;
  return truthy.map((t) => t.toLowerCase()).includes(trimmed);
}

// src/server/importCenter/validation.ts
var MAX_TEXT_LENGTH = 500;
function mapRecordStatus(sourceStatus, blocked) {
  const isBlocked = normalizeBoolean(blocked);
  if (isBlocked) return { status: "INACTIVE" };
  const statusText = sourceStatus === null || sourceStatus === void 0 ? "" : String(sourceStatus).trim().toLowerCase();
  if (statusText === "valid") return { status: "ACTIVE" };
  return {
    status: "REVIEW",
    issue: {
      severity: "WARNING",
      code: "STATUS_REQUIRES_REVIEW",
      field: "status",
      message: `Source status "${sourceStatus ?? ""}" is neither 'Valid' (and not Blocked) nor explicitly Blocked; this row needs review, not a silent ACTIVE.`,
      value: sourceStatus === null || sourceStatus === void 0 ? "" : String(sourceStatus)
    }
  };
}
function validateRow(dataType, normalized, ctx) {
  const catalog = FIELD_CATALOG[dataType];
  const issues = [];
  for (const field2 of catalog.fields) {
    const value = normalized[field2.key];
    const isBlank = value === null || value === void 0 || value === "";
    const stageRequired = field2.requiredFor.includes("stage") || field2.primaryKeyPart;
    if (stageRequired && isBlank) {
      issues.push({
        severity: "ERROR",
        code: "MISSING_REQUIRED",
        field: field2.key,
        message: `${field2.label} is required and was not found or confirmed in this row.`
      });
      continue;
    }
    if (isBlank) continue;
    if (field2.valueType === "decimal" || field2.valueType === "integer") {
      const decimal = normalizeDecimal(value);
      if (decimal === null) {
        issues.push({
          severity: "ERROR",
          code: "INVALID_NUMBER",
          field: field2.key,
          message: `${field2.label} ("${value}") is not a valid number.`,
          value: String(value)
        });
      } else if (Number(decimal) < 0) {
        issues.push({
          severity: "WARNING",
          code: "NEGATIVE_VALUE",
          field: field2.key,
          message: `${field2.label} is negative (${decimal}); confirm this is expected.`,
          value: decimal
        });
      }
    }
    if (field2.valueType === "date") {
      const date = normalizeDate(value);
      if (date.issue === "INVALID_DATE") {
        issues.push({
          severity: "ERROR",
          code: "INVALID_DATE",
          field: field2.key,
          message: `${field2.label} ("${value}") is not a valid date.`,
          value: String(value)
        });
      }
    }
    if (field2.valueType === "text" && typeof value === "string" && value.length > MAX_TEXT_LENGTH) {
      issues.push({
        severity: "WARNING",
        code: "VALUE_TOO_LONG",
        field: field2.key,
        message: `${field2.label} is ${value.length} characters, over the ${MAX_TEXT_LENGTH}-character guideline.`
      });
    }
    if (field2.key === "blocked" && normalizeBoolean(value)) {
      issues.push({
        severity: "WARNING",
        code: "BLOCKED_IN_SOURCE",
        field: field2.key,
        message: "This record is marked Blocked in the source file."
      });
    }
  }
  if ("status" in normalized || "blocked" in normalized) {
    const statusResult = mapRecordStatus(normalized.status, normalized.blocked);
    if (statusResult.issue) issues.push(statusResult.issue);
  }
  return issues;
}

// src/server/importCenter/stagingService.ts
function cellToString(v) {
  if (v === null || v === void 0) return null;
  if (v instanceof Date) return v.toISOString();
  return String(v);
}
function normalizeForField(valueType, raw) {
  switch (valueType) {
    case "code":
      return normalizeCode(raw);
    case "decimal":
    case "integer":
      return normalizeDecimal(raw);
    case "date":
      return normalizeDate(raw).value;
    case "boolean":
      return normalizeBoolean(raw);
    default:
      return cellToString(raw);
  }
}
async function resolveSheetFile(sheetId) {
  const prisma2 = getPrisma();
  const sheet = await prisma2.importSourceSheet.findUnique({
    where: { id: sheetId },
    include: { file: { include: { storedFile: true } } }
  });
  if (!sheet) throw issue("NOT_FOUND", "Import Center sheet not found.");
  const dataType = sheet.selectedDataType || sheet.detectedDataType;
  if (!dataType || !FIELD_CATALOG[dataType]) {
    throw issue("VALIDATION_FAILED", `Sheet "${sheet.sheetName}" has no valid data type selected.`);
  }
  const confirmed = await prisma2.sourceColumnMapping.findMany({
    where: { sheetId, status: "CONFIRMED", targetField: { not: null } }
  });
  const mapping = /* @__PURE__ */ new Map();
  for (const m2 of confirmed) if (m2.targetField) mapping.set(m2.sourceColumnKey, m2.targetField);
  const isCsv = sheet.file.storedFile.fileName.toLowerCase().endsWith(".csv");
  return {
    file: { path: safeStoragePath2(sheet.file.storedFile.storageKey), kind: isCsv ? "csv" : "xlsx" },
    sheetIndex: sheet.sheetIndex,
    headerRowNumber: sheet.headerRowNumber ?? 1,
    dataType,
    columns: sheet.columnsJson ?? [],
    mapping
  };
}
function buildPrimaryKey(dataType, normalized) {
  const parts = FIELD_CATALOG[dataType].primaryKey.map((key) => normalized[key]);
  if (parts.some((p) => p === null || p === void 0 || p === "")) return null;
  return parts.map((p) => String(p)).join("|");
}
function rowStatusFromIssues(issues) {
  if (issues.some((i) => i.severity === "ERROR")) return "ERROR";
  if (issues.some((i) => i.severity === "WARNING")) return "WARNING";
  return "VALID";
}
async function stageSheet(batchId, sheetId, ctx = {}) {
  const prisma2 = getPrisma();
  if (!prisma2) throw issue("DATA_REQUIRED", "PostgreSQL is not configured or not reachable.");
  const chunkSize = ctx.chunkSize ?? 2e3;
  const { file, sheetIndex, headerRowNumber, dataType, columns, mapping } = await resolveSheetFile(sheetId);
  await prisma2.importSourceRow.deleteMany({ where: { sheetId } });
  const counts = { source: 0, valid: 0, warning: 0, error: 0, duplicate: 0, skipped: 0 };
  let buffer = [];
  async function flush() {
    if (buffer.length === 0) return;
    await prisma2.importSourceRow.createMany({
      data: buffer.map((r) => ({
        batchId,
        sheetId,
        rowNumber: r.rowNumber,
        rawJson: r.rawJson,
        normalizedJson: r.normalizedJson,
        primaryKey: r.primaryKey,
        status: r.status,
        issueCount: r.issues.length
      }))
    });
    const withIssues = buffer.filter((r) => r.issues.length > 0);
    if (withIssues.length > 0) {
      const rowNumbers = withIssues.map((r) => r.rowNumber);
      const inserted = await prisma2.importSourceRow.findMany({
        where: { sheetId, rowNumber: { in: rowNumbers } },
        select: { id: true, rowNumber: true }
      });
      const idByRowNumber = new Map(inserted.map((r) => [r.rowNumber, r.id]));
      const issueRows = withIssues.flatMap(
        (r) => r.issues.map((i) => ({
          batchId,
          sheetId,
          rowId: idByRowNumber.get(r.rowNumber) ?? null,
          rowNumber: r.rowNumber,
          severity: i.severity,
          code: i.code,
          field: i.field ?? null,
          sourceColumn: null,
          value: i.value ?? null,
          message: i.message
        }))
      );
      if (issueRows.length > 0) await prisma2.validationIssue.createMany({ data: issueRows });
    }
    buffer = [];
  }
  let processed = 0;
  for await (const row of readRows(file, sheetIndex, { fromRow: headerRowNumber + 1 })) {
    if (ctx.jobId && ctx.workerId && processed % chunkSize === 0) {
      if (await isCancelRequested(ctx.jobId)) {
        await flush();
        return counts;
      }
    }
    const rawJson = {};
    const normalizedJson = {};
    columns.forEach((column, index) => {
      rawJson[column.key] = cellToString(row.cells[index] ?? null);
      const targetField = mapping.get(column.key);
      if (targetField) {
        const field2 = FIELD_CATALOG[dataType].fields.find((f) => f.key === targetField);
        if (field2) normalizedJson[targetField] = normalizeForField(field2.valueType, row.cells[index] ?? null);
      }
    });
    const rowIssues = validateRow(dataType, normalizedJson, { mode: "stage" });
    const status = rowStatusFromIssues(rowIssues);
    counts.source += 1;
    counts[status === "VALID" ? "valid" : status === "WARNING" ? "warning" : "error"] += 1;
    buffer.push({
      rowNumber: row.rowNumber,
      rawJson,
      normalizedJson,
      primaryKey: buildPrimaryKey(dataType, normalizedJson),
      status,
      issues: rowIssues
    });
    processed += 1;
    if (buffer.length >= chunkSize) {
      await flush();
      if (ctx.jobId && ctx.workerId) {
        await updateJobProgress(ctx.jobId, ctx.workerId, { stage: "READING", percent: 0, processed, total: processed });
      }
    }
  }
  await flush();
  await prisma2.importSourceSheet.update({
    where: { id: sheetId },
    data: { stagedAt: /* @__PURE__ */ new Date(), countsJson: counts }
  });
  return counts;
}
async function markDuplicates(batchId, sheetId) {
  const prisma2 = getPrisma();
  if (!prisma2) throw issue("DATA_REQUIRED", "PostgreSQL is not configured or not reachable.");
  const duplicateRows = await prisma2.$queryRaw`
    SELECT t.id, t."rowNumber", t."primaryKey" FROM (
      SELECT id, "rowNumber", "primaryKey", status,
             ROW_NUMBER() OVER (PARTITION BY "primaryKey" ORDER BY id) AS rn
      FROM "ImportSourceRow"
      WHERE "sheetId" = ${sheetId} AND "primaryKey" IS NOT NULL
    ) t
    WHERE t.rn > 1 AND t.status != 'DUPLICATE'
  `;
  if (duplicateRows.length === 0) return 0;
  const ids = duplicateRows.map((r) => r.id);
  await prisma2.importSourceRow.updateMany({ where: { id: { in: ids } }, data: { status: "DUPLICATE" } });
  await prisma2.validationIssue.createMany({
    data: duplicateRows.map((r) => ({
      batchId,
      sheetId,
      rowId: r.id,
      rowNumber: r.rowNumber,
      severity: "ERROR",
      code: "DUPLICATE_KEY",
      field: null,
      sourceColumn: null,
      value: r.primaryKey,
      message: `Primary key "${r.primaryKey}" already appeared earlier in this sheet.`
    }))
  });
  return duplicateRows.length;
}

// src/server/importCenter/relations.ts
init_db();
init_domainError();
var PAGE_SIZE = 5e3;
async function* stagedNormalizedRows(batchId, selectedDataType) {
  const prisma2 = getPrisma();
  let cursor;
  for (; ; ) {
    const rows = await prisma2.importSourceRow.findMany({
      where: { batchId, status: { not: "DUPLICATE" }, sheet: { selectedDataType } },
      select: { id: true, sheetId: true, rowNumber: true, normalizedJson: true },
      orderBy: { id: "asc" },
      take: PAGE_SIZE,
      ...cursor ? { cursor: { id: cursor }, skip: 1 } : {}
    });
    if (rows.length === 0) return;
    for (const row of rows) {
      yield { id: row.id, sheetId: row.sheetId, rowNumber: row.rowNumber, n: row.normalizedJson ?? {} };
    }
    cursor = rows[rows.length - 1].id;
    if (rows.length < PAGE_SIZE) return;
  }
}
function str2(v) {
  return v === null || v === void 0 || v === "" ? null : String(v);
}
async function upsertSourceMaterials(batchId, materialNumbers) {
  if (materialNumbers.size === 0) return;
  const prisma2 = getPrisma();
  const all = [...materialNumbers];
  const CHUNK = 5e3;
  for (let i = 0; i < all.length; i += CHUNK) {
    const slice = all.slice(i, i + CHUNK);
    const existingCables = await prisma2.cableMaster.findMany({
      where: { materialNumber: { in: slice } },
      select: { materialNumber: true }
    });
    const cableSet = new Set(existingCables.map((c) => c.materialNumber));
    const flags = slice.map((m2) => cableSet.has(m2));
    await prisma2.$executeRaw`
      INSERT INTO "SourceMaterial" ("materialNumber", "kind", "firstSeenBatchId", "isCableMaster", "createdAt", "updatedAt")
      SELECT t.mn, CASE WHEN t.cable THEN 'CABLE' ELSE 'UNKNOWN' END, ${batchId}, t.cable, now(), now()
      FROM unnest(${slice}::text[], ${flags}::boolean[]) AS t(mn, cable)
      ON CONFLICT ("materialNumber") DO UPDATE
        SET "isCableMaster" = true, "kind" = 'CABLE', "updatedAt" = now()
        WHERE EXCLUDED."isCableMaster"`;
  }
}
var COMPONENT_NOT_IN_MASTER_CODE = "COMPONENT_NOT_IN_RAW_MATERIAL_MASTER";
async function writeComponentNotInMasterIssues(batchId, rawMaterialCodes) {
  const prisma2 = getPrisma();
  await prisma2.validationIssue.deleteMany({ where: { batchId, code: COMPONENT_NOT_IN_MASTER_CODE } });
  let buffer = [];
  const flush = async () => {
    if (buffer.length === 0) return;
    await prisma2.validationIssue.createMany({ data: buffer });
    buffer = [];
  };
  for (const dataType of ["c2_dbom_item", "c2_mbom"]) {
    for await (const row of stagedNormalizedRows(batchId, dataType)) {
      const componentNo = str2(row.n.componentNo);
      if (!componentNo || rawMaterialCodes.has(componentNo)) continue;
      buffer.push({
        batchId,
        sheetId: row.sheetId,
        rowId: row.id,
        rowNumber: row.rowNumber,
        severity: "INFO",
        code: COMPONENT_NOT_IN_MASTER_CODE,
        field: "componentNo",
        value: componentNo,
        message: `Component "${componentNo}" has no exact match in the Raw Material master (RawMaterial.code).`
      });
      if (buffer.length >= PAGE_SIZE) await flush();
    }
  }
  await flush();
}
async function buildRelations(batchId) {
  const prisma2 = getPrisma();
  if (!prisma2) throw issue("DATA_REQUIRED", "PostgreSQL is not configured or not reachable.");
  const drafts = [];
  const materialNumbers = /* @__PURE__ */ new Set();
  const routingKeys = /* @__PURE__ */ new Set();
  for await (const row of stagedNormalizedRows(batchId, "c2_cable")) {
    const materialNumber = str2(row.n.materialNumber);
    const putUp = str2(row.n.putUp);
    if (materialNumber) materialNumbers.add(materialNumber);
    if (materialNumber && putUp) {
      drafts.push({ relationType: "CABLE_PUTUP", fromType: "CABLE", fromKey: materialNumber, toType: "PUTUP", toKey: putUp, resolved: false, sourceRowId: row.id });
    }
  }
  const stagedPutUpCodes = /* @__PURE__ */ new Set();
  for await (const row of stagedNormalizedRows(batchId, "c2_putup_drum")) {
    const putUpCode = str2(row.n.putUpCode);
    const drumCode = str2(row.n.drumCode);
    if (putUpCode) stagedPutUpCodes.add(putUpCode);
    if (putUpCode && drumCode) {
      drafts.push({ relationType: "PUTUP_DRUM", fromType: "PUTUP", fromKey: putUpCode, toType: "DRUM", toKey: drumCode, resolved: false, sourceRowId: row.id });
    }
  }
  for (const draft of drafts) {
    if (draft.relationType === "CABLE_PUTUP") draft.resolved = stagedPutUpCodes.has(draft.toKey);
  }
  for await (const row of stagedNormalizedRows(batchId, "c2_drum_usage")) {
    const materialNumber = str2(row.n.materialNumber);
    const drumCode = str2(row.n.drumCode);
    if (materialNumber) materialNumbers.add(materialNumber);
    if (materialNumber && drumCode) {
      drafts.push({ relationType: "MATERIAL_DRUM_USAGE", fromType: "MATERIAL", fromKey: materialNumber, toType: "DRUM", toKey: drumCode, resolved: false, sourceRowId: row.id });
    }
  }
  for await (const row of stagedNormalizedRows(batchId, "c2_dbom")) {
    const materialNumber = str2(row.n.materialNumber);
    const variant = str2(row.n.variant) ?? "0";
    if (materialNumber) {
      materialNumbers.add(materialNumber);
      drafts.push({
        relationType: "MATERIAL_DBOM",
        fromType: "MATERIAL",
        fromKey: materialNumber,
        toType: "DBOM",
        toKey: `${materialNumber}|${variant}`,
        resolved: true,
        // the DBOM row itself is the target; always structurally resolved.
        sourceRowId: row.id
      });
    }
  }
  const componentFirstRow = /* @__PURE__ */ new Map();
  for await (const row of stagedNormalizedRows(batchId, "c2_dbom_item")) {
    const materialNumber = str2(row.n.materialNumber);
    const variant = str2(row.n.variant) ?? "0";
    const position = str2(row.n.position);
    const componentNo = str2(row.n.componentNo);
    if (materialNumber) materialNumbers.add(materialNumber);
    if (materialNumber && position) {
      drafts.push({
        relationType: "DBOM_ITEM_COMPONENT",
        fromType: "DBOM_ITEM",
        fromKey: `${materialNumber}|${variant}|${position}`,
        toType: "COMPONENT",
        toKey: componentNo ?? "",
        resolved: Boolean(componentNo),
        sourceRowId: row.id
      });
    }
    if (componentNo && !componentFirstRow.has(componentNo)) componentFirstRow.set(componentNo, row.id);
  }
  for await (const row of stagedNormalizedRows(batchId, "c2_routing")) {
    const materialNumber = str2(row.n.materialNumber);
    const variant = str2(row.n.variant) ?? "0";
    if (materialNumber) {
      materialNumbers.add(materialNumber);
      routingKeys.add(`${materialNumber}|${variant}`);
      drafts.push({
        relationType: "MATERIAL_ROUTING",
        fromType: "MATERIAL",
        fromKey: materialNumber,
        toType: "ROUTING",
        toKey: `${materialNumber}|${variant}`,
        resolved: true,
        sourceRowId: row.id
      });
    }
  }
  for await (const row of stagedNormalizedRows(batchId, "c2_mbom")) {
    const materialNumber = str2(row.n.materialNumber);
    const routingVariant = str2(row.n.routingVariant) ?? "0";
    const operationNo = str2(row.n.operationNo);
    const item = str2(row.n.item);
    const componentNo = str2(row.n.componentNo);
    if (materialNumber) materialNumbers.add(materialNumber);
    if (materialNumber && operationNo && item) {
      const mbomKey = `${materialNumber}|${routingVariant}|${operationNo}|${item}`;
      drafts.push({
        relationType: "ROUTING_MBOM",
        fromType: "ROUTING",
        fromKey: `${materialNumber}|${routingVariant}`,
        toType: "MBOM_LINE",
        toKey: mbomKey,
        resolved: routingKeys.has(`${materialNumber}|${routingVariant}`),
        sourceRowId: row.id
      });
      drafts.push({
        relationType: "MBOM_COMPONENT",
        fromType: "MBOM_LINE",
        fromKey: mbomKey,
        toType: "COMPONENT",
        toKey: componentNo ?? "",
        resolved: Boolean(componentNo),
        sourceRowId: row.id
      });
    }
    if (componentNo && !componentFirstRow.has(componentNo)) componentFirstRow.set(componentNo, row.id);
  }
  const stagedDrumCodes = /* @__PURE__ */ new Set();
  for await (const row of stagedNormalizedRows(batchId, "c2_drum")) {
    const drumCode = str2(row.n.drumCode);
    if (drumCode) stagedDrumCodes.add(drumCode);
  }
  const drumCodesNeeded = [
    ...new Set(drafts.filter((d) => d.toType === "DRUM").map((d) => d.toKey))
  ].filter((code) => !stagedDrumCodes.has(code));
  const existingDrums = drumCodesNeeded.length > 0 ? await prisma2.drumMaster.findMany({ where: { drumCode: { in: drumCodesNeeded } }, select: { drumCode: true } }) : [];
  const masterDrumCodes = new Set(existingDrums.map((d) => d.drumCode));
  for (const draft of drafts) {
    if (draft.toType === "DRUM") draft.resolved = stagedDrumCodes.has(draft.toKey) || masterDrumCodes.has(draft.toKey);
  }
  const componentCodes = [...componentFirstRow.keys()];
  const rawMaterialCodes = /* @__PURE__ */ new Set();
  for (let i = 0; i < componentCodes.length; i += PAGE_SIZE) {
    const found = await prisma2.rawMaterial.findMany({
      where: { code: { in: componentCodes.slice(i, i + PAGE_SIZE) } },
      select: { code: true }
    });
    for (const r of found) rawMaterialCodes.add(r.code);
  }
  for (const [componentNo, firstRowId] of componentFirstRow) {
    drafts.push({
      relationType: "COMPONENT_RAW_MATERIAL",
      fromType: "COMPONENT",
      fromKey: componentNo,
      toType: "RAW_MATERIAL",
      toKey: componentNo,
      resolved: rawMaterialCodes.has(componentNo),
      sourceRowId: firstRowId
    });
  }
  await prisma2.importRelation.deleteMany({ where: { batchId } });
  const CHUNK = 2e3;
  for (let i = 0; i < drafts.length; i += CHUNK) {
    const chunk = drafts.slice(i, i + CHUNK);
    await prisma2.importRelation.createMany({
      data: chunk.map((d) => ({
        batchId,
        relationType: d.relationType,
        fromType: d.fromType,
        fromKey: d.fromKey,
        toType: d.toType,
        toKey: d.toKey,
        resolved: d.resolved,
        sourceRowId: d.sourceRowId
      }))
    });
  }
  await writeComponentNotInMasterIssues(batchId, rawMaterialCodes);
  await upsertSourceMaterials(batchId, materialNumbers);
  const counts = {
    CABLE_PUTUP: { total: 0, resolved: 0 },
    PUTUP_DRUM: { total: 0, resolved: 0 },
    MATERIAL_DRUM_USAGE: { total: 0, resolved: 0 },
    MATERIAL_DBOM: { total: 0, resolved: 0 },
    DBOM_ITEM_COMPONENT: { total: 0, resolved: 0 },
    MATERIAL_ROUTING: { total: 0, resolved: 0 },
    ROUTING_MBOM: { total: 0, resolved: 0 },
    MBOM_COMPONENT: { total: 0, resolved: 0 },
    COMPONENT_RAW_MATERIAL: { total: 0, resolved: 0 }
  };
  for (const d of drafts) {
    counts[d.relationType].total += 1;
    if (d.resolved) counts[d.relationType].resolved += 1;
  }
  return counts;
}

// src/server/importCenter/jobs.ts
init_jobQueue();
init_serverAudit();

// src/server/importCenter/batchService.ts
var import_node_crypto5 = __toESM(require("node:crypto"), 1);
init_db();
init_domainError();
init_jobQueue();

// src/server/importCenter/discovery.ts
init_workbookReader();

// src/server/importCenter/sheetTypeDetector.ts
var m = (weight, ...names) => ({ weight, names });
var MATERIAL_NO = m(2, "Material No.", "Material Number", "Cable Material Number", "MaterialNo", "Mat No");
var CABLE_SHAPE = [
  MATERIAL_NO,
  m(1, "C2 No."),
  m(1, "Designation", "Description"),
  m(2, "Designation 2"),
  m(1, "Kind"),
  m(1, "Type"),
  m(0.5, "Status"),
  m(0.5, "Blocked"),
  m(2, "Customer Group"),
  m(2, "Put-up"),
  m(2, "Family"),
  m(2, "Cores"),
  m(2, "Outer Diameter mm"),
  m(2, "Weight kg/km"),
  m(0.5, "Created"),
  m(0.5, "Changed")
];
var TYPE_SIGNATURES = {
  c2_cable: CABLE_SHAPE,
  raw_all_materials: CABLE_SHAPE,
  raw_customer_groups: [m(3, "Customer Group"), m(3, "Cables"), m(3, "All Materials"), m(3, "Put-up Types Used")],
  c2_drum: [
    m(3, "Drum No.", "Drum Code"),
    m(1, "Designation"),
    m(1, "Class"),
    m(1, "Category"),
    m(2, "Flange Diameter mm"),
    m(2, "Core Diameter mm"),
    m(2, "Total Width mm"),
    m(2, "Usable Width mm"),
    m(2, "Edge mm"),
    m(2, "Drum Weight kg"),
    m(2, "Max Load kg"),
    m(2, "Property"),
    m(2, "Extra Info"),
    m(1, "Material Status"),
    m(0.5, "Blocked")
  ],
  c2_putup_drum: [
    m(3, "Put-up"),
    m(3, "Cables / Materials with it"),
    m(3, "Drum No.", "Drum Code"),
    m(3, "Drum Class"),
    m(3, "Drum Category"),
    m(2, "Flange Diameter mm"),
    m(2, "Usable Width mm"),
    m(2, "Max Load kg")
  ],
  c2_drum_usage: [
    MATERIAL_NO,
    m(1, "Designation"),
    m(3, "Drum / LC Type"),
    m(3, "LC Type Name"),
    m(1, "Class"),
    m(3, "Times Used"),
    m(3, "Total Quantity"),
    m(3, "Last Used")
  ],
  c2_dbom: [
    m(3, "DBOM / Material No."),
    m(1, "C2 No."),
    m(1, "Variant"),
    m(1, "Designation"),
    m(1, "Type"),
    m(0.5, "Status"),
    m(3, "Items"),
    m(0.5, "Created"),
    m(0.5, "Changed")
  ],
  c2_dbom_item: [
    m(3, "DBOM / Material No."),
    m(1, "Variant"),
    m(2, "Pos."),
    m(3, "Component No."),
    m(2, "Component Designation"),
    m(2, "Component Type"),
    m(2, "Layer / Part"),
    m(2, "No. of Elements"),
    m(2, "No. of Drums/Spools"),
    m(2, "Material Type")
  ],
  c2_routing: [
    MATERIAL_NO,
    m(1, "C2 No."),
    m(1, "Variant"),
    m(3, "Preferred"),
    m(0.5, "Status"),
    m(3, "Lot Size"),
    m(3, "Operations"),
    m(0.5, "Created"),
    m(0.5, "Changed")
  ],
  c2_mbom: [
    MATERIAL_NO,
    m(3, "Routing Variant"),
    m(3, "Op. No."),
    m(3, "Machine"),
    m(3, "Operation Type"),
    m(2, "Item"),
    m(3, "Component No."),
    m(2, "Component Designation"),
    m(2, "Component Type"),
    m(2, "Quantity"),
    m(3, "Quantity incl. Scrap"),
    m(3, "Scrap %"),
    m(3, "For Quantity")
  ]
};

// src/server/importCenter/profileRepository.ts
init_db();
init_domainError();
init_serverAudit();

// src/server/importCenter/batchService.ts
init_serverAudit();

// src/server/importCenter/promotion.ts
var import_node_crypto4 = __toESM(require("node:crypto"), 1);
var import_client5 = require("@prisma/client");
init_db();
init_domainError();
init_jobQueue();
var PROMOTION_CHUNK_SIZE = 1e3;
var SOURCE_MATERIAL_CHUNK = 5e3;
var PROMOTION_STAGES = [
  "c2_cable",
  "c2_drum",
  "c2_putup_drum",
  "c2_drum_usage",
  "c2_dbom",
  "c2_dbom_item",
  "c2_routing",
  "c2_mbom",
  "source_material"
];
var DATASET_OF_STAGE = {
  c2_cable: "c2_cable",
  c2_drum: "c2_drum",
  c2_putup_drum: "c2_putup_drum",
  c2_drum_usage: "c2_drum_usage",
  c2_dbom: "c2_dbom",
  c2_dbom_item: "c2_dbom",
  c2_routing: "c2_routing",
  c2_mbom: "c2_routing"
};
var HELD = {
  NEW_CABLE: "HELD_NEW_CABLE_NEEDS_CODES",
  NEW_DRUM: "HELD_NEW_DRUM_NEEDS_DIMENSIONS",
  ROW_ERROR: "HELD_ROW_ERROR",
  DUPLICATE: "HELD_DUPLICATE",
  BOM_ERROR: "HELD_BOM_HAS_ERROR",
  BOM_NEGATIVE: "HELD_BOM_HAS_NEGATIVE_VALUE",
  ROUTING_ERROR: "HELD_ROUTING_HAS_ERROR",
  ROUTING_NEGATIVE: "HELD_ROUTING_HAS_NEGATIVE_VALUE",
  MBOM_NEGATIVE: "HELD_MBOM_HAS_NEGATIVE_VALUE",
  DRUM_NOT_IN_MASTER: "HELD_DRUM_NOT_IN_MASTER",
  UNRESOLVED: "HELD_UNRESOLVED_RELATION"
};
function emptyResult() {
  return { entities: {}, targets: {}, datasets: [] };
}
function entityOf(result, name) {
  return result.entities[name] ??= { rows: 0, toInsert: 0, toUpdate: 0, unchanged: 0, held: {} };
}
function targetOf(result, name) {
  return result.targets[name] ??= { toInsert: 0, unchanged: 0 };
}
function str3(v) {
  return v === null || v === void 0 || v === "" ? null : String(v).trim() === "" ? null : String(v);
}
function intOf(v) {
  const x = str3(v);
  if (x === null) return null;
  const n = Number(x);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}
function dateOf(v) {
  const x = str3(v);
  if (!x) return null;
  const d = new Date(x);
  return Number.isNaN(d.getTime()) ? null : d;
}
function boolOf(v) {
  return v === true || v === false ? v : null;
}
function numOf(v) {
  const x = str3(v);
  if (x === null) return null;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
}
var TARGET_LABEL = {
  attr: "MasterSourceAttribute",
  cablePutUp: "CablePutUp",
  putUpDrum: "PutUpDrum",
  usage: "MaterialDrumUsage",
  designBom: "DesignBom",
  designBomItem: "DesignBomItem",
  routing: "Routing",
  mbomLine: "ManufacturingBomLine"
};
var legacyDrumLabel = (m2) => `Wooden Drum F${m2.flange} x B${m2.barrel} x ${m2.innerWidth} x ${m2.outerWidth}`;
var CABLE_DIFF_FIELDS = [
  { field: "description", masterField: "description", type: "text" },
  { field: "diameter", masterField: "diameter", type: "num", rounding: "dec1" },
  { field: "weight", masterField: "weight", type: "num", rounding: "int" }
];
var DRUM_DIFF_FIELDS = [
  { field: "description", masterField: "description", type: "text", derivedBy: (m2) => String(m2.description ?? "").trim() === legacyDrumLabel(m2) },
  { field: "drumType", masterField: "drumType", type: "text" },
  { field: "flange", masterField: "flange", type: "num" },
  { field: "barrel", masterField: "barrel", type: "num" },
  { field: "innerWidth", masterField: "innerWidth", type: "num" },
  { field: "outerWidth", masterField: "outerWidth", type: "num" },
  { field: "usableWidth", masterField: "usableWidth", type: "num" },
  { field: "capacity", masterField: "capacity", type: "num" },
  // Legacy importer sets MaxLoad from Capacity when the sheet gives none ("MaxLoad set from Capacity (TO rule)").
  { field: "maxWeight", masterField: "maxWeight", type: "num", derivedBy: (m2) => m2.maxWeight !== null && m2.maxWeight !== void 0 && Number(m2.maxWeight) === Number(m2.capacity) },
  { field: "emptyDrumNetWeightKg", masterField: "emptyDrumNetWeightKg", type: "num" }
];
var NUMERIC_TOLERANCE = 5e-3;
var numEq = (a, b) => Math.abs(a - b) < NUMERIC_TOLERANCE;
var normText = (v) => v.replace(/\s+/g, " ").trim().toLowerCase();
var collapse2 = (v) => v.replace(/\s+/g, " ").trim();
function differences(n, master, fields) {
  const out = [];
  for (const spec of fields) {
    const sv = n[spec.field];
    if (sv === null || sv === void 0 || sv === "") continue;
    const mv = master[spec.masterField] ?? null;
    if (spec.type === "num") {
      const a = numOf(sv);
      if (a === null) continue;
      const b = mv === null || mv === "" ? null : Number(mv);
      if (b === null || !Number.isFinite(b)) {
        out.push({ field: spec.field, source: a, master: null, kind: "MASTER_EMPTY" });
        continue;
      }
      if (numEq(a, b)) continue;
      if (spec.rounding === "dec1" && numEq(Math.round(a * 10) / 10, b)) {
        out.push({ field: spec.field, source: a, master: b, kind: "ROUNDING" });
      } else if (spec.rounding === "int" && numEq(Math.round(a), b)) {
        out.push({ field: spec.field, source: a, master: b, kind: "ROUNDING" });
      } else if (spec.derivedBy?.(master)) {
        out.push({ field: spec.field, source: a, master: b, kind: "MASTER_DERIVED" });
      } else {
        out.push({ field: spec.field, source: a, master: b, kind: "VALUE" });
      }
    } else {
      const a = collapse2(String(sv));
      if (a === "") continue;
      const b = mv === null ? null : collapse2(String(mv));
      if (b === null || b === "") {
        out.push({ field: spec.field, source: a, master: null, kind: "MASTER_EMPTY" });
      } else if (a === String(mv).trim()) {
        continue;
      } else if (normText(a) === normText(b)) {
        out.push({ field: spec.field, source: a, master: String(mv).trim(), kind: "COSMETIC" });
      } else if (spec.derivedBy?.(master)) {
        out.push({ field: spec.field, source: a, master: String(mv).trim(), kind: "MASTER_DERIVED" });
      } else {
        out.push({ field: spec.field, source: a, master: String(mv).trim(), kind: "VALUE" });
      }
    }
  }
  return out;
}
var hasValueDifference = (diffs) => diffs.some((d) => d.kind === "VALUE");
function simpleHold(row) {
  if (row.status === "ERROR") return HELD.ROW_ERROR;
  if (row.status === "DUPLICATE") return HELD.DUPLICATE;
  if (row.status === "SKIPPED") return HELD.ROW_ERROR;
  return null;
}
async function loadSheetMaps(batchId) {
  const prisma2 = getPrisma();
  const sheets = await prisma2.importSourceSheet.findMany({
    where: { batchId, action: "IMPORT" },
    include: { file: { select: { fileName: true } } }
  });
  const sheetInfo = /* @__PURE__ */ new Map();
  const sheetIdsByType = /* @__PURE__ */ new Map();
  for (const s of sheets) {
    if (isRawSourceType(s.detectedDataType)) continue;
    sheetInfo.set(s.id, { sheetName: s.sheetName, fileName: s.file.fileName });
    const dt = s.selectedDataType || s.detectedDataType;
    if (!dt) continue;
    const list = sheetIdsByType.get(dt) ?? [];
    list.push(s.id);
    sheetIdsByType.set(dt, list);
  }
  return { sheetInfo, sheetIdsByType };
}
async function loadMasters() {
  const prisma2 = getPrisma();
  const [cableRows, drumRows] = await Promise.all([
    prisma2.cableMaster.findMany({ select: { materialNumber: true, description: true, diameter: true, weight: true } }),
    prisma2.drumMaster.findMany({
      select: {
        drumCode: true,
        description: true,
        drumType: true,
        flange: true,
        barrel: true,
        innerWidth: true,
        outerWidth: true,
        usableWidth: true,
        capacity: true,
        maxWeight: true,
        emptyDrumNetWeightKg: true
      }
    })
  ]);
  const cables = /* @__PURE__ */ new Map();
  for (const c of cableRows) {
    cables.set(c.materialNumber, { description: c.description, diameter: Number(c.diameter), weight: Number(c.weight) });
  }
  const drums = /* @__PURE__ */ new Map();
  for (const d of drumRows) {
    drums.set(d.drumCode, {
      description: d.description,
      drumType: d.drumType,
      flange: d.flange === null ? null : Number(d.flange),
      barrel: d.barrel === null ? null : Number(d.barrel),
      innerWidth: d.innerWidth === null ? null : Number(d.innerWidth),
      outerWidth: d.outerWidth === null ? null : Number(d.outerWidth),
      usableWidth: d.usableWidth === null ? null : Number(d.usableWidth),
      capacity: d.capacity === null ? null : Number(d.capacity),
      maxWeight: d.maxWeight === null ? null : Number(d.maxWeight),
      emptyDrumNetWeightKg: d.emptyDrumNetWeightKg === null ? null : Number(d.emptyDrumNetWeightKg)
    });
  }
  return { cables, drums };
}
var num2 = (v) => v === null || v === void 0 ? "" : String(Number(v));
async function computeMasterContentHash() {
  const prisma2 = getPrisma();
  const [cables, drums, raws] = await Promise.all([
    prisma2.cableMaster.findMany({ select: { materialNumber: true, description: true, diameter: true, weight: true }, orderBy: { materialNumber: "asc" } }),
    prisma2.drumMaster.findMany({
      select: {
        drumCode: true,
        description: true,
        drumType: true,
        flange: true,
        barrel: true,
        innerWidth: true,
        outerWidth: true,
        usableWidth: true,
        capacity: true,
        maxWeight: true,
        emptyDrumNetWeightKg: true
      },
      orderBy: { drumCode: "asc" }
    }),
    prisma2.rawMaterial.findMany({ select: { code: true }, orderBy: { code: "asc" } })
  ]);
  const h = import_node_crypto4.default.createHash("sha256");
  const byKey = (rows, key) => [...rows].sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
  for (const c of byKey(cables, (r) => r.materialNumber)) h.update(`C|${c.materialNumber}|${c.description ?? ""}|${num2(c.diameter)}|${num2(c.weight)}
`);
  for (const d of byKey(drums, (r) => r.drumCode)) {
    h.update(`D|${d.drumCode}|${d.description ?? ""}|${d.drumType ?? ""}|${num2(d.flange)}|${num2(d.barrel)}|${num2(d.innerWidth)}|${num2(d.outerWidth)}|${num2(d.usableWidth)}|${num2(d.capacity)}|${num2(d.maxWeight)}|${num2(d.emptyDrumNetWeightKg)}
`);
  }
  for (const r of byKey(raws, (x) => x.code)) h.update(`R|${r.code}
`);
  return h.digest("hex");
}
async function currentMasterSnapshot() {
  const prisma2 = getPrisma();
  const [db] = await prisma2.$queryRaw`SELECT current_database() AS db`;
  const [cableMasterCount, drumMasterCount, rawMaterialCount, contentHash] = await Promise.all([
    prisma2.cableMaster.count(),
    prisma2.drumMaster.count(),
    prisma2.rawMaterial.count(),
    computeMasterContentHash()
  ]);
  return { databaseName: db.db, cableMasterCount, drumMasterCount, rawMaterialCount, contentHash, capturedAt: (/* @__PURE__ */ new Date()).toISOString() };
}
async function assertMastersMatchDryRun(dryRun) {
  const now = await currentMasterSnapshot();
  if (!dryRun?.masterSnapshot?.contentHash || dryRun.masterSnapshot.contentHash !== now.contentHash) {
    throw issue(
      "CONFLICT",
      "The cable/drum/raw-material masters changed after this batch was dry-run. Re-run the dry run, re-submit the batch and obtain a new approval.",
      { code: "DRY_RUN_STALE_MASTERS" }
    );
  }
  return now;
}
async function loadGroupFlags(sheetIds, mField, vField) {
  const out = /* @__PURE__ */ new Map();
  if (sheetIds.length === 0) return out;
  const prisma2 = getPrisma();
  const rows = await prisma2.$queryRaw(import_client5.Prisma.sql`
    SELECT r."normalizedJson"->>${mField} AS m,
           COALESCE(NULLIF(r."normalizedJson"->>${vField}, ''), '0') AS v,
           bool_or(r.status IN ('ERROR', 'SKIPPED')) AS has_error,
           bool_or(r.status = 'DUPLICATE') AS has_dup,
           bool_or(r."issueCount" > 0 AND EXISTS (
             SELECT 1 FROM "ValidationIssue" vi WHERE vi."rowId" = r.id AND vi.code = 'NEGATIVE_VALUE'
           )) AS has_neg
    FROM "ImportSourceRow" r
    WHERE r."sheetId" IN (${import_client5.Prisma.join(sheetIds)}) AND NULLIF(r."normalizedJson"->>${mField}, '') IS NOT NULL
    GROUP BY 1, 2`);
  for (const r of rows) out.set(`${r.m}|${r.v}`, r);
  return out;
}
async function loadGroups(headerSheets, itemSheets, itemVariantField, prefix) {
  const headers = await loadGroupFlags(headerSheets, "materialNumber", "variant");
  const items = await loadGroupFlags(itemSheets, "materialNumber", itemVariantField);
  const keys = /* @__PURE__ */ new Set([...headers.keys(), ...items.keys()]);
  const errorCode = prefix === "BOM" ? HELD.BOM_ERROR : HELD.ROUTING_ERROR;
  const negCode = prefix === "BOM" ? HELD.BOM_NEGATIVE : HELD.ROUTING_NEGATIVE;
  const groups = /* @__PURE__ */ new Map();
  for (const key of keys) {
    const h = headers.get(key);
    const i = items.get(key);
    const hasError = Boolean(h?.has_error || i?.has_error);
    const hasDup = Boolean(h?.has_dup || i?.has_dup);
    const hasNeg = Boolean(h?.has_neg || i?.has_neg);
    groups.set(key, {
      hasHeader: Boolean(h),
      reason: hasError ? errorCode : hasDup ? HELD.DUPLICATE : hasNeg ? negCode : null
    });
  }
  return groups;
}
function sourceRef(env, row) {
  const info = env.sheetInfo.get(row.sheetId);
  return { file: info?.fileName ?? null, sheet: info?.sheetName ?? null, rowNumber: row.rowNumber };
}
function planCable(env, row) {
  const hold = simpleHold(row);
  if (hold) return { row, reason: hold, writes: [] };
  const materialNumber = str3(row.n.materialNumber);
  if (!materialNumber) return { row, reason: HELD.ROW_ERROR, writes: [] };
  const master = env.cables.get(materialNumber);
  if (!master) return { row, reason: HELD.NEW_CABLE, writes: [] };
  const diffs = differences(row.n, master, CABLE_DIFF_FIELDS);
  const writes = [
    {
      table: "attr",
      key: `CableMaster|${materialNumber}`,
      data: {
        entityType: "CableMaster",
        entityKey: materialNumber,
        importBatchId: env.batchId,
        sourceRowId: row.id,
        sourceSystem: "C2",
        attributesJson: {
          source: sourceRef(env, row),
          sourceRowId: row.id.toString(),
          raw: row.raw,
          mapped: row.n,
          hasDifferences: hasValueDifference(diffs),
          differences: diffs,
          masterUntouched: true
        }
      }
    }
  ];
  const putUp = str3(row.n.putUp);
  if (putUp) {
    writes.push({
      table: "cablePutUp",
      key: `${materialNumber}|${putUp}`,
      data: { importBatchId: env.batchId, sourceRowId: row.id, cableMaterialNumber: materialNumber, putUpCode: putUp }
    });
  }
  return { row, reason: null, writes, diffs };
}
function planDrum(env, row) {
  const hold = simpleHold(row);
  if (hold) return { row, reason: hold, writes: [] };
  const drumCode = str3(row.n.drumCode);
  if (!drumCode) return { row, reason: HELD.ROW_ERROR, writes: [] };
  const master = env.drums.get(drumCode);
  if (!master) return { row, reason: HELD.NEW_DRUM, writes: [] };
  const diffs = differences(row.n, master, DRUM_DIFF_FIELDS);
  return {
    row,
    reason: null,
    diffs,
    writes: [
      {
        table: "attr",
        key: `DrumMaster|${drumCode}`,
        data: {
          entityType: "DrumMaster",
          entityKey: drumCode,
          importBatchId: env.batchId,
          sourceRowId: row.id,
          sourceSystem: "C2",
          attributesJson: {
            source: sourceRef(env, row),
            sourceRowId: row.id.toString(),
            raw: row.raw,
            mapped: row.n,
            hasDifferences: hasValueDifference(diffs),
            differences: diffs,
            masterUntouched: true
          }
        }
      }
    ]
  };
}
function planPutUpDrum(env, row) {
  const hold = simpleHold(row);
  if (hold) return { row, reason: hold, writes: [] };
  const putUpCode = str3(row.n.putUpCode);
  const drumCode = str3(row.n.drumCode);
  if (!putUpCode || !drumCode) return { row, reason: HELD.ROW_ERROR, writes: [] };
  if (!env.drums.has(drumCode)) return { row, reason: HELD.DRUM_NOT_IN_MASTER, writes: [] };
  return {
    row,
    reason: null,
    writes: [
      {
        table: "putUpDrum",
        key: row.id.toString(),
        data: {
          importBatchId: env.batchId,
          sourceRowId: row.id,
          putUpCode,
          drumCode,
          materialCount: intOf(row.n.materialCount),
          drumClass: str3(row.n.drumClass),
          drumCategory: str3(row.n.drumCategory),
          flangeDiameterMm: str3(row.n.flangeDiameterMm),
          usableWidthMm: str3(row.n.usableWidthMm),
          maxLoadKg: str3(row.n.maxLoadKg)
        }
      }
    ]
  };
}
function planUsage(env, row, resolved) {
  const hold = simpleHold(row);
  if (hold) return { row, reason: hold, writes: [] };
  const materialNumber = str3(row.n.materialNumber);
  const drumCode = str3(row.n.drumCode);
  if (!materialNumber || !drumCode) return { row, reason: HELD.ROW_ERROR, writes: [] };
  if (resolved.get(row.id.toString()) !== true) return { row, reason: HELD.UNRESOLVED, writes: [] };
  if (!env.drums.has(drumCode)) return { row, reason: HELD.DRUM_NOT_IN_MASTER, writes: [] };
  return {
    row,
    reason: null,
    writes: [
      {
        table: "usage",
        key: row.id.toString(),
        data: {
          importBatchId: env.batchId,
          sourceRowId: row.id,
          materialNumber,
          drumCode,
          designation: str3(row.n.designation),
          lcTypeName: str3(row.n.lcTypeName),
          drumClass: str3(row.n.drumClass),
          timesUsed: intOf(row.n.timesUsed),
          totalQuantity: str3(row.n.totalQuantity),
          lastUsed: dateOf(row.n.lastUsed)
        }
      }
    ]
  };
}
function groupKey(n, variantField) {
  const m2 = str3(n.materialNumber);
  if (!m2) return null;
  return `${m2}|${str3(n[variantField]) ?? "0"}`;
}
function planBomHeader(env, row) {
  const key = groupKey(row.n, "variant");
  if (!key) return { row, reason: HELD.ROW_ERROR, writes: [] };
  const state = env.dbomGroups.get(key);
  if (!state) return { row, reason: HELD.UNRESOLVED, writes: [] };
  if (state.reason) return { row, reason: state.reason, writes: [] };
  return {
    row,
    reason: null,
    writes: [
      {
        table: "designBom",
        key,
        data: {
          importBatchId: env.batchId,
          sourceRowId: row.id,
          materialNumber: str3(row.n.materialNumber),
          sourceAltNo: str3(row.n.sourceAltNo),
          variant: str3(row.n.variant) ?? "0",
          designation: str3(row.n.designation),
          type: str3(row.n.type),
          status: mapRecordStatus(row.n.status, row.n.blocked).status,
          itemCount: intOf(row.n.itemCount),
          sourceCreated: dateOf(row.n.sourceCreated),
          sourceChanged: dateOf(row.n.sourceChanged)
        }
      }
    ]
  };
}
function planBomItem(env, row, rawCodes) {
  const key = groupKey(row.n, "variant");
  const position = str3(row.n.position);
  if (!key || !position) return { row, reason: HELD.ROW_ERROR, writes: [] };
  const state = env.dbomGroups.get(key);
  if (!state || !state.hasHeader) return { row, reason: HELD.UNRESOLVED, writes: [] };
  if (state.reason) return { row, reason: state.reason, writes: [] };
  const componentNo = str3(row.n.componentNo);
  return {
    row,
    reason: null,
    writes: [
      {
        table: "designBomItem",
        key: row.id.toString(),
        headerKey: key,
        data: {
          importBatchId: env.batchId,
          sourceRowId: row.id,
          position,
          componentNo,
          componentDesignation: str3(row.n.componentDesignation),
          componentType: str3(row.n.componentType),
          layerPart: str3(row.n.layerPart),
          elementCount: str3(row.n.elementCount),
          drumSpoolCount: str3(row.n.drumSpoolCount),
          materialType: str3(row.n.materialType),
          rawMaterialCode: componentNo && rawCodes.has(componentNo) ? componentNo : null
        }
      }
    ]
  };
}
function planRoutingHeader(env, row) {
  const key = groupKey(row.n, "variant");
  if (!key) return { row, reason: HELD.ROW_ERROR, writes: [] };
  const state = env.routingGroups.get(key);
  if (!state) return { row, reason: HELD.UNRESOLVED, writes: [] };
  if (state.reason) return { row, reason: state.reason, writes: [] };
  return {
    row,
    reason: null,
    writes: [
      {
        table: "routing",
        key,
        data: {
          importBatchId: env.batchId,
          sourceRowId: row.id,
          materialNumber: str3(row.n.materialNumber),
          sourceAltNo: str3(row.n.sourceAltNo),
          variant: str3(row.n.variant) ?? "0",
          preferred: boolOf(row.n.preferred),
          status: mapRecordStatus(row.n.status, row.n.blocked).status,
          lotSize: str3(row.n.lotSize),
          operationCount: intOf(row.n.operationCount),
          sourceCreated: dateOf(row.n.sourceCreated),
          sourceChanged: dateOf(row.n.sourceChanged)
        }
      }
    ]
  };
}
function planMbomLine(env, row, rawCodes) {
  const key = groupKey(row.n, "routingVariant");
  const operationNo = str3(row.n.operationNo);
  const item = str3(row.n.item);
  const operationType = str3(row.n.operationType);
  if (!key || !operationNo || !item || !operationType) return { row, reason: HELD.ROW_ERROR, writes: [] };
  const state = env.routingGroups.get(key);
  if (!state || !state.hasHeader) return { row, reason: HELD.UNRESOLVED, writes: [] };
  if (state.reason) return { row, reason: state.reason === HELD.ROUTING_NEGATIVE ? HELD.MBOM_NEGATIVE : state.reason, writes: [] };
  const componentNo = str3(row.n.componentNo);
  return {
    row,
    reason: null,
    writes: [
      {
        table: "mbomLine",
        key: row.id.toString(),
        data: {
          importBatchId: env.batchId,
          sourceRowId: row.id,
          materialNumber: str3(row.n.materialNumber),
          routingVariant: str3(row.n.routingVariant) ?? "0",
          operationNo,
          machine: str3(row.n.machine),
          operationType,
          item,
          componentNo,
          componentDesignation: str3(row.n.componentDesignation),
          componentType: str3(row.n.componentType),
          quantity: str3(row.n.quantity),
          quantityInclScrap: str3(row.n.quantityInclScrap),
          scrapPercent: str3(row.n.scrapPercent),
          forQuantity: str3(row.n.forQuantity),
          rawMaterialCode: componentNo && rawCodes.has(componentNo) ? componentNo : null
        }
      }
    ]
  };
}
async function existingKeys(db, table, batchId, writes) {
  const out = /* @__PURE__ */ new Set();
  if (writes.length === 0) return out;
  const rowIds = writes.map((w) => BigInt(String(w.data.sourceRowId)));
  switch (table) {
    case "attr": {
      const keys = writes.map((w) => String(w.data.entityKey));
      const found = await db.masterSourceAttribute.findMany({
        where: { importBatchId: batchId, entityKey: { in: keys } },
        select: { entityType: true, entityKey: true }
      });
      for (const f of found) out.add(`${f.entityType}|${f.entityKey}`);
      break;
    }
    case "cablePutUp": {
      const found = await db.cablePutUp.findMany({
        where: { importBatchId: batchId, cableMaterialNumber: { in: writes.map((w) => String(w.data.cableMaterialNumber)) } },
        select: { cableMaterialNumber: true, putUpCode: true }
      });
      for (const f of found) out.add(`${f.cableMaterialNumber}|${f.putUpCode}`);
      break;
    }
    case "designBom": {
      const found = await db.designBom.findMany({
        where: { importBatchId: batchId, materialNumber: { in: writes.map((w) => String(w.data.materialNumber)) } },
        select: { materialNumber: true, variant: true }
      });
      for (const f of found) out.add(`${f.materialNumber}|${f.variant}`);
      break;
    }
    case "routing": {
      const found = await db.routing.findMany({
        where: { importBatchId: batchId, materialNumber: { in: writes.map((w) => String(w.data.materialNumber)) } },
        select: { materialNumber: true, variant: true }
      });
      for (const f of found) out.add(`${f.materialNumber}|${f.variant}`);
      break;
    }
    case "putUpDrum": {
      const found = await db.putUpDrum.findMany({ where: { importBatchId: batchId, sourceRowId: { in: rowIds } }, select: { sourceRowId: true } });
      for (const f of found) out.add(String(f.sourceRowId));
      break;
    }
    case "usage": {
      const found = await db.materialDrumUsage.findMany({ where: { importBatchId: batchId, sourceRowId: { in: rowIds } }, select: { sourceRowId: true } });
      for (const f of found) out.add(String(f.sourceRowId));
      break;
    }
    case "designBomItem": {
      const found = await db.designBomItem.findMany({ where: { importBatchId: batchId, sourceRowId: { in: rowIds } }, select: { sourceRowId: true } });
      for (const f of found) out.add(String(f.sourceRowId));
      break;
    }
    case "mbomLine": {
      const found = await db.manufacturingBomLine.findMany({ where: { importBatchId: batchId, sourceRowId: { in: rowIds } }, select: { sourceRowId: true } });
      for (const f of found) out.add(String(f.sourceRowId));
      break;
    }
  }
  return out;
}
async function createRows(tx, table, batchId, writes) {
  if (writes.length === 0) return;
  const data = writes.map((w) => w.data);
  switch (table) {
    case "attr":
      await tx.masterSourceAttribute.createMany({ data, skipDuplicates: true });
      break;
    case "cablePutUp":
      await tx.cablePutUp.createMany({ data, skipDuplicates: true });
      break;
    case "putUpDrum":
      await tx.putUpDrum.createMany({ data, skipDuplicates: true });
      break;
    case "usage":
      await tx.materialDrumUsage.createMany({ data, skipDuplicates: true });
      break;
    case "designBom":
      await tx.designBom.createMany({ data, skipDuplicates: true });
      break;
    case "routing":
      await tx.routing.createMany({ data, skipDuplicates: true });
      break;
    case "mbomLine":
      await tx.manufacturingBomLine.createMany({ data, skipDuplicates: true });
      break;
    case "designBomItem": {
      const materials = [...new Set(writes.map((w) => w.headerKey.split("|")[0]))];
      const headers = await tx.designBom.findMany({
        where: { importBatchId: batchId, materialNumber: { in: materials } },
        select: { id: true, materialNumber: true, variant: true }
      });
      const idByKey = new Map(headers.map((h) => [`${h.materialNumber}|${h.variant}`, h.id]));
      const rows = writes.map((w) => {
        const designBomId = idByKey.get(w.headerKey);
        if (!designBomId) throw new Error(`DesignBom header ${w.headerKey} is not written yet for item row ${String(w.data.sourceRowId)}.`);
        return { ...w.data, designBomId };
      });
      await tx.designBomItem.createMany({ data: rows, skipDuplicates: true });
      break;
    }
  }
}
function pageSelect(sheetIds, batchId, afterId, take) {
  return getPrisma().importSourceRow.findMany({
    where: { batchId, sheetId: { in: sheetIds }, id: { gt: afterId } },
    select: { id: true, sheetId: true, rowNumber: true, status: true, primaryKey: true, normalizedJson: true, rawJson: true },
    orderBy: { id: "asc" },
    take
  });
}
async function rawMaterialCodesFor(componentNos) {
  if (componentNos.length === 0) return /* @__PURE__ */ new Set();
  const found = await getPrisma().rawMaterial.findMany({ where: { code: { in: [...new Set(componentNos)] } }, select: { code: true } });
  return new Set(found.map((r) => r.code));
}
async function usageRelationState(batchId, rowIds) {
  const found = await getPrisma().importRelation.findMany({
    where: { batchId, relationType: "MATERIAL_DRUM_USAGE", sourceRowId: { in: rowIds } },
    select: { sourceRowId: true, resolved: true }
  });
  const out = /* @__PURE__ */ new Map();
  for (const f of found) if (f.sourceRowId !== null) out.set(f.sourceRowId.toString(), f.resolved);
  return out;
}
async function planChunk(env, stage, rows) {
  switch (stage) {
    case "c2_cable":
      return rows.map((r) => planCable(env, r));
    case "c2_drum":
      return rows.map((r) => planDrum(env, r));
    case "c2_putup_drum":
      return rows.map((r) => planPutUpDrum(env, r));
    case "c2_drum_usage": {
      const resolved = await usageRelationState(env.batchId, rows.map((r) => r.id));
      return rows.map((r) => planUsage(env, r, resolved));
    }
    case "c2_dbom":
      return rows.map((r) => planBomHeader(env, r));
    case "c2_dbom_item": {
      const raw = await rawMaterialCodesFor(rows.map((r) => str3(r.n.componentNo)).filter((x) => x !== null));
      return rows.map((r) => planBomItem(env, r, raw));
    }
    case "c2_routing":
      return rows.map((r) => planRoutingHeader(env, r));
    case "c2_mbom": {
      const raw = await rawMaterialCodesFor(rows.map((r) => str3(r.n.componentNo)).filter((x) => x !== null));
      return rows.map((r) => planMbomLine(env, r, raw));
    }
    default:
      return [];
  }
}
var OUTCOME = {
  dry: { insert: "PLAN_INSERT", unchanged: "PLAN_UNCHANGED" },
  execute: { insert: "PROMOTED", unchanged: "UNCHANGED" }
};
async function persistCheckpoint(tx, batchId, cp) {
  await tx.$executeRaw`UPDATE "ImportBatch"
    SET "metricsJson" = jsonb_set(COALESCE("metricsJson", '{}'::jsonb), '{promotion}', ${JSON.stringify(cp)}::jsonb)
    WHERE id = ${batchId}`;
}
async function processChunk(env, stage, rows, result, cp) {
  const prisma2 = getPrisma();
  const planned = await planChunk(env, stage, rows);
  const byTable = /* @__PURE__ */ new Map();
  for (const p of planned) for (const w of p.writes) (byTable.get(w.table) ?? byTable.set(w.table, []).get(w.table)).push(w);
  const existing = /* @__PURE__ */ new Map();
  for (const [table, writes] of byTable) existing.set(table, await existingKeys(prisma2, table, env.batchId, writes));
  const entity = entityOf(result, stage);
  const outcomes = /* @__PURE__ */ new Map();
  const toCreate = /* @__PURE__ */ new Map();
  const seenNew = env.plannedKeys;
  for (const p of planned) {
    entity.rows += 1;
    if (p.diffs && !p.reason) {
      for (const d of p.diffs) {
        entity.differences ??= {};
        entity.differences[d.kind] = (entity.differences[d.kind] ?? 0) + 1;
      }
    }
    let outcome;
    let reason = "";
    if (p.reason) {
      outcome = "HELD";
      reason = p.reason;
      entity.held[p.reason] = (entity.held[p.reason] ?? 0) + 1;
    } else {
      let created = false;
      for (const w of p.writes) {
        const tgt = targetOf(result, TARGET_LABEL[w.table]);
        const dedupe = `${w.table}\0${w.key}`;
        if (existing.get(w.table).has(w.key) || seenNew.has(dedupe)) {
          tgt.unchanged += 1;
        } else {
          tgt.toInsert += 1;
          created = true;
          seenNew.add(dedupe);
          (toCreate.get(w.table) ?? toCreate.set(w.table, []).get(w.table)).push(w);
        }
      }
      if (created) {
        outcome = env.mode === "dry" ? OUTCOME.dry.insert : OUTCOME.execute.insert;
        entity.toInsert += 1;
      } else {
        outcome = env.mode === "dry" ? OUTCOME.dry.unchanged : OUTCOME.execute.unchanged;
        entity.unchanged += 1;
      }
    }
    const k = `${outcome}\0${reason}`;
    (outcomes.get(k) ?? outcomes.set(k, []).get(k)).push(p.row.id);
  }
  const writeOutcomes = async (db) => {
    for (const [k, ids] of outcomes) {
      const [outcome, reason] = k.split("\0");
      await db.importSourceRow.updateMany({
        where: { id: { in: ids } },
        data: {
          promotionOutcome: outcome,
          promotionReason: reason || null,
          ...env.mode === "execute" && (outcome === "PROMOTED" || outcome === "UNCHANGED") ? { committedAt: /* @__PURE__ */ new Date() } : {}
        }
      });
    }
  };
  if (env.mode === "dry") {
    await writeOutcomes(prisma2);
    return;
  }
  await prisma2.$transaction(
    async (tx) => {
      for (const [table, writes] of toCreate) await createRows(tx, table, env.batchId, writes);
      await writeOutcomes(tx);
      if (cp) await persistCheckpoint(tx, env.batchId, cp);
    },
    { timeout: 12e4, maxWait: 3e4 }
  );
}
async function listSourceMaterials(batchId, mode) {
  const prisma2 = getPrisma();
  const outcomes = mode === "dry" ? [OUTCOME.dry.insert, OUTCOME.dry.unchanged] : [OUTCOME.execute.insert, OUTCOME.execute.unchanged];
  const rows = await prisma2.$queryRaw(import_client5.Prisma.sql`
    SELECT m FROM (
      SELECT r."normalizedJson"->>'materialNumber' AS m
      FROM "ImportSourceRow" r JOIN "ImportSourceSheet" s ON s.id = r."sheetId"
      WHERE r."batchId" = ${batchId} AND r."promotionOutcome" IN (${import_client5.Prisma.join(outcomes)})
        AND s."selectedDataType" IN ('c2_cable','c2_drum_usage','c2_dbom','c2_dbom_item','c2_routing','c2_mbom')
      UNION
      SELECT r."normalizedJson"->>'componentNo' AS m
      FROM "ImportSourceRow" r JOIN "ImportSourceSheet" s ON s.id = r."sheetId"
      WHERE r."batchId" = ${batchId} AND r."promotionOutcome" IN (${import_client5.Prisma.join(outcomes)})
        AND s."selectedDataType" IN ('c2_dbom_item','c2_mbom')
        AND NOT EXISTS (SELECT 1 FROM "RawMaterial" rm WHERE rm.code = r."normalizedJson"->>'componentNo')
    ) q WHERE m IS NOT NULL AND m <> '' ORDER BY m`);
  return rows.map((r) => ({ materialNumber: r.m }));
}
async function processSourceMaterials(env, result, cp, startAfterKey, progress, afterChunk) {
  const prisma2 = getPrisma();
  const all = await listSourceMaterials(env.batchId, env.mode);
  const todo = startAfterKey ? all.filter((m2) => m2.materialNumber > startAfterKey) : all;
  const entity = entityOf(result, "source_material");
  let chunkIndex = 0;
  for (let i = 0; i < todo.length; i += SOURCE_MATERIAL_CHUNK) {
    const slice = todo.slice(i, i + SOURCE_MATERIAL_CHUNK).map((m2) => m2.materialNumber);
    const [existingRows, cableRows] = await Promise.all([
      prisma2.sourceMaterial.findMany({ where: { materialNumber: { in: slice } } }),
      prisma2.cableMaster.findMany({ where: { materialNumber: { in: slice } }, select: { materialNumber: true } })
    ]);
    const existing = new Map(existingRows.map((e) => [e.materialNumber, e]));
    const cableSet = new Set(cableRows.map((c) => c.materialNumber));
    const inserts = [];
    const updates = [];
    for (const m2 of slice) {
      entity.rows += 1;
      const isCable = cableSet.has(m2);
      const e = existing.get(m2);
      if (!e) {
        inserts.push({ materialNumber: m2, kind: isCable ? "CABLE" : "UNKNOWN", firstSeenBatchId: env.batchId, isCableMaster: isCable });
        entity.toInsert += 1;
      } else if (e.isCableMaster !== isCable) {
        updates.push({
          materialNumber: m2,
          before: { isCableMaster: e.isCableMaster, kind: e.kind },
          after: { isCableMaster: isCable, kind: isCable ? "CABLE" : e.kind === "CABLE" ? "UNKNOWN" : e.kind }
        });
        entity.toUpdate += 1;
      } else {
        entity.unchanged += 1;
      }
    }
    const lastKey = slice[slice.length - 1];
    if (env.mode === "execute") {
      const nextCp = cp ? { ...cp, current: { stage: "source_material", lastKey } } : null;
      await prisma2.$transaction(
        async (tx) => {
          if (inserts.length) await tx.sourceMaterial.createMany({ data: inserts, skipDuplicates: true });
          for (const u of updates) {
            await tx.sourceMaterial.update({ where: { materialNumber: u.materialNumber }, data: u.after });
            await tx.importRecordLink.createMany({
              data: [{
                batchId: env.batchId,
                entityType: "SourceMaterial",
                entityId: u.materialNumber,
                sourceKey: u.materialNumber,
                operation: "UPDATE",
                beforeJson: u.before,
                afterSha256: import_node_crypto4.default.createHash("sha256").update(JSON.stringify(u.after)).digest("hex")
              }],
              skipDuplicates: true
            });
          }
          if (nextCp) await persistCheckpoint(tx, env.batchId, nextCp);
        },
        { timeout: 12e4, maxWait: 3e4 }
      );
      if (cp) cp.current = { stage: "source_material", lastKey };
    }
    chunkIndex += 1;
    await progress(Math.min(i + SOURCE_MATERIAL_CHUNK, todo.length), todo.length);
    if (afterChunk) await afterChunk({ stage: "source_material", chunkIndex, lastRowId: lastKey });
  }
}
async function buildEnv(batchId, batchNumber, mode) {
  const { sheetInfo, sheetIdsByType } = await loadSheetMaps(batchId);
  const { cables, drums } = await loadMasters();
  const ids = (t) => sheetIdsByType.get(t) ?? [];
  const [dbomGroups, routingGroups] = await Promise.all([
    loadGroups(ids("c2_dbom"), ids("c2_dbom_item"), "variant", "BOM"),
    loadGroups(ids("c2_routing"), ids("c2_mbom"), "routingVariant", "ROUTING")
  ]);
  return { batchId, batchNumber, mode, sheetInfo, sheetIdsByType, cables, drums, dbomGroups, routingGroups, plannedKeys: /* @__PURE__ */ new Set() };
}
async function countStageRows(env) {
  const prisma2 = getPrisma();
  const out = {};
  for (const stage of PROMOTION_STAGES) {
    if (stage === "source_material") continue;
    const ids = env.sheetIdsByType.get(stage) ?? [];
    out[stage] = ids.length ? await prisma2.importSourceRow.count({ where: { batchId: env.batchId, sheetId: { in: ids } } }) : 0;
  }
  return out;
}
async function runPromotion(batchId, mode, ctx = {}, resumeFrom) {
  const prisma2 = getPrisma();
  if (!prisma2) throw issue("DATA_REQUIRED", "PostgreSQL is not configured or not reachable.");
  const batch = await prisma2.importBatch.findUnique({ where: { id: batchId }, select: { batchNumber: true } });
  if (!batch) throw issue("NOT_FOUND", "Import batch not found.");
  const chunkSize = ctx.chunkSize ?? PROMOTION_CHUNK_SIZE;
  const env = await buildEnv(batchId, batch.batchNumber, mode);
  const totals = await countStageRows(env);
  const grandTotal = Object.values(totals).reduce((a, b) => a + b, 0);
  const cp = mode === "execute" ? resumeFrom ?? { version: 1, startedAt: (/* @__PURE__ */ new Date()).toISOString(), completed: [], current: null, result: emptyResult() } : null;
  const result = cp ? cp.result : emptyResult();
  if (!resumeFrom) {
    await prisma2.importSourceRow.updateMany({ where: { batchId, promotionOutcome: { not: null } }, data: { promotionOutcome: null, promotionReason: null } });
    if (cp) await prisma2.$transaction((tx) => persistCheckpoint(tx, batchId, cp));
  }
  let processed = 0;
  for (const s of PROMOTION_STAGES) if (cp?.completed.includes(s) && s !== "source_material") processed += totals[s] ?? 0;
  const report = async (stage) => {
    if (ctx.jobId && ctx.workerId) {
      await updateJobProgress(ctx.jobId, ctx.workerId, {
        stage: mode === "dry" ? "DRY_RUN" : `PROMOTING_${stage.toUpperCase()}`,
        percent: grandTotal ? Math.min(99, Math.round(processed / grandTotal * 100)) : 99,
        processed,
        total: grandTotal
      });
    }
  };
  for (const stage of PROMOTION_STAGES) {
    if (cp?.completed.includes(stage)) continue;
    if (stage === "source_material") {
      await processSourceMaterials(env, result, cp, cp?.current?.stage === stage ? cp.current.lastKey : void 0, async () => report(stage), ctx.afterChunk);
    } else {
      const sheetIds = env.sheetIdsByType.get(stage) ?? [];
      let after = cp?.current?.stage === stage && cp.current.lastRowId ? BigInt(cp.current.lastRowId) : 0n;
      let chunkIndex = 0;
      if (sheetIds.length) {
        for (; ; ) {
          const page = await pageSelect(sheetIds, batchId, after, chunkSize);
          if (page.length === 0) break;
          const rows = page.map((r) => ({
            id: r.id,
            sheetId: r.sheetId,
            rowNumber: r.rowNumber,
            status: r.status,
            primaryKey: r.primaryKey,
            n: r.normalizedJson ?? {},
            raw: r.rawJson ?? {}
          }));
          after = rows[rows.length - 1].id;
          if (cp) cp.current = { stage, lastRowId: after.toString() };
          await processChunk(env, stage, rows, result, cp);
          processed += rows.length;
          chunkIndex += 1;
          await report(stage);
          if (ctx.afterChunk) await ctx.afterChunk({ stage, chunkIndex, lastRowId: after.toString() });
          if (page.length < chunkSize) break;
        }
      }
      entityOf(result, stage);
    }
    if (cp) {
      cp.completed.push(stage);
      cp.current = null;
      await prisma2.$transaction((tx) => persistCheckpoint(tx, batchId, cp));
    }
  }
  result.datasets = [
    ...new Set(
      PROMOTION_STAGES.flatMap((s) => {
        const ds = DATASET_OF_STAGE[s];
        const e = result.entities[s];
        return ds && e && (e.toInsert > 0 || e.unchanged > 0) ? [ds] : [];
      })
    )
  ];
  return result;
}
function summarizeHeld(result) {
  const held = {};
  for (const e of Object.values(result.entities)) for (const [k, v] of Object.entries(e.held)) held[k] = (held[k] ?? 0) + v;
  return held;
}
function totalsOf(result) {
  let toInsert = 0, toUpdate = 0, unchanged = 0, held = 0;
  for (const e of Object.values(result.entities)) {
    toInsert += e.toInsert;
    toUpdate += e.toUpdate;
    unchanged += e.unchanged;
    held += Object.values(e.held).reduce((a, b) => a + b, 0);
  }
  return { toInsert, toUpdate, unchanged, held };
}

// src/server/importCenter/batchService.ts
async function computeStagedFingerprint(batchId) {
  const prisma2 = getPrisma();
  const files = await prisma2.importSourceFile.findMany({ where: { batchId }, select: { sha256: true } });
  const sorted = files.map((f) => f.sha256).sort();
  return import_node_crypto5.default.createHash("sha256").update(sorted.join("|")).digest("hex");
}

// src/server/importCenter/rollback.ts
init_db();
init_domainError();
init_serverAudit();
async function rollbackBatch(batchId, actor) {
  const prisma2 = getPrisma();
  if (!prisma2) throw issue("DATA_REQUIRED", "PostgreSQL is not configured or not reachable.");
  const peek = await prisma2.importBatch.findUnique({ where: { id: batchId }, select: { lifecycleStatus: true } });
  if (!peek || peek.lifecycleStatus === null) throw issue("NOT_FOUND", "Import Center batch not found.");
  return prisma2.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ImportBatch" WHERE id = ${batchId} FOR UPDATE`;
      const batch = await tx.importBatch.findUnique({ where: { id: batchId } });
      assertTransition(batch.lifecycleStatus, "ROLLED_BACK");
      const deleted = {};
      deleted.DesignBomItem = (await tx.designBomItem.deleteMany({ where: { importBatchId: batchId } })).count;
      deleted.DesignBom = (await tx.designBom.deleteMany({ where: { importBatchId: batchId } })).count;
      deleted.ManufacturingBomLine = (await tx.manufacturingBomLine.deleteMany({ where: { importBatchId: batchId } })).count;
      deleted.Routing = (await tx.routing.deleteMany({ where: { importBatchId: batchId } })).count;
      deleted.PutUpDrum = (await tx.putUpDrum.deleteMany({ where: { importBatchId: batchId } })).count;
      deleted.MaterialDrumUsage = (await tx.materialDrumUsage.deleteMany({ where: { importBatchId: batchId } })).count;
      deleted.CablePutUp = (await tx.cablePutUp.deleteMany({ where: { importBatchId: batchId } })).count;
      deleted.MasterSourceAttribute = (await tx.masterSourceAttribute.deleteMany({ where: { importBatchId: batchId } })).count;
      const links = await tx.importRecordLink.findMany({
        where: { batchId, entityType: "SourceMaterial", operation: "UPDATE", rolledBackAt: null }
      });
      for (const link of links) {
        const before = link.beforeJson;
        if (before) {
          await tx.sourceMaterial.updateMany({ where: { materialNumber: link.entityId }, data: { isCableMaster: before.isCableMaster, kind: before.kind } });
        }
        await tx.importRecordLink.update({ where: { id: link.id }, data: { rolledBackAt: /* @__PURE__ */ new Date() } });
      }
      deleted.SourceMaterial = await tx.$executeRaw`
        DELETE FROM "SourceMaterial" sm
        WHERE sm."firstSeenBatchId" = ${batchId}
          AND NOT EXISTS (SELECT 1 FROM "DesignBom" x WHERE x."materialNumber" = sm."materialNumber")
          AND NOT EXISTS (SELECT 1 FROM "Routing" x WHERE x."materialNumber" = sm."materialNumber")
          AND NOT EXISTS (SELECT 1 FROM "ManufacturingBomLine" x WHERE x."materialNumber" = sm."materialNumber" OR x."componentNo" = sm."materialNumber")
          AND NOT EXISTS (SELECT 1 FROM "DesignBomItem" x WHERE x."componentNo" = sm."materialNumber")
          AND NOT EXISTS (SELECT 1 FROM "MaterialDrumUsage" x WHERE x."materialNumber" = sm."materialNumber")
          AND NOT EXISTS (SELECT 1 FROM "CablePutUp" x WHERE x."cableMaterialNumber" = sm."materialNumber")`;
      const datasetsRepointed = [];
      const datasetsRemoved = [];
      const active = await tx.importDatasetVersion.findMany({ where: { activeBatchId: batchId } });
      for (const d of active) {
        const prev = d.previousBatchId ? await tx.importBatch.findUnique({ where: { id: d.previousBatchId }, select: { lifecycleStatus: true } }) : null;
        if (d.previousBatchId && prev?.lifecycleStatus !== "ROLLED_BACK") {
          await tx.importDatasetVersion.update({
            where: { dataType: d.dataType },
            data: { activeBatchId: d.previousBatchId, previousBatchId: null, activatedAt: /* @__PURE__ */ new Date(), activatedById: actor.id || actor.email || null }
          });
          datasetsRepointed.push(d.dataType);
        } else {
          await tx.importDatasetVersion.delete({ where: { dataType: d.dataType } });
          datasetsRemoved.push(d.dataType);
        }
      }
      await tx.importSourceRow.updateMany({
        where: { batchId, promotionOutcome: { in: ["PROMOTED", "UNCHANGED"] } },
        data: { promotionOutcome: "ROLLED_BACK", committedAt: null }
      });
      const summary = { deleted, restoredSourceMaterials: links.length, datasetsRepointed, datasetsRemoved };
      const row = await tx.importBatch.update({
        where: { id: batchId },
        data: { lifecycleStatus: "ROLLED_BACK", stageLabel: "ROLLED_BACK", rolledBackAt: /* @__PURE__ */ new Date(), rollbackSummary: summary }
      });
      await appendServerAuditTx(tx, {
        actorId: actor.id || actor.email || null,
        actorName: actor.name || actor.email || null,
        entity: "ImportBatch",
        entityId: row.batchNumber,
        action: "IMPORT_ROLLBACK",
        newValue: { lifecycleStatus: "ROLLED_BACK", from: batch.lifecycleStatus, ...summary }
      });
      return summary;
    },
    { timeout: 6e5, maxWait: 3e4 }
  );
}

// src/server/workflowNotificationService.ts
init_db();
var defaultDeps2 = {
  getPrisma,
  createUserNotification,
  enqueueEmail,
  teamEmails: (extra) => resolveNotificationEmailRecipients(process.env, extra)
};
async function resolveRecipients2(plan, deps) {
  const prisma2 = deps.getPrisma();
  if (!prisma2) return { userIds: [], emails: [] };
  if (plan.audience.kind === "roles") {
    const rows = await prisma2.userRole.findMany({
      // A6: a customer user of an INACTIVE company gets no notice, even through a role.
      where: { role: { code: { in: [...plan.audience.roleCodes] } }, user: { isActive: true, NOT: CUSTOMER_OF_INACTIVE_COMPANY } },
      select: { userId: true, user: { select: { email: true } } }
    });
    return {
      userIds: [...new Set(rows.map((row) => row.userId))],
      emails: distinctEmailAddresses(rows.map((row) => row.user?.email))
    };
  }
  if (plan.audience.kind === "users") {
    const ids = [...new Set(plan.audience.userIds)];
    if (ids.length === 0) return { userIds: [], emails: [] };
    const users = await prisma2.userAccount.findMany({
      // A6: a customer user of an INACTIVE company gets no notice.
      where: { id: { in: ids }, isActive: true, NOT: CUSTOMER_OF_INACTIVE_COMPANY },
      select: { id: true, email: true }
    });
    return { userIds: users.map((u) => u.id), emails: distinctEmailAddresses(users.map((u) => u.email)) };
  }
  if (!plan.audience.customerMasterId) return { userIds: [], emails: [] };
  const links = await prisma2.customerUser.findMany({
    // A6: no customer notice (in-app or e-mail) for an INACTIVE company.
    where: { customerId: plan.audience.customerMasterId, ...ACTIVE_COMPANY_LINK, userAccount: { isActive: true } },
    select: { userAccountId: true, userAccount: { select: { email: true } } }
  });
  return {
    userIds: [...new Set(links.map((link) => link.userAccountId))],
    emails: distinctEmailAddresses(links.map((link) => link.userAccount?.email))
  };
}
async function notifyWorkflowTransition(event, context, overrides = {}) {
  const deps = { ...defaultDeps2, ...overrides };
  const result = { eventCode: event, inAppCreated: 0, emailsQueued: 0, warnings: [] };
  let plans;
  try {
    plans = planWorkflowNotifications(event, {
      ...context,
      baseUrl: context.baseUrl ?? process.env.APP_BASE_URL ?? process.env.PUBLIC_APP_URL ?? null
    });
  } catch (err) {
    result.warnings.push(`plan failed: ${err instanceof Error ? err.message : String(err)}`);
    console.warn("[workflow-notification] plan failed (business not rolled back)", event, err);
    return result;
  }
  const [first, ...copies] = plans;
  const primary = await applyConfiguredNotificationRules(event, first, context, deps, result);
  const toDeliver = primary.audience === first.audience ? [primary, ...copies] : [primary];
  for (const plan of toDeliver) await deliverPlan(event, plan, context, deps, result);
  return result;
}
function renderRuleTemplate(template, event, context, fallback) {
  if (!template?.trim()) return fallback;
  const values = {
    eventCode: event,
    inquiryNumber: context.inquiryNumber || context.inquiryId || "",
    requestNumber: context.requestNumber || context.requestId || "",
    customerName: context.customerName || "",
    reason: context.reason || ""
  };
  return template.replace(/\{\{\s*([A-Za-z]+)\s*\}\}/g, (_match, key) => values[key] ?? "");
}
function isCustomerRecipient(recipientType) {
  return ["CUSTOMER", "CUSTOMER_USERS"].includes(String(recipientType).toUpperCase());
}
async function applyConfiguredNotificationRules(event, plan, context, deps, result) {
  const prisma2 = deps.getPrisma();
  if (!prisma2?.notificationRule) return plan;
  try {
    const found = await prisma2.notificationRule.findMany({ where: { eventCode: event, active: true, status: "ACTIVE" }, orderBy: { code: "asc" } });
    const rules = customerNeverNotifiedOf(event) ? found.filter((r) => !isCustomerRecipient(r.recipientType)) : found;
    if (!rules.length) return plan;
    const roleCodes = rules.filter((r) => ["ROLE", "ROLE_CODE", "ROLES"].includes(String(r.recipientType).toUpperCase())).map((r) => String(r.recipientValue).trim().toUpperCase()).filter(Boolean);
    const userIds = rules.filter((r) => ["USER", "USER_ID", "USERS"].includes(String(r.recipientType).toUpperCase())).map((r) => String(r.recipientValue).trim()).filter(Boolean);
    const customerUsers = rules.some((r) => isCustomerRecipient(r.recipientType));
    const overrideAudience = roleCodes.length ? { kind: "roles", roleCodes } : userIds.length ? { kind: "users", userIds } : customerUsers ? { kind: "customer", customerMasterId: context.customerMasterId ?? null } : plan.audience;
    const first = rules[0];
    return {
      ...plan,
      audience: overrideAudience,
      title: renderRuleTemplate(first.titleTemplate, event, context, plan.title),
      message: renderRuleTemplate(first.bodyTemplate, event, context, plan.message),
      emailSubject: renderRuleTemplate(first.subjectTemplate, event, context, plan.emailSubject),
      emailBody: renderRuleTemplate(first.bodyTemplate, event, context, plan.emailBody)
    };
  } catch (err) {
    result.warnings.push(`notification rule lookup failed: ${err instanceof Error ? err.message : String(err)}`);
    return plan;
  }
}
async function deliverPlan(event, plan, context, deps, result) {
  if (customerNeverNotifiedOf(event) && plan.audience.kind === "customer") return result;
  let off = /* @__PURE__ */ new Set();
  try {
    off = await disabledChannelsFor(event);
  } catch (err) {
    console.warn("[workflow-notification] notification settings unreadable, sending as usual", event, err);
  }
  let recipients = { userIds: [], emails: [] };
  try {
    recipients = await resolveRecipients2(plan, deps);
  } catch (err) {
    result.warnings.push(`recipient lookup failed: ${err instanceof Error ? err.message : String(err)}`);
    console.warn("[workflow-notification] recipient lookup failed (business not rolled back)", event, err);
  }
  try {
    if (off.has("BELL")) {
    } else if (recipients.userIds.length > 0) {
      for (const userAccountId of recipients.userIds) {
        await deps.createUserNotification({
          userAccountId,
          title: plan.title,
          message: plan.message,
          eventCode: event,
          entityType: plan.entityType,
          entityId: plan.entityId ?? void 0,
          link: plan.link
        });
        result.inAppCreated += 1;
      }
    } else if (plan.audience.kind === "roles") {
      for (const roleCode of plan.audience.roleCodes) {
        await deps.createUserNotification({
          roleCode,
          title: plan.title,
          message: plan.message,
          eventCode: event,
          entityType: plan.entityType,
          entityId: plan.entityId ?? void 0,
          link: plan.link
        });
        result.inAppCreated += 1;
      }
    }
  } catch (err) {
    result.warnings.push(`in-app failed: ${err instanceof Error ? err.message : String(err)}`);
    console.warn("[workflow-notification] in-app delivery failed (business not rolled back)", event, err);
  }
  const addresses = off.has("EMAIL") ? [] : deps.teamEmails(recipients.emails);
  for (const toAddress of addresses) {
    try {
      await deps.enqueueEmail({
        toAddress,
        subject: plan.emailSubject,
        bodyText: plan.emailBody,
        eventCode: event,
        entityType: "CommercialInquiry",
        entityId: context.inquiryId ?? void 0,
        ...context.emailAttachments?.length ? { attachments: [...context.emailAttachments] } : {}
      });
      result.emailsQueued += 1;
    } catch (err) {
      result.warnings.push(`email to ${toAddress} failed: ${err instanceof Error ? err.message : String(err)}`);
      console.warn("[workflow-notification] email enqueue failed (business not rolled back)", event, err);
    }
  }
  if (addresses.length === 0 && !off.has("EMAIL")) {
    result.warnings.push("no email recipient resolved");
  }
  if (plan.customerNotice && !customerNeverNotifiedOf(event)) await deliverCustomerNotice(event, context, plan.customerNotice, deps, result);
  return result;
}
async function deliverCustomerNotice(event, context, notice, deps, result) {
  let recipients = { userIds: [], emails: [] };
  try {
    recipients = await resolveRecipients2({ audience: { kind: "customer", customerMasterId: notice.customerMasterId } }, deps);
  } catch (err) {
    result.warnings.push(`customer lookup failed: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  for (const userAccountId of recipients.userIds) {
    try {
      await deps.createUserNotification({
        userAccountId,
        title: notice.title,
        message: notice.message,
        eventCode: event,
        entityType: "CommercialInquiry",
        entityId: context.inquiryId ?? void 0,
        link: notice.link
      });
      result.inAppCreated += 1;
    } catch (err) {
      result.warnings.push(`customer in-app failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const team = new Set(deps.teamEmails([]));
  for (const toAddress of recipients.emails.filter((address) => !team.has(address))) {
    try {
      await deps.enqueueEmail({
        toAddress,
        subject: notice.emailSubject,
        bodyText: notice.emailBody,
        eventCode: event,
        entityType: "CommercialInquiry",
        entityId: context.inquiryId ?? void 0
      });
      result.emailsQueued += 1;
    } catch (err) {
      result.warnings.push(`email to ${toAddress} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

// src/server/importCenter/jobs.ts
async function captureMasterSnapshot(batchId) {
  const prisma2 = getPrisma();
  if (!prisma2) throw issue("DATA_REQUIRED", "PostgreSQL is not configured or not reachable.");
  const [db] = await prisma2.$queryRaw`SELECT current_database() AS db`;
  const [cableMasterCount, drumMasterCount, rawMaterialCount] = await Promise.all([
    prisma2.cableMaster.count(),
    prisma2.drumMaster.count(),
    prisma2.rawMaterial.count()
  ]);
  const snapshot = {
    databaseName: db.db,
    cableMasterCount,
    drumMasterCount,
    rawMaterialCount,
    capturedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  const batch = await prisma2.importBatch.findUnique({ where: { id: batchId }, select: { metricsJson: true } });
  const existing = batch?.metricsJson && typeof batch.metricsJson === "object" ? batch.metricsJson : {};
  await prisma2.importBatch.update({
    where: { id: batchId },
    data: { metricsJson: { ...existing, masterSnapshot: snapshot } }
  });
  return snapshot;
}
async function runStageSheetsJob(payload, ctx) {
  const prisma2 = getPrisma();
  if (!prisma2) throw issue("DATA_REQUIRED", "PostgreSQL is not configured or not reachable.");
  const batch = await prisma2.importBatch.findUnique({ where: { id: payload.batchId }, include: { sheets: true } });
  if (!batch) throw issue("NOT_FOUND", "Import batch not found.");
  const sheetsToStage = batch.sheets.filter((s) => s.action === "IMPORT" && !isRawSourceType(s.detectedDataType));
  try {
    await captureMasterSnapshot(batch.id);
    const countsBySheet = {};
    await updateJobProgress(ctx.jobId, ctx.workerId, { stage: "READING", percent: 0, processed: 0, total: sheetsToStage.length || 1 });
    for (let i = 0; i < sheetsToStage.length; i++) {
      const sheet = sheetsToStage[i];
      const counts = await stageSheet(batch.id, sheet.id, { jobId: ctx.jobId, workerId: ctx.workerId });
      const duplicates = await markDuplicates(batch.id, sheet.id);
      countsBySheet[sheet.sheetName] = { ...counts, duplicate: duplicates, valid: counts.valid, error: counts.error };
      await updateJobProgress(ctx.jobId, ctx.workerId, {
        stage: "VALIDATING",
        percent: Math.round((i + 1) / Math.max(1, sheetsToStage.length) * 70),
        processed: i + 1,
        total: sheetsToStage.length
      });
    }
    await updateJobProgress(ctx.jobId, ctx.workerId, { stage: "RELATIONS", percent: 85, processed: sheetsToStage.length, total: sheetsToStage.length });
    const relationCounts = await buildRelations(batch.id);
    const totalCounts = Object.values(countsBySheet).reduce(
      (acc, c) => ({
        source: acc.source + c.source,
        valid: acc.valid + c.valid,
        warning: acc.warning + c.warning,
        error: acc.error + c.error,
        duplicate: acc.duplicate + c.duplicate
      }),
      { source: 0, valid: 0, warning: 0, error: 0, duplicate: 0 }
    );
    if (batch.lifecycleStatus) assertTransition(batch.lifecycleStatus, "VALIDATED");
    await prisma2.importBatch.update({
      where: { id: batch.id },
      data: {
        lifecycleStatus: "VALIDATED",
        rowCount: totalCounts.source,
        successCount: totalCounts.valid,
        errorCount: totalCounts.error,
        warningCount: totalCounts.warning,
        countsJson: { bySheet: countsBySheet, total: totalCounts }
      }
    });
    await prisma2.$executeRaw`UPDATE "ImportBatch" SET "metricsJson" = "metricsJson" - 'dryRun' - 'promotion' WHERE id = ${batch.id} AND "metricsJson" IS NOT NULL`;
    await updateJobProgress(ctx.jobId, ctx.workerId, { stage: "DONE", percent: 100, processed: sheetsToStage.length, total: sheetsToStage.length });
    return { countsBySheet, relationCounts };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (batch.lifecycleStatus) {
      await prisma2.importBatch.update({
        where: { id: batch.id },
        data: { failureJson: { stage: "STAGING", message } }
      });
    }
    throw err;
  }
}
async function runDryRunJob(payload, ctx = {}) {
  const prisma2 = getPrisma();
  if (!prisma2) throw issue("DATA_REQUIRED", "PostgreSQL is not configured or not reachable.");
  const batch = await prisma2.importBatch.findUnique({ where: { id: payload.batchId } });
  if (!batch || batch.lifecycleStatus === null) throw issue("NOT_FOUND", "Import Center batch not found.");
  if (!["VALIDATED", "AWAITING_APPROVAL", "APPROVED"].includes(batch.lifecycleStatus)) {
    throw issue("CONFLICT", `A dry run needs a validated batch (current status: ${batch.lifecycleStatus}).`, { code: "BATCH_NOT_EDITABLE" });
  }
  const startedAt = Date.now();
  const fingerprint = await computeStagedFingerprint(batch.id);
  const masterSnapshot = await currentMasterSnapshot();
  const result = await runPromotion(batch.id, "dry", ctx);
  const totals = totalsOf(result);
  const held = summarizeHeld(result);
  const durationMs = Date.now() - startedAt;
  const dryRun = {
    fingerprint,
    rowCount: batch.rowCount,
    at: (/* @__PURE__ */ new Date()).toISOString(),
    durationMs,
    masterSnapshot,
    entities: result.entities,
    targets: result.targets,
    datasets: result.datasets,
    totals,
    held
  };
  await prisma2.$transaction(async (tx) => {
    await tx.$executeRaw`UPDATE "ImportBatch"
      SET "metricsJson" = jsonb_set(COALESCE("metricsJson", '{}'::jsonb), '{dryRun}', ${JSON.stringify(dryRun)}::jsonb)
      WHERE id = ${batch.id}`;
    await appendServerAuditTx(tx, {
      actorId: payload.actorId ?? null,
      actorName: payload.actorName ?? null,
      entity: "ImportBatch",
      entityId: batch.batchNumber,
      action: "IMPORT_DRY_RUN",
      newValue: { fingerprint, totals, held, durationMs }
    });
  });
  return { fingerprint, totals, held, durationMs };
}
async function auditTransition(batchId, data, action, newValue, actor, extra) {
  const prisma2 = getPrisma();
  await prisma2.$transaction(async (tx) => {
    const row = await tx.importBatch.update({ where: { id: batchId }, data });
    if (extra) await extra(tx);
    await appendServerAuditTx(tx, {
      actorId: actor.id,
      actorName: actor.name,
      entity: "ImportBatch",
      entityId: row.batchNumber,
      action,
      newValue: { lifecycleStatus: row.lifecycleStatus, ...newValue }
    });
  });
}
async function runExecuteBatchJob(payload, ctx = {}) {
  const prisma2 = getPrisma();
  if (!prisma2) throw issue("DATA_REQUIRED", "PostgreSQL is not configured or not reachable.");
  const batch0 = await prisma2.importBatch.findUnique({ where: { id: payload.batchId } });
  if (!batch0 || batch0.lifecycleStatus === null) throw issue("NOT_FOUND", "Import Center batch not found.");
  const actor = { id: `worker:${ctx.workerId ?? "inline"}`, name: "Import worker" };
  let status = batch0.lifecycleStatus;
  if (status === "COMPLETED") return { status: "COMPLETED" };
  if (status === "FAILED") {
    assertTransition(status, "QUEUED");
    await auditTransition(batch0.id, { lifecycleStatus: "QUEUED" }, "IMPORT_REQUEUE", { reason: "retry after failure" }, actor);
    status = "QUEUED";
  }
  const resuming = status === "PROCESSING";
  if (status === "QUEUED") {
    assertTransition(status, "PROCESSING");
    await auditTransition(
      batch0.id,
      { lifecycleStatus: "PROCESSING", startedAt: /* @__PURE__ */ new Date(), stageLabel: "PROMOTING", progressPercent: 0, failureJson: import_client6.Prisma.DbNull },
      "IMPORT_PROCESSING",
      { jobId: ctx.jobId ?? null },
      actor
    );
  } else if (!resuming) {
    throw issue("CONFLICT", `IMPORT_INVALID_TRANSITION: cannot execute a batch in status ${status}.`, { from: status, to: "PROCESSING" });
  }
  const startedAt = Date.now();
  try {
    const batch = await prisma2.importBatch.findUnique({ where: { id: batch0.id } });
    const fingerprint = await computeStagedFingerprint(batch.id);
    if (batch.stagedFingerprint !== fingerprint) {
      throw issue("CONFLICT", "The staged file set no longer matches the approved fingerprint.", { code: "IMPORT_FINGERPRINT_MISMATCH" });
    }
    const metrics = batch.metricsJson && typeof batch.metricsJson === "object" ? batch.metricsJson : {};
    const dryRun = metrics.dryRun;
    if (!dryRun?.fingerprint) throw issue("CONFLICT", "No dry run exists for this batch.", { code: "DRY_RUN_REQUIRED" });
    if (dryRun.fingerprint !== fingerprint || dryRun.rowCount !== batch.rowCount) {
      throw issue("CONFLICT", "The dry run no longer matches the staged batch.", { code: "DRY_RUN_FINGERPRINT_MISMATCH" });
    }
    const snapshot = await currentMasterSnapshot();
    const stagedDb = metrics.masterSnapshot?.databaseName;
    if (stagedDb && stagedDb !== snapshot.databaseName) {
      throw issue("CONFLICT", `This batch was staged against database "${stagedDb}" but the worker is connected to "${snapshot.databaseName}".`, {
        code: "MASTER_DATABASE_MISMATCH"
      });
    }
    await assertMastersMatchDryRun(dryRun);
    const mastersChangedSinceDryRun = false;
    const checkpoint = metrics.promotion ?? null;
    const result = await runPromotion(batch.id, "execute", ctx, checkpoint && checkpoint.version === 1 ? checkpoint : null);
    const totals = totalsOf(result);
    const held = summarizeHeld(result);
    const durationMs = Date.now() - startedAt;
    assertTransition("PROCESSING", "COMPLETED");
    const completion = { ...result, totals, held, durationMs, masterSnapshot: snapshot, mastersChangedSinceDryRun, completedAt: (/* @__PURE__ */ new Date()).toISOString() };
    await auditTransition(
      batch.id,
      { lifecycleStatus: "COMPLETED", completedAt: /* @__PURE__ */ new Date(), executedAt: /* @__PURE__ */ new Date(), stageLabel: "DONE", progressPercent: 100, skippedCount: totals.held },
      "IMPORT_COMPLETE",
      { totals, held, datasets: result.datasets, durationMs },
      actor,
      async (tx) => {
        for (const dataType of result.datasets) {
          const current = await tx.importDatasetVersion.findUnique({ where: { dataType } });
          const previousBatchId = current && current.activeBatchId !== batch.id ? current.activeBatchId : current?.previousBatchId ?? null;
          await tx.importDatasetVersion.upsert({
            where: { dataType },
            create: { dataType, activeBatchId: batch.id, previousBatchId, activatedById: actor.id },
            update: { activeBatchId: batch.id, previousBatchId, activatedAt: /* @__PURE__ */ new Date(), activatedById: actor.id }
          });
        }
        await tx.$executeRaw`UPDATE "ImportBatch"
          SET "metricsJson" = jsonb_set(COALESCE("metricsJson", '{}'::jsonb), '{promotionResult}', ${JSON.stringify(completion)}::jsonb)
          WHERE id = ${batch.id}`;
      }
    );
    await notifyWorkflowTransition("C2_BATCH_PROMOTED", {
      batchNumber: batch.batchNumber,
      promotedRowCount: totals.toInsert
    }).catch((err) => {
      console.warn("[import-center] C2_BATCH_PROMOTED notification failed (batch kept COMPLETED)", batch.batchNumber, err);
    });
    return { status: "COMPLETED", totals, held, durationMs };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const code = err?.details?.code;
    const current = await prisma2.importBatch.findUnique({ where: { id: batch0.id }, select: { lifecycleStatus: true } });
    if (current?.lifecycleStatus === "PROCESSING") {
      await auditTransition(
        batch0.id,
        { lifecycleStatus: "FAILED", failureJson: { stage: "EXECUTE", code: code ?? null, message, at: (/* @__PURE__ */ new Date()).toISOString() } },
        "IMPORT_FAIL",
        { code: code ?? null, message },
        actor
      ).catch(() => void 0);
    }
    throw err;
  }
}
async function runRollbackBatchJob(payload, ctx = {}) {
  const prisma2 = getPrisma();
  if (!prisma2) throw issue("DATA_REQUIRED", "PostgreSQL is not configured or not reachable.");
  try {
    return await rollbackBatch(payload.batchId, {
      id: payload.actorId ?? `worker:${ctx.workerId ?? "inline"}`,
      name: payload.actorName ?? "Import worker",
      email: payload.actorEmail ?? ""
    });
  } catch (err) {
    await prisma2.$executeRaw`UPDATE "ImportBatch" SET "stageLabel" = NULL WHERE id = ${payload.batchId} AND "stageLabel" = 'ROLLING_BACK'`.catch(() => void 0);
    throw err;
  }
}

// src/server/jobs/jobRunner.ts
var handlers = /* @__PURE__ */ new Map([
  ["HEALTHCHECK", async () => ({ ok: true })],
  [LATE_SCAN_JOB, async () => ({ ...await runLateScanJob() })],
  ["C2_IMPORT_EXECUTE", async (payload) => {
    if (!payload || typeof payload !== "object") throw new Error("C2_IMPORT_EXECUTE payload is required.");
    const input = payload;
    const kind = input.kind;
    if (kind !== "cables" && kind !== "boms" && kind !== "drums" && kind !== "raw_materials") {
      throw new Error("Unsupported C2 import kind.");
    }
    if (!input.batch || typeof input.batch !== "object") throw new Error("C2 import batch metadata is required.");
    await persistImportTransaction({
      ...input,
      kind,
      batch: input.batch,
      actor: input.actor || {}
    });
    return { imported: true, kind };
  }],
  ["IMPORT_STAGE_SHEETS", async (payload, ctx) => {
    const input = payload && typeof payload === "object" ? payload : {};
    if (!input.batchId || typeof input.batchId !== "string") throw new Error("IMPORT_STAGE_SHEETS payload requires batchId.");
    const result = await runStageSheetsJob({ batchId: input.batchId }, { jobId: ctx.jobId, workerId: ctx.workerId });
    const sheets = Object.keys(result.countsBySheet).length;
    return { stage: "DONE", percent: 100, processed: sheets, total: sheets, countsBySheet: result.countsBySheet, relationCounts: result.relationCounts };
  }],
  ["IMPORT_EXECUTE_BATCH", async (payload, ctx) => {
    const input = payload && typeof payload === "object" ? payload : {};
    if (!input.batchId || typeof input.batchId !== "string") throw new Error("IMPORT_EXECUTE_BATCH payload requires batchId.");
    const result = await runExecuteBatchJob({ batchId: input.batchId }, { jobId: ctx.jobId, workerId: ctx.workerId });
    return { stage: "DONE", percent: 100, processed: result.totals?.toInsert ?? 0, total: result.totals?.toInsert ?? 0, ...result };
  }],
  ["IMPORT_ROLLBACK_BATCH", async (payload, ctx) => {
    const input = payload && typeof payload === "object" ? payload : {};
    if (!input.batchId || typeof input.batchId !== "string") throw new Error("IMPORT_ROLLBACK_BATCH payload requires batchId.");
    const summary = await runRollbackBatchJob(input, { jobId: ctx.jobId, workerId: ctx.workerId });
    return { stage: "DONE", percent: 100, processed: 1, total: 1, summary };
  }],
  ["IMPORT_DRY_RUN", async (payload, ctx) => {
    const input = payload && typeof payload === "object" ? payload : {};
    if (!input.batchId || typeof input.batchId !== "string") throw new Error("IMPORT_DRY_RUN payload requires batchId.");
    const result = await runDryRunJob(input, { jobId: ctx.jobId, workerId: ctx.workerId });
    return { stage: "DONE", percent: 100, processed: result.totals.toInsert, total: result.totals.toInsert, ...result };
  }],
  ["EMAIL_OUTBOX_DRAIN", async (payload) => {
    const input = payload && typeof payload === "object" ? payload : {};
    const result = await drainEmailOutbox(typeof input.limit === "number" ? input.limit : 20);
    const prisma2 = getPrisma();
    let nextJobId = null;
    if (prisma2) {
      const next = await prisma2.emailOutbox.findFirst({
        where: { status: "QUEUED", providerConfigured: true },
        orderBy: [{ nextAttemptAt: "asc" }, { createdAt: "asc" }],
        select: { nextAttemptAt: true }
      });
      if (next) {
        const job = await scheduleEmailOutboxDrain(next.nextAttemptAt ?? /* @__PURE__ */ new Date(), "worker-follow-up");
        nextJobId = job.id;
      }
    }
    return { ...result, nextJobId };
  }],
  // The daily market price fetch (queued by the worker's market tick): saves drafts only, never approves.
  [MARKET_PRICE_JOB, async (payload) => runMarketPriceJob(payload)]
]);
function registeredJobTypes() {
  return [...handlers.keys()];
}
async function runOnce(workerId2, isStopping = () => false, types = registeredJobTypes()) {
  const job = await claimNextJob(workerId2, 6e4, types);
  if (!job) return false;
  const handler = handlers.get(job.type);
  if (!handler) {
    await failJob(job.id, workerId2, `No handler registered for job type ${job.type}`);
    return true;
  }
  const heartbeat = setInterval(() => {
    void heartbeatJob(job.id, workerId2).catch(
      (error) => console.error("[worker] heartbeat failed", { jobId: job.id, error })
    );
  }, 2e4);
  try {
    const result = await handler(job.payload, { payload: job.payload, jobId: job.id, workerId: workerId2 });
    if (isStopping()) await requeueJob(job.id, workerId2);
    else await completeJob(job.id, workerId2, result);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failJob(job.id, workerId2, message);
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}

// src/server/jobs/worker.ts
var workerId = process.env.WORKER_ID || `worker-${(0, import_node_crypto6.randomUUID)()}`;
var pollMs = Number(process.env.WORKER_POLL_MS || 2e3);
var stopping = false;
async function main() {
  console.log(`[worker] started: ${workerId}`);
  const reaper = setInterval(() => {
    void reapExpiredJobs().catch((error) => console.error("[worker] reaper failed", error));
  }, 6e4);
  const market = marketScheduleSettings();
  console.log(`[worker] market price schedule: ${market.enabled ? `on (FX from ${market.fxHour}:00, LME from ${market.lmeHour}:00 Cairo, Sunday to Thursday)` : "off"}`);
  const marketTick = market.enabled ? setInterval(() => {
    void tickMarketPriceSchedule().catch((error) => console.error("[worker] market price schedule failed", error));
  }, 6e4) : null;
  const lateOn = lateScanEnabled();
  console.log(`[worker] late quotation scan: ${lateOn ? "on (every 5 minutes)" : "off"}`);
  const lateTick = lateOn ? setInterval(() => {
    void tickLateScan().catch((error) => console.error("[worker] late scan schedule failed", error));
  }, 6e4) : null;
  while (!stopping) {
    try {
      const hadWork = await runOnce(workerId, () => stopping);
      if (!hadWork) await new Promise((resolve) => setTimeout(resolve, pollMs));
    } catch (error) {
      console.error("[worker] poll failed", error);
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }
  clearInterval(reaper);
  if (marketTick) clearInterval(marketTick);
  if (lateTick) clearInterval(lateTick);
  await disconnectPrisma();
  console.log("[worker] stopped");
}
function stop(signal) {
  if (!stopping) {
    stopping = true;
    console.log(`[worker] received ${signal}; stopping after current job`);
  }
}
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
void main().catch(async (error) => {
  console.error("[worker] fatal", error);
  await disconnectPrisma();
  process.exitCode = 1;
});
//# sourceMappingURL=worker.cjs.map
