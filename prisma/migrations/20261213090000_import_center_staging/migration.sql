-- Import Center (generic import framework) staging layer.
-- docs/superpowers/plans/2026-12-12-c2-import-center.md Task 1.
-- Additive only: no existing column, table, or row is dropped, renamed, or rewritten.

-- Enum additions (additive; old values are never removed).
ALTER TYPE "RecordStatus" ADD VALUE IF NOT EXISTS 'REVIEW';
ALTER TYPE "ImportKind" ADD VALUE IF NOT EXISTS 'staged_workbook';

-- New lifecycle enum for the Import Center flow. Legacy ImportBatch rows keep lifecycleStatus NULL.
CREATE TYPE "ImportLifecycleStatus" AS ENUM (
  'DRAFT', 'VALIDATED', 'AWAITING_APPROVAL', 'APPROVED', 'QUEUED', 'PROCESSING',
  'COMPLETED', 'REJECTED', 'FAILED', 'CANCELLED', 'ROLLED_BACK'
);

-- Additive columns on the existing ImportBatch table.
ALTER TABLE "ImportBatch"
  ADD COLUMN "lifecycleStatus" "ImportLifecycleStatus",
  ADD COLUMN "profileId" TEXT,
  ADD COLUMN "stagedFingerprint" TEXT,
  ADD COLUMN "submittedAt" TIMESTAMP(3),
  ADD COLUMN "submittedById" TEXT,
  ADD COLUMN "rejectedAt" TIMESTAMP(3),
  ADD COLUMN "rejectedById" TEXT,
  ADD COLUMN "rejectionReason" TEXT,
  ADD COLUMN "queuedJobId" TEXT,
  ADD COLUMN "startedAt" TIMESTAMP(3),
  ADD COLUMN "completedAt" TIMESTAMP(3),
  ADD COLUMN "failureJson" JSONB,
  ADD COLUMN "metricsJson" JSONB,
  ADD COLUMN "countsJson" JSONB,
  ADD COLUMN "stageLabel" TEXT,
  ADD COLUMN "progressPercent" INTEGER;

CREATE INDEX "ImportBatch_lifecycleStatus_idx" ON "ImportBatch"("lifecycleStatus");
CREATE INDEX "ImportBatch_stagedFingerprint_idx" ON "ImportBatch"("stagedFingerprint");

