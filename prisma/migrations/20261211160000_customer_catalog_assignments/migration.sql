CREATE TABLE IF NOT EXISTS "CustomerCableAssignment" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "cableMaterialNumber" TEXT NOT NULL,
  "available" BOOLEAN NOT NULL DEFAULT true,
  "preferred" BOOLEAN NOT NULL DEFAULT false,
  "approved" BOOLEAN NOT NULL DEFAULT false,
  "technicalNotes" TEXT,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CustomerCableAssignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CustomerCableAssignment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CustomerCableAssignment_cableMaterialNumber_fkey" FOREIGN KEY ("cableMaterialNumber") REFERENCES "CableMaster"("materialNumber") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "CustomerCableAssignment_customerId_cableMaterialNumber_key" ON "CustomerCableAssignment"("customerId", "cableMaterialNumber");
CREATE INDEX IF NOT EXISTS "CustomerCableAssignment_customerId_available_approved_idx" ON "CustomerCableAssignment"("customerId", "available", "approved");
CREATE INDEX IF NOT EXISTS "CustomerCableAssignment_cableMaterialNumber_idx" ON "CustomerCableAssignment"("cableMaterialNumber");
