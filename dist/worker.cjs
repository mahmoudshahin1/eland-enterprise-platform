// src/server/jobs/worker.ts
var import_node_crypto = require("node:crypto");

// src/server/db.ts
var import_client = require("@prisma/client");
var prisma;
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
    url += (url.includes("?") ? "&" : "?") + "sslmode=require";
  }
  if (!url.includes("connect_timeout=")) {
    url += (url.includes("?") ? "&" : "?") + "connect_timeout=15";
  }
  return url;
}
function getPrisma() {
  if (!process.env.DATABASE_URL) return null;
  if (prisma === void 0) {
    const normalizedUrl = normalizeDatabaseUrl(process.env.DATABASE_URL);
    if (normalizedUrl && normalizedUrl !== process.env.DATABASE_URL) {
      process.env.DATABASE_URL = normalizedUrl;
    }
    prisma = new import_client.PrismaClient({
      datasources: normalizedUrl ? { db: { url: normalizedUrl } } : void 0,
      transactionOptions: {
        maxWait: 15e3,
        timeout: 6e4
      }
    });
  }
  return prisma;
}
async function disconnectPrisma() {
  if (prisma) {
    await prisma.$disconnect();
    prisma = void 0;
  }
}

// src/server/jobs/jobQueue.ts
var import_client2 = require("@prisma/client");
function requirePrisma() {
  const prisma2 = getPrisma();
  if (!prisma2) throw new Error("PostgreSQL is not configured or not reachable.");
  return prisma2;
}
async function claimNextJob(workerId2, leaseMs = 6e4) {
  const prisma2 = requirePrisma();
  const now = /* @__PURE__ */ new Date();
  const leaseUntil = new Date(now.getTime() + leaseMs);
  return prisma2.$transaction(async (tx) => {
    const candidate = await tx.backgroundJob.findFirst({
      where: {
        OR: [
          { status: import_client2.BackgroundJobStatus.QUEUED, runAfter: { lte: now } },
          { status: import_client2.BackgroundJobStatus.RUNNING, leaseUntil: { lt: now } }
        ],
        cancelRequestedAt: null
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
  return prisma2.backgroundJob.updateMany({
    where: { id, leaseOwner: workerId2 },
    data: { status: terminal ? import_client2.BackgroundJobStatus.FAILED : import_client2.BackgroundJobStatus.QUEUED, lastError: error, leaseUntil: null, leaseOwner: null }
  });
}

// src/server/jobs/worker.ts
var handlers = /* @__PURE__ */ new Map([
  ["HEALTHCHECK", async () => ({ ok: true })]
]);
var workerId = process.env.WORKER_ID || `worker-${(0, import_node_crypto.randomUUID)()}`;
var pollMs = Number(process.env.WORKER_POLL_MS || 2e3);
var stopping = false;
async function runOnce() {
  const job = await claimNextJob(workerId);
  if (!job) return false;
  const handler = handlers.get(job.type);
  if (!handler) {
    await failJob(job.id, workerId, `No handler registered for job type ${job.type}`);
    return true;
  }
  const heartbeat = setInterval(() => {
    void heartbeatJob(job.id, workerId).catch(
      (error) => console.error("[worker] heartbeat failed", { jobId: job.id, error })
    );
  }, 2e4);
  try {
    const result = await handler(job.payload);
    await completeJob(job.id, workerId, result);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failJob(job.id, workerId, message);
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}
async function main() {
  console.log(`[worker] started: ${workerId}`);
  while (!stopping) {
    try {
      const hadWork = await runOnce();
      if (!hadWork) await new Promise((resolve) => setTimeout(resolve, pollMs));
    } catch (error) {
      console.error("[worker] poll failed", error);
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }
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