-- Only one AWAITING_APPROVAL/APPROVED/QUEUED/PROCESSING/COMPLETED batch may hold a given fingerprint
-- at a time (Review Focus #4): a rolled-back or rejected/cancelled/failed batch frees the fingerprint
-- for re-import. Prisma schema.prisma cannot express a partial unique index, so this exists only here
-- (same drift pattern already accepted for ImportBatch_idempotencyKey_key in 20261211230000_import_provenance).
CREATE UNIQUE INDEX "ImportBatch_active_fingerprint_key"
  ON "ImportBatch"("stagedFingerprint")
  WHERE "lifecycleStatus" IN ('AWAITING_APPROVAL', 'APPROVED', 'QUEUED', 'PROCESSING', 'COMPLETED');

-- StoredFile / Customer back-relations (no new columns there; FKs below reference their existing PKs).

CREATE TABLE "ImportSourceFile" (
  "id" TEXT NOT NULL,
  "batchId" TEXT NOT NULL,
  "storedFileId" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  "fingerprintJson" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ImportSourceFile_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ImportSourceFile_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ImportSourceFile_storedFileId_fkey" FOREIGN KEY ("storedFileId") REFERENCES "StoredFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ImportSourceFile_batchId_sha256_key" ON "ImportSourceFile"("batchId", "sha256");
CREATE INDEX "ImportSourceFile_sha256_idx" ON "ImportSourceFile"("sha256");

CREATE TABLE "ImportSourceSheet" (
  "id" TEXT NOT NULL,
  "fileId" TEXT NOT NULL,
  "batchId" TEXT NOT NULL,
  "sheetName" TEXT NOT NULL,
  "sheetIndex" INTEGER NOT NULL,
  "rowCount" INTEGER NOT NULL,
  "maxColumns" INTEGER NOT NULL,
  "excludedReason" TEXT,
  "detectedDataType" TEXT,
  "detectionConfidence" DOUBLE PRECISION,
  "headerRowNumber" INTEGER,
  "headerConfidence" DOUBLE PRECISION,
  "selectedDataType" TEXT,
  "action" TEXT NOT NULL DEFAULT 'IGNORE',
  "columnsJson" JSONB NOT NULL,
  "sampleJson" JSONB NOT NULL,
  "countsJson" JSONB,
  "stagedAt" TIMESTAMP(3),
  CONSTRAINT "ImportSourceSheet_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ImportSourceSheet_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "ImportSourceFile"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ImportSourceSheet_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ImportSourceSheet_fileId_sheetIndex_key" ON "ImportSourceSheet"("fileId", "sheetIndex");
CREATE INDEX "ImportSourceSheet_batchId_idx" ON "ImportSourceSheet"("batchId");

CREATE TABLE "ImportSourceRow" (
  "id" BIGSERIAL NOT NULL,
  "batchId" TEXT NOT NULL,
  "sheetId" TEXT NOT NULL,
  "rowNumber" INTEGER NOT NULL,
  "rawJson" JSONB NOT NULL,
  "normalizedJson" JSONB,
  "primaryKey" TEXT,
  "status" TEXT NOT NULL,
  "issueCount" INTEGER NOT NULL DEFAULT 0,
  "committedAt" TIMESTAMP(3),
  CONSTRAINT "ImportSourceRow_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ImportSourceRow_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ImportSourceRow_sheetId_fkey" FOREIGN KEY ("sheetId") REFERENCES "ImportSourceSheet"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ImportSourceRow_sheetId_rowNumber_key" ON "ImportSourceRow"("sheetId", "rowNumber");
CREATE INDEX "ImportSourceRow_batchId_status_idx" ON "ImportSourceRow"("batchId", "status");
CREATE INDEX "ImportSourceRow_sheetId_primaryKey_idx" ON "ImportSourceRow"("sheetId", "primaryKey");

CREATE TABLE "SourceColumnMapping" (
  "id" TEXT NOT NULL,
  "batchId" TEXT NOT NULL,
  "sheetId" TEXT NOT NULL,
  "sourceColumnKey" TEXT NOT NULL,
  "sourceHeader" TEXT NOT NULL,
  "sourceIndex" INTEGER NOT NULL,
  "targetField" TEXT,
  "confidence" DOUBLE PRECISION NOT NULL,
  "matchReason" TEXT NOT NULL,
  "ambiguous" BOOLEAN NOT NULL DEFAULT false,
  "status" TEXT NOT NULL DEFAULT 'PROPOSED',
  "confirmedById" TEXT,
  "confirmedAt" TIMESTAMP(3),
  "valueMapJson" JSONB,
  CONSTRAINT "SourceColumnMapping_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SourceColumnMapping_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SourceColumnMapping_sheetId_fkey" FOREIGN KEY ("sheetId") REFERENCES "ImportSourceSheet"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SourceColumnMapping_sheetId_sourceColumnKey_key" ON "SourceColumnMapping"("sheetId", "sourceColumnKey");

CREATE TABLE "ValidationIssue" (
  "id" BIGSERIAL NOT NULL,
  "batchId" TEXT NOT NULL,
  "sheetId" TEXT NOT NULL,
  "rowId" BIGINT,
  "rowNumber" INTEGER,
  "severity" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "field" TEXT,
  "sourceColumn" TEXT,
  "value" TEXT,
  "message" TEXT NOT NULL,
  CONSTRAINT "ValidationIssue_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ValidationIssue_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ValidationIssue_sheetId_fkey" FOREIGN KEY ("sheetId") REFERENCES "ImportSourceSheet"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ValidationIssue_rowId_fkey" FOREIGN KEY ("rowId") REFERENCES "ImportSourceRow"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ValidationIssue_batchId_severity_idx" ON "ValidationIssue"("batchId", "severity");
CREATE INDEX "ValidationIssue_sheetId_rowNumber_idx" ON "ValidationIssue"("sheetId", "rowNumber");

CREATE TABLE "ImportRelation" (
  "id" BIGSERIAL NOT NULL,
  "batchId" TEXT NOT NULL,
  "relationType" TEXT NOT NULL,
  "fromType" TEXT NOT NULL,
  "fromKey" TEXT NOT NULL,
  "toType" TEXT NOT NULL,
  "toKey" TEXT NOT NULL,
  "sourceRowId" BIGINT,
  "resolved" BOOLEAN NOT NULL DEFAULT false,
  "resolvedEntityId" TEXT,
  CONSTRAINT "ImportRelation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ImportRelation_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ImportRelation_sourceRowId_fkey" FOREIGN KEY ("sourceRowId") REFERENCES "ImportSourceRow"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "ImportRelation_batchId_relationType_idx" ON "ImportRelation"("batchId", "relationType");
CREATE INDEX "ImportRelation_fromType_fromKey_idx" ON "ImportRelation"("fromType", "fromKey");
CREATE INDEX "ImportRelation_toType_toKey_idx" ON "ImportRelation"("toType", "toKey");

CREATE TABLE "ImportProfile" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "dataType" TEXT NOT NULL,
  "isBuiltIn" BOOLEAN NOT NULL DEFAULT false,
  "version" INTEGER NOT NULL DEFAULT 1,
  "sheetNamePatternsJson" JSONB NOT NULL,
  "headerAliasesJson" JSONB NOT NULL,
  "mappingJson" JSONB NOT NULL,
  "valueMapsJson" JSONB NOT NULL,
  "requiredOverridesJson" JSONB,
  "createdById" TEXT,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "archivedAt" TIMESTAMP(3),
  CONSTRAINT "ImportProfile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ImportProfile_code_key" ON "ImportProfile"("code");
CREATE INDEX "ImportProfile_dataType_idx" ON "ImportProfile"("dataType");

-- C2 promotion targets: dataset rows tagged by importBatchId, made visible only via ImportDatasetVersion.

CREATE TABLE "CablePutUp" (
  "id" TEXT NOT NULL,
  "importBatchId" TEXT NOT NULL,
  "sourceRowId" BIGINT,
  "cableMaterialNumber" TEXT NOT NULL,
  "putUpCode" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CablePutUp_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CablePutUp_importBatchId_cableMaterialNumber_putUpCode_key" ON "CablePutUp"("importBatchId", "cableMaterialNumber", "putUpCode");
CREATE INDEX "CablePutUp_importBatchId_idx" ON "CablePutUp"("importBatchId");
CREATE INDEX "CablePutUp_cableMaterialNumber_idx" ON "CablePutUp"("cableMaterialNumber");

CREATE TABLE "PutUpDrum" (
  "id" TEXT NOT NULL,
  "importBatchId" TEXT NOT NULL,
  "sourceRowId" BIGINT,
  "putUpCode" TEXT NOT NULL,
  "drumCode" TEXT NOT NULL,
  "materialCount" INTEGER,
  "drumClass" TEXT,
  "drumCategory" TEXT,
  "flangeDiameterMm" DECIMAL(65,30),
  "usableWidthMm" DECIMAL(65,30),
  "maxLoadKg" DECIMAL(65,30),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PutUpDrum_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PutUpDrum_importBatchId_idx" ON "PutUpDrum"("importBatchId");
CREATE INDEX "PutUpDrum_drumCode_idx" ON "PutUpDrum"("drumCode");

CREATE TABLE "CableDrumUsage" (
  "id" TEXT NOT NULL,
  "importBatchId" TEXT NOT NULL,
  "sourceRowId" BIGINT,
  "materialNumber" TEXT NOT NULL,
  "designation" TEXT,
  "drumCode" TEXT NOT NULL,
  "lcTypeName" TEXT,
  "drumClass" TEXT,
  "timesUsed" INTEGER,
  "totalQuantity" DECIMAL(65,30),
  "lastUsed" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CableDrumUsage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CableDrumUsage_importBatchId_idx" ON "CableDrumUsage"("importBatchId");
CREATE INDEX "CableDrumUsage_materialNumber_idx" ON "CableDrumUsage"("materialNumber");
CREATE INDEX "CableDrumUsage_drumCode_idx" ON "CableDrumUsage"("drumCode");

CREATE TABLE "DesignBom" (
  "id" TEXT NOT NULL,
  "importBatchId" TEXT NOT NULL,
  "sourceRowId" BIGINT,
  "materialNumber" TEXT NOT NULL,
  "sourceAltNo" TEXT,
  "variant" TEXT NOT NULL,
  "designation" TEXT,
  "type" TEXT,
  "status" TEXT,
  "itemCount" INTEGER,
  "sourceCreated" TIMESTAMP(3),
  "sourceChanged" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DesignBom_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DesignBom_importBatchId_materialNumber_variant_key" ON "DesignBom"("importBatchId", "materialNumber", "variant");
CREATE INDEX "DesignBom_materialNumber_idx" ON "DesignBom"("materialNumber");

CREATE TABLE "DesignBomItem" (
  "id" TEXT NOT NULL,
  "designBomId" TEXT NOT NULL,
  "importBatchId" TEXT NOT NULL,
  "sourceRowId" BIGINT,
  "position" TEXT NOT NULL,
  "componentNo" TEXT,
  "componentDesignation" TEXT,
  "componentType" TEXT,
  "layerPart" TEXT,
  "elementCount" DECIMAL(65,30),
  "drumSpoolCount" DECIMAL(65,30),
  "materialType" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DesignBomItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DesignBomItem_designBomId_fkey" FOREIGN KEY ("designBomId") REFERENCES "DesignBom"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "DesignBomItem_importBatchId_idx" ON "DesignBomItem"("importBatchId");
CREATE INDEX "DesignBomItem_componentNo_idx" ON "DesignBomItem"("componentNo");

CREATE TABLE "Routing" (
  "id" TEXT NOT NULL,
  "importBatchId" TEXT NOT NULL,
  "sourceRowId" BIGINT,
  "materialNumber" TEXT NOT NULL,
  "sourceAltNo" TEXT,
  "variant" TEXT NOT NULL,
  "preferred" BOOLEAN,
  "status" TEXT,
  "lotSize" DECIMAL(65,30),
  "operationCount" INTEGER,
  "sourceCreated" TIMESTAMP(3),
  "sourceChanged" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Routing_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Routing_importBatchId_materialNumber_variant_key" ON "Routing"("importBatchId", "materialNumber", "variant");
CREATE INDEX "Routing_materialNumber_variant_idx" ON "Routing"("materialNumber", "variant");

CREATE TABLE "ManufacturingBomLine" (
  "id" TEXT NOT NULL,
  "importBatchId" TEXT NOT NULL,
  "sourceRowId" BIGINT,
  "materialNumber" TEXT NOT NULL,
  "routingVariant" TEXT NOT NULL,
  "operationNo" TEXT NOT NULL,
  "machine" TEXT,
  "operationType" TEXT NOT NULL,
  "item" TEXT NOT NULL,
  "componentNo" TEXT,
  "componentDesignation" TEXT,
  "componentType" TEXT,
  "quantity" DECIMAL(65,30),
  "quantityInclScrap" DECIMAL(65,30),
  "scrapPercent" DECIMAL(65,30),
  "forQuantity" DECIMAL(65,30),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ManufacturingBomLine_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ManufacturingBomLine_importBatchId_idx" ON "ManufacturingBomLine"("importBatchId");
CREATE INDEX "ManufacturingBomLine_materialNumber_routingVariant_idx" ON "ManufacturingBomLine"("materialNumber", "routingVariant");
CREATE INDEX "ManufacturingBomLine_componentNo_idx" ON "ManufacturingBomLine"("componentNo");

-- D8: deliberately no FK to "CableMaster". isCableMaster is a plain boolean flag kept in sync by
-- buildRelations (Task 6), never a foreign key, so a semi-finished material (e.g. "1000") referenced
-- by DBOM/Routing/MBOM/put-up/drum-usage rows never needs a CableMaster row to exist.
CREATE TABLE "SourceMaterial" (
  "materialNumber" TEXT NOT NULL,
  "sourceAltNo" TEXT,
  "kind" TEXT NOT NULL DEFAULT 'UNKNOWN',
  "firstSeenBatchId" TEXT NOT NULL,
  "isCableMaster" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SourceMaterial_pkey" PRIMARY KEY ("materialNumber")
);

CREATE TABLE "MasterSourceAttribute" (
  "id" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityKey" TEXT NOT NULL,
  "importBatchId" TEXT NOT NULL,
  "sourceSystem" TEXT NOT NULL,
  "attributesJson" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MasterSourceAttribute_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MasterSourceAttribute_entityType_entityKey_importBatchId_key" ON "MasterSourceAttribute"("entityType", "entityKey", "importBatchId");

CREATE TABLE "ImportDatasetVersion" (
  "dataType" TEXT NOT NULL,
  "activeBatchId" TEXT NOT NULL,
  "previousBatchId" TEXT,
  "activatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "activatedById" TEXT,
  CONSTRAINT "ImportDatasetVersion_pkey" PRIMARY KEY ("dataType")
);

-- D3: filled only from the companion customer-assignment UI; the import pipeline never writes here.
CREATE TABLE "SourceCustomerGroupMapping" (
  "id" TEXT NOT NULL,
  "sourceSystem" TEXT NOT NULL,
  "sourceGroup" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SourceCustomerGroupMapping_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SourceCustomerGroupMapping_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SourceCustomerGroupMapping_sourceSystem_sourceGroup_custome_key" ON "SourceCustomerGroupMapping"("sourceSystem", "sourceGroup", "customerId");

-- Import Center permissions (module MASTER_DATA). ensureIdentitySeed() also upserts these on every
-- boot from PERMISSION_CATALOG; inserting here too (precedent: 20261212200000_harden_emergency_workflow_publication)
-- means the permission exists immediately even on a deployment where RUN_SEED=0.
INSERT INTO "Permission" ("id", "module", "resource", "action", "description", "isActive") VALUES
  ('master-data-import-batch-create', 'MASTER_DATA', 'IMPORT_BATCH', 'CREATE', 'Upload and stage Import Center batches', true),
  ('master-data-import-batch-view', 'MASTER_DATA', 'IMPORT_BATCH', 'VIEW', 'View Import Center batches and their staged rows', true),
  ('master-data-import-batch-approve', 'MASTER_DATA', 'IMPORT_BATCH', 'APPROVE', 'Approve or reject an Import Center batch (maker-checker: the approver must differ from the uploader)', true),
  ('master-data-import-batch-execute', 'MASTER_DATA', 'IMPORT_BATCH', 'EXECUTE', 'Queue an approved Import Center batch for promotion into master data', true),
  ('master-data-import-batch-rollback', 'MASTER_DATA', 'IMPORT_BATCH', 'ROLLBACK', 'Roll back a completed Import Center batch', true),
  ('master-data-import-profile-manage', 'MASTER_DATA', 'IMPORT_PROFILE', 'MANAGE', 'Create and edit saved Import Center column-mapping profiles', true)
ON CONFLICT ("module", "resource", "action") DO UPDATE
SET "description" = EXCLUDED."description", "isActive" = true;
