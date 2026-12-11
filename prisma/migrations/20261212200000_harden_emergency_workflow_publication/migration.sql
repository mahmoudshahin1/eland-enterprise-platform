ALTER TABLE "WorkflowTemplate"
  ADD COLUMN "emergencyReason" TEXT,
  ADD COLUMN "emergencyPublishedAt" TIMESTAMP(3),
  ADD COLUMN "retrospectiveApprovalRequired" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "retrospectiveApprovedById" TEXT,
  ADD COLUMN "retrospectiveApprovedAt" TIMESTAMP(3);

-- The emergency permission is intentionally a separate TEMPLATE permission.
INSERT INTO "Permission" ("id", "module", "resource", "action", "description", "isActive")
VALUES ('workflow-template-emergency-publish', 'WORKFLOW', 'TEMPLATE', 'EMERGENCY_PUBLISH', 'Emergency publish an in-review workflow version when the platform setting permits it', true)
ON CONFLICT ("module", "resource", "action") DO UPDATE
SET "description" = EXCLUDED."description", "isActive" = true;
