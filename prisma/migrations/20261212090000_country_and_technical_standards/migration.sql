CREATE TABLE "Country" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Country_pkey" PRIMARY KEY ("code")
);

CREATE TABLE "TechnicalStandard" (
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "issuingBody" TEXT,
    "edition" TEXT,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TechnicalStandard_pkey" PRIMARY KEY ("code")
);

CREATE TABLE "CableStandard" (
    "id" TEXT NOT NULL,
    "cableMaterialNumber" TEXT NOT NULL,
    "standardCode" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'PRIMARY',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CableStandard_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CableStandard_cableMaterialNumber_standardCode_key" ON "CableStandard"("cableMaterialNumber", "standardCode");
CREATE INDEX "Country_active_idx" ON "Country"("active");
CREATE INDEX "TechnicalStandard_active_verified_idx" ON "TechnicalStandard"("active", "verified");
CREATE INDEX "CableStandard_standardCode_role_idx" ON "CableStandard"("standardCode", "role");

ALTER TABLE "CableStandard" ADD CONSTRAINT "CableStandard_cableMaterialNumber_fkey" FOREIGN KEY ("cableMaterialNumber") REFERENCES "CableMaster"("materialNumber") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CableStandard" ADD CONSTRAINT "CableStandard_standardCode_fkey" FOREIGN KEY ("standardCode") REFERENCES "TechnicalStandard"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "Country" ("code", "name", "updatedAt")
SELECT DISTINCT upper(trim("countryCode")), upper(trim("countryCode")), CURRENT_TIMESTAMP
FROM "DestinationPort"
WHERE trim("countryCode") <> ''
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "Country" ("code", "name", "updatedAt")
SELECT DISTINCT upper(trim("countryCode")), upper(trim("countryCode")), CURRENT_TIMESTAMP
FROM "Customer"
WHERE "countryCode" IS NOT NULL AND trim("countryCode") <> ''
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "TechnicalStandard" ("code", "title", "updatedAt")
SELECT DISTINCT trim("standard"), trim("standard"), CURRENT_TIMESTAMP
FROM "CableMaster"
WHERE "standard" IS NOT NULL AND trim("standard") <> ''
ON CONFLICT ("code") DO NOTHING;
