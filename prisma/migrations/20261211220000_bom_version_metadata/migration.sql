CREATE TABLE IF NOT EXISTS "BomVersion" (
  "id" TEXT NOT NULL,
  "cableMaterialNumber" TEXT NOT NULL,
  "versionNo" INTEGER NOT NULL,
  "label" TEXT,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "effectiveFrom" TIMESTAMP(3),
  "effectiveTo" TIMESTAMP(3),
  "source" TEXT NOT NULL DEFAULT 'LEGACY',
  "sourceJobId" TEXT,
  "approvedById" TEXT,
  "approvedAt" TIMESTAMP(3),
  "supersededById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BomVersion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BomVersion_cableMaterialNumber_fkey" FOREIGN KEY ("cableMaterialNumber") REFERENCES "CableMaster"("materialNumber") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "BomVersion_cableMaterialNumber_versionNo_key" ON "BomVersion"("cableMaterialNumber", "versionNo");
CREATE INDEX IF NOT EXISTS "BomVersion_cableMaterialNumber_status_idx" ON "BomVersion"("cableMaterialNumber", "status");
CREATE INDEX IF NOT EXISTS "BomVersion_effectiveFrom_effectiveTo_idx" ON "BomVersion"("effectiveFrom", "effectiveTo");

CREATE TABLE IF NOT EXISTS "BomVersionMigrationIssue" (
  "id" TEXT NOT NULL,
  "cableMaterialNumber" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "detail" TEXT NOT NULL,
  "resolvedAt" TIMESTAMP(3),
  "resolvedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BomVersionMigrationIssue_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "BomVersionMigrationIssue_cableMaterialNumber_idx" ON "BomVersionMigrationIssue"("cableMaterialNumber");
CREATE INDEX IF NOT EXISTS "BomVersionMigrationIssue_resolvedAt_idx" ON "BomVersionMigrationIssue"("resolvedAt");

ALTER TABLE "CustomerCableAssignment" ADD COLUMN IF NOT EXISTS "pinnedBomVersion" INTEGER;

INSERT INTO "BomVersion" ("id", "cableMaterialNumber", "versionNo", "label", "status", "source", "approvedAt")
SELECT md5(random()::text || clock_timestamp()::text || x."cableMaterialNumber" || x."versionNo"), x."cableMaterialNumber", x."versionNo", 'Legacy BOM v' || x."versionNo", 'APPROVED', 'LEGACY', CURRENT_TIMESTAMP
FROM (
  SELECT DISTINCT "cableMaterialNumber", "bomVersion" AS "versionNo" FROM "CableBomLine"
  UNION
  SELECT DISTINCT "cableMaterialNumber", "bomVersion" AS "versionNo" FROM "GovernedBomLine"
) x
ON CONFLICT ("cableMaterialNumber", "versionNo") DO NOTHING;
