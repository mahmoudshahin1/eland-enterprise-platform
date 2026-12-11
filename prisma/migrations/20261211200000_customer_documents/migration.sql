CREATE TABLE IF NOT EXISTS "CustomerDocument" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "storedFileId" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "validFrom" TIMESTAMP(3),
  "validTo" TIMESTAMP(3),
  "visibleToCustomer" BOOLEAN NOT NULL DEFAULT true,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CustomerDocument_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CustomerDocument_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CustomerDocument_storedFileId_fkey" FOREIGN KEY ("storedFileId") REFERENCES "StoredFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "CustomerDocument_customerId_category_visibleToCustomer_idx" ON "CustomerDocument"("customerId", "category", "visibleToCustomer");
CREATE INDEX IF NOT EXISTS "CustomerDocument_storedFileId_idx" ON "CustomerDocument"("storedFileId");
