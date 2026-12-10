ALTER TABLE "Customer"
  ADD COLUMN "registrationNumber" TEXT,
  ADD COLUMN "contractStartDate" TIMESTAMP(3),
  ADD COLUMN "contractEndDate" TIMESTAMP(3),
  ADD COLUMN "brandPrimaryColor" TEXT,
  ADD COLUMN "brandSecondaryColor" TEXT,
  ADD COLUMN "commercialConditions" TEXT,
  ADD COLUMN "catalogPolicy" TEXT NOT NULL DEFAULT 'OPEN',
  ADD COLUMN "drumPolicy" TEXT NOT NULL DEFAULT 'STANDARD',
  ADD COLUMN "shippingPolicy" TEXT NOT NULL DEFAULT 'STANDARD',
  ADD COLUMN "accessoryPolicy" TEXT NOT NULL DEFAULT 'STANDARD',
  ADD COLUMN "ownersCanManageUsers" BOOLEAN NOT NULL DEFAULT true;
