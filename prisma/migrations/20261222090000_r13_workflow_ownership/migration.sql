-- R13-3: reject reasons, per-event notification switches, and two additive columns on the flow event.
-- Rollback: DROP TABLE "NotificationEventSetting"; DROP TABLE "RejectReason";
--           ALTER TABLE "QuotationFlowEvent" DROP COLUMN "fromUserId", DROP COLUMN "rejectReasonCode";

ALTER TABLE "QuotationFlowEvent" ADD COLUMN IF NOT EXISTS "fromUserId" TEXT;
ALTER TABLE "QuotationFlowEvent" ADD COLUMN IF NOT EXISTS "rejectReasonCode" TEXT;

CREATE TABLE IF NOT EXISTS "RejectReason" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "requiresComment" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RejectReason_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "RejectReason_code_key" ON "RejectReason"("code");

CREATE TABLE IF NOT EXISTS "NotificationEventSetting" (
    "id" TEXT NOT NULL,
    "eventCode" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "NotificationEventSetting_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "NotificationEventSetting_eventCode_channel_key" ON "NotificationEventSetting"("eventCode", "channel");

-- The business owner's first eight reasons (21 Dec 2026). Admin edits them afterwards; the codes are fixed keys.
INSERT INTO "RejectReason" ("id", "code", "label", "requiresComment", "sortOrder", "isActive", "updatedAt") VALUES
  ('rr_missing_technical_data', 'MISSING_TECHNICAL_DATA', 'Missing or incomplete technical data', false, 1, true, CURRENT_TIMESTAMP),
  ('rr_outside_range', 'OUTSIDE_MANUFACTURING_RANGE', 'Cable outside our manufacturing range', false, 2, true, CURRENT_TIMESTAMP),
  ('rr_standard_unavailable', 'STANDARD_NOT_AVAILABLE', 'Requested standard or certificate not available', false, 3, true, CURRENT_TIMESTAMP),
  ('rr_below_min_length', 'BELOW_MINIMUM_LENGTH', 'Quantity below the minimum production length', false, 4, true, CURRENT_TIMESTAMP),
  ('rr_material_unavailable', 'RAW_MATERIAL_NOT_AVAILABLE', 'Raw material not available', false, 5, true, CURRENT_TIMESTAMP),
  ('rr_delivery_date', 'DELIVERY_DATE_NOT_POSSIBLE', 'Requested delivery date can''t be met', false, 6, true, CURRENT_TIMESTAMP),
  ('rr_duplicate', 'DUPLICATE_INQUIRY', 'Duplicate inquiry', false, 7, true, CURRENT_TIMESTAMP),
  ('rr_other', 'OTHER', 'Other (comment required)', true, 8, true, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
