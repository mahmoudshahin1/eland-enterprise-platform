CREATE TYPE "CustomerUserRole" AS ENUM ('OWNER', 'USER');

ALTER TABLE "CustomerUser"
ADD COLUMN "customerRole" "CustomerUserRole" NOT NULL DEFAULT 'USER';

CREATE TABLE "CustomerUserPermission" (
    "id" TEXT NOT NULL,
    "customerUserId" TEXT NOT NULL,
    "permissionCode" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,
    CONSTRAINT "CustomerUserPermission_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerUserPermission_customerUserId_fkey"
      FOREIGN KEY ("customerUserId") REFERENCES "CustomerUser"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "CustomerUserPermission_customerUserId_permissionCode_key"
  ON "CustomerUserPermission"("customerUserId", "permissionCode");
CREATE INDEX "CustomerUserPermission_customerUserId_active_idx"
  ON "CustomerUserPermission"("customerUserId", "active");
