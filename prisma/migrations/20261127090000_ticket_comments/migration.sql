-- Internal ticket comments reuse the clarification thread (additive only).
ALTER TABLE "public"."TechnicalClarificationThread" ADD COLUMN     "technicalOfficeRequestId" TEXT,
ADD COLUMN     "visibility" TEXT NOT NULL DEFAULT 'CUSTOMER';

CREATE INDEX "TechnicalClarificationThread_technicalOfficeRequestId_idx" ON "public"."TechnicalClarificationThread"("technicalOfficeRequestId");

ALTER TABLE "public"."TechnicalClarificationThread" ADD CONSTRAINT "TechnicalClarificationThread_technicalOfficeRequestId_fkey" FOREIGN KEY ("technicalOfficeRequestId") REFERENCES "public"."TechnicalOfficeRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;
