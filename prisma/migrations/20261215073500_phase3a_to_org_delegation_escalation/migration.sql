-- Phase 3A: Additive schema for Technical Office org hierarchy, request cancellation/escalation,
-- internal comment dual-attribution metadata, and 3-identity UserDelegation.

-- 1. UserAccount additive organizational hierarchy & fail-safe S5 designation
ALTER TABLE "UserAccount"
  ADD COLUMN IF NOT EXISTS "section" TEXT,
  ADD COLUMN IF NOT EXISTS "company" TEXT,
  ADD COLUMN IF NOT EXISTS "reportToUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "isTechnicalOfficeDepartmentHead" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "UserAccount_reportToUserId_idx" ON "UserAccount"("reportToUserId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'UserAccount_reportToUserId_fkey'
  ) THEN
    ALTER TABLE "UserAccount"
      ADD CONSTRAINT "UserAccount_reportToUserId_fkey"
      FOREIGN KEY ("reportToUserId") REFERENCES "UserAccount"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 2. TechnicalClarificationMessage additive dual-attribution metadata
ALTER TABLE "TechnicalClarificationMessage"
  ADD COLUMN IF NOT EXISTS "metadata" JSONB;

-- 3. TechnicalOfficeRequest additive assignment, cancellation, and sequential escalation tracking
ALTER TABLE "TechnicalOfficeRequest"
  ADD COLUMN IF NOT EXISTS "assignedByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "cancelledByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "cancelReason" TEXT,
  ADD COLUMN IF NOT EXISTS "escalationCycleId" TEXT,
  ADD COLUMN IF NOT EXISTS "escalationCycleCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "escalatedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "escalatedByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "escalatedToUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "escalationReason" TEXT,
  ADD COLUMN IF NOT EXISTS "escalationResolvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "escalationResolvedByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "escalationResolutionOutcome" TEXT,
  ADD COLUMN IF NOT EXISTS "escalationResolutionNote" TEXT;

CREATE INDEX IF NOT EXISTS "TechnicalOfficeRequest_assignedByUserId_idx" ON "TechnicalOfficeRequest"("assignedByUserId");
CREATE INDEX IF NOT EXISTS "TechnicalOfficeRequest_escalatedAt_idx" ON "TechnicalOfficeRequest"("escalatedAt");
CREATE INDEX IF NOT EXISTS "TechnicalOfficeRequest_escalatedToUserId_idx" ON "TechnicalOfficeRequest"("escalatedToUserId");
CREATE INDEX IF NOT EXISTS "TechnicalOfficeRequest_escalationCycleId_idx" ON "TechnicalOfficeRequest"("escalationCycleId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TechnicalOfficeRequest_assignedByUserId_fkey') THEN
    ALTER TABLE "TechnicalOfficeRequest"
      ADD CONSTRAINT "TechnicalOfficeRequest_assignedByUserId_fkey"
      FOREIGN KEY ("assignedByUserId") REFERENCES "UserAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TechnicalOfficeRequest_cancelledByUserId_fkey') THEN
    ALTER TABLE "TechnicalOfficeRequest"
      ADD CONSTRAINT "TechnicalOfficeRequest_cancelledByUserId_fkey"
      FOREIGN KEY ("cancelledByUserId") REFERENCES "UserAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TechnicalOfficeRequest_escalatedByUserId_fkey') THEN
    ALTER TABLE "TechnicalOfficeRequest"
      ADD CONSTRAINT "TechnicalOfficeRequest_escalatedByUserId_fkey"
      FOREIGN KEY ("escalatedByUserId") REFERENCES "UserAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TechnicalOfficeRequest_escalatedToUserId_fkey') THEN
    ALTER TABLE "TechnicalOfficeRequest"
      ADD CONSTRAINT "TechnicalOfficeRequest_escalatedToUserId_fkey"
      FOREIGN KEY ("escalatedToUserId") REFERENCES "UserAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TechnicalOfficeRequest_escalationResolvedByUserId_fkey') THEN
    ALTER TABLE "TechnicalOfficeRequest"
      ADD CONSTRAINT "TechnicalOfficeRequest_escalationResolvedByUserId_fkey"
      FOREIGN KEY ("escalationResolvedByUserId") REFERENCES "UserAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 4. UserDelegation table (3 separate identities, ON DELETE RESTRICT, PostgreSQL CHECK constraints)
CREATE TABLE IF NOT EXISTS "UserDelegation" (
  "id" TEXT NOT NULL,
  "workOwnerUserId" TEXT NOT NULL,
  "delegateUserId" TEXT NOT NULL,
  "createdByUserId" TEXT NOT NULL,
  "workOwnerNameSnapshot" TEXT NOT NULL,
  "delegateNameSnapshot" TEXT NOT NULL,
  "createdByNameSnapshot" TEXT NOT NULL,
  "scopeType" TEXT NOT NULL,
  "scopedRequestId" TEXT,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "reason" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "revokedAt" TIMESTAMP(3),
  "revokedByUserId" TEXT,
  "revokeReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "UserDelegation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "UserDelegation_scope_check" CHECK (
    ("scopeType" = 'ALL_OWNER_REQUESTS' AND "scopedRequestId" IS NULL) OR
    ("scopeType" = 'SINGLE_REQUEST' AND "scopedRequestId" IS NOT NULL)
  ),
  CONSTRAINT "UserDelegation_distinct_users_check" CHECK ("workOwnerUserId" <> "delegateUserId"),
  CONSTRAINT "UserDelegation_window_check" CHECK ("endsAt" > "startsAt")
);

CREATE INDEX IF NOT EXISTS "UserDelegation_workOwnerUserId_isActive_endsAt_idx" ON "UserDelegation"("workOwnerUserId", "isActive", "endsAt");
CREATE INDEX IF NOT EXISTS "UserDelegation_delegateUserId_isActive_endsAt_idx" ON "UserDelegation"("delegateUserId", "isActive", "endsAt");
CREATE INDEX IF NOT EXISTS "UserDelegation_createdByUserId_idx" ON "UserDelegation"("createdByUserId");
CREATE INDEX IF NOT EXISTS "UserDelegation_scopedRequestId_idx" ON "UserDelegation"("scopedRequestId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'UserDelegation_workOwnerUserId_fkey') THEN
    ALTER TABLE "UserDelegation"
      ADD CONSTRAINT "UserDelegation_workOwnerUserId_fkey"
      FOREIGN KEY ("workOwnerUserId") REFERENCES "UserAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'UserDelegation_delegateUserId_fkey') THEN
    ALTER TABLE "UserDelegation"
      ADD CONSTRAINT "UserDelegation_delegateUserId_fkey"
      FOREIGN KEY ("delegateUserId") REFERENCES "UserAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'UserDelegation_createdByUserId_fkey') THEN
    ALTER TABLE "UserDelegation"
      ADD CONSTRAINT "UserDelegation_createdByUserId_fkey"
      FOREIGN KEY ("createdByUserId") REFERENCES "UserAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'UserDelegation_revokedByUserId_fkey') THEN
    ALTER TABLE "UserDelegation"
      ADD CONSTRAINT "UserDelegation_revokedByUserId_fkey"
      FOREIGN KEY ("revokedByUserId") REFERENCES "UserAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'UserDelegation_scopedRequestId_fkey') THEN
    ALTER TABLE "UserDelegation"
      ADD CONSTRAINT "UserDelegation_scopedRequestId_fkey"
      FOREIGN KEY ("scopedRequestId") REFERENCES "TechnicalOfficeRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
