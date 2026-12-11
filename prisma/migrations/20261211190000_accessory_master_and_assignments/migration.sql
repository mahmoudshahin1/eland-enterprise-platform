CREATE TABLE IF NOT EXISTS "Accessory" (
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "uom" TEXT NOT NULL,
  "description" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Accessory_pkey" PRIMARY KEY ("code")
);
CREATE INDEX IF NOT EXISTS "Accessory_category_active_idx" ON "Accessory"("category", "active");

CREATE TABLE IF NOT EXISTS "CustomerAccessoryAssignment" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "accessoryCode" TEXT NOT NULL,
  "available" BOOLEAN NOT NULL DEFAULT true,
  "preferred" BOOLEAN NOT NULL DEFAULT false,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CustomerAccessoryAssignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CustomerAccessoryAssignment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CustomerAccessoryAssignment_accessoryCode_fkey" FOREIGN KEY ("accessoryCode") REFERENCES "Accessory"("code") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "CustomerAccessoryAssignment_customerId_accessoryCode_key" ON "CustomerAccessoryAssignment"("customerId", "accessoryCode");
CREATE INDEX IF NOT EXISTS "CustomerAccessoryAssignment_customerId_available_preferred_idx" ON "CustomerAccessoryAssignment"("customerId", "available", "preferred");
