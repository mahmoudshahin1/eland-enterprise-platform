CREATE TABLE IF NOT EXISTS "CustomerDrumAssignment" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "drumCode" TEXT NOT NULL,
  "allowed" BOOLEAN NOT NULL DEFAULT true,
  "preferred" BOOLEAN NOT NULL DEFAULT false,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CustomerDrumAssignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CustomerDrumAssignment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CustomerDrumAssignment_drumCode_fkey" FOREIGN KEY ("drumCode") REFERENCES "DrumMaster"("drumCode") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "CustomerDrumAssignment_customerId_drumCode_key" ON "CustomerDrumAssignment"("customerId", "drumCode");
CREATE INDEX IF NOT EXISTS "CustomerDrumAssignment_customerId_allowed_preferred_idx" ON "CustomerDrumAssignment"("customerId", "allowed", "preferred");
