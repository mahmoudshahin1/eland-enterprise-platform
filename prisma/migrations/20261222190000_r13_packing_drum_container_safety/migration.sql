-- R13 step 7A: packing options, building wire packing, drum and container safety data.
-- Additive. The safety tables (DrumSafetyProfile*, ContainerSafetySpec*) ship EMPTY: no physical value is invented.
-- Seeded here: the 45 rows of the business owner's "Building Wire Packing" sheet (2021) as PackingOption rows with their PackingItem
-- spools and air coils, and the pallet setting (footprint 1200 x 800 PENDING_APPROVAL, derived from the sheet's counts; height and weight unknown).
-- ROLLBACK (manual; nothing outside the packing screens reads these tables):
--   ALTER TABLE "CommercialInquiryLine" DROP COLUMN "packingEnabled", DROP COLUMN "packingType", DROP COLUMN "coilType", DROP COLUMN "reelCode", DROP COLUMN "packingPlan";
--   DROP TABLE "PackingPalletSetting"; DROP TABLE "PackingOption"; DROP TABLE "PackingItem";
--   DROP TABLE "ContainerSafetySpecVersion"; DROP TABLE "ContainerSafetySpec";
--   DROP TABLE "DrumSafetyProfileVersion"; DROP TABLE "DrumSafetyProfile";
--   DROP TYPE "PackingApprovalStatus"; DROP TYPE "CoilType"; DROP TYPE "PackingKind"; DROP TYPE "SafetyDataStatus";

CREATE TYPE "SafetyDataStatus" AS ENUM ('DRAFT', 'VERIFIED', 'RETIRED');
CREATE TYPE "PackingKind" AS ENUM ('DRUM', 'COIL');
CREATE TYPE "CoilType" AS ENUM ('AIR_COIL', 'PLASTIC_SPOOL', 'CARTON_SPOOL', 'PLYWOOD_SPOOL');
CREATE TYPE "PackingApprovalStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED');

ALTER TABLE "CommercialInquiryLine" ADD COLUMN "packingEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "packingType" "PackingKind",
  ADD COLUMN "coilType" "CoilType",
  ADD COLUMN "reelCode" TEXT,
  ADD COLUMN "packingPlan" JSONB;

CREATE TABLE "DrumSafetyProfile" (
  "id" TEXT NOT NULL,
  "drumCode" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DrumSafetyProfile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DrumSafetyProfile_drumCode_key" ON "DrumSafetyProfile"("drumCode");

CREATE TABLE "DrumSafetyProfileVersion" (
  "id" TEXT NOT NULL,
  "profileId" TEXT NOT NULL,
  "versionNo" INTEGER NOT NULL,
  "manufacturer" TEXT,
  "manufacturerModel" TEXT,
  "stackingInstructionRef" TEXT,
  "stackingPermitted" BOOLEAN,
  "maxVerticalLoadKg" DECIMAL(65,30),
  "supportArrangement" TEXT,
  "permittedOrientations" JSONB,
  "maxTiers" INTEGER,
  "canBeStackedOn" JSONB,
  "approvedSecuringMethod" TEXT,
  "status" "SafetyDataStatus" NOT NULL DEFAULT 'DRAFT',
  "verifiedBy" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "validFrom" TIMESTAMP(3),
  "validTo" TIMESTAMP(3),
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DrumSafetyProfileVersion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DrumSafetyProfileVersion_profileId_versionNo_key" ON "DrumSafetyProfileVersion"("profileId", "versionNo");
CREATE INDEX "DrumSafetyProfileVersion_status_idx" ON "DrumSafetyProfileVersion"("status");
ALTER TABLE "DrumSafetyProfileVersion" ADD CONSTRAINT "DrumSafetyProfileVersion_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "DrumSafetyProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "ContainerSafetySpec" (
  "id" TEXT NOT NULL,
  "typeCode" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ContainerSafetySpec_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ContainerSafetySpec_typeCode_key" ON "ContainerSafetySpec"("typeCode");

CREATE TABLE "ContainerSafetySpecVersion" (
  "id" TEXT NOT NULL,
  "specId" TEXT NOT NULL,
  "versionNo" INTEGER NOT NULL,
  "payloadKg" DECIMAL(65,30),
  "internalLengthMm" DECIMAL(65,30),
  "internalWidthMm" DECIMAL(65,30),
  "internalHeightMm" DECIMAL(65,30),
  "doorWidthMm" DECIMAL(65,30),
  "doorHeightMm" DECIMAL(65,30),
  "loadingClearanceMm" DECIMAL(65,30),
  "floorUniformLoadRating" DECIMAL(65,30),
  "floorUniformLoadUnit" TEXT,
  "floorConcentratedLoadRating" DECIMAL(65,30),
  "floorConcentratedLoadUnit" TEXT,
  "loadTestBasis" TEXT,
  "concentratedLoadMethodRef" TEXT,
  "sourceRef" TEXT,
  "status" "SafetyDataStatus" NOT NULL DEFAULT 'DRAFT',
  "verifiedBy" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "validFrom" TIMESTAMP(3),
  "validTo" TIMESTAMP(3),
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ContainerSafetySpecVersion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ContainerSafetySpecVersion_specId_versionNo_key" ON "ContainerSafetySpecVersion"("specId", "versionNo");
CREATE INDEX "ContainerSafetySpecVersion_status_idx" ON "ContainerSafetySpecVersion"("status");
ALTER TABLE "ContainerSafetySpecVersion" ADD CONSTRAINT "ContainerSafetySpecVersion_specId_fkey" FOREIGN KEY ("specId") REFERENCES "ContainerSafetySpec"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PackingItem" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "itemType" "CoilType" NOT NULL,
  "factoryCode" TEXT,
  "label" TEXT NOT NULL,
  "outerDiameterMm" DECIMAL(65,30) NOT NULL,
  "barrelMm" DECIMAL(65,30),
  "heightMm" DECIMAL(65,30) NOT NULL,
  "emptyWeightKg" DECIMAL(65,30),
  "sourceRef" TEXT,
  "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "validTo" TIMESTAMP(3),
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PackingItem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PackingItem_code_key" ON "PackingItem"("code");

CREATE TABLE "PackingOption" (
  "id" TEXT NOT NULL,
  "sourceTable" INTEGER,
  "sequence" INTEGER NOT NULL DEFAULT 0,
  "family" TEXT,
  "construction" TEXT,
  "sizeLabel" TEXT,
  "minConductorSizeMm2" DECIMAL(65,30),
  "maxConductorSizeMm2" DECIMAL(65,30),
  "minDiameterMm" DECIMAL(65,30),
  "maxDiameterMm" DECIMAL(65,30),
  "packingKind" "PackingKind" NOT NULL,
  "coilType" "CoilType",
  "drumCode" TEXT,
  "packingItemId" TEXT,
  "pieceLengthM" DECIMAL(65,30),
  "piecesPerPallet" INTEGER,
  "maxLengthM" DECIMAL(65,30),
  "maxWeightKg" DECIMAL(65,30),
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "source" TEXT,
  "note" TEXT,
  "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "validTo" TIMESTAMP(3),
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PackingOption_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PackingOption_sizeLabel_idx" ON "PackingOption"("sizeLabel");
CREATE INDEX "PackingOption_packingKind_idx" ON "PackingOption"("packingKind");
CREATE INDEX "PackingOption_validTo_idx" ON "PackingOption"("validTo");
ALTER TABLE "PackingOption" ADD CONSTRAINT "PackingOption_packingItemId_fkey" FOREIGN KEY ("packingItemId") REFERENCES "PackingItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PackingPalletSetting" (
  "id" TEXT NOT NULL,
  "versionNo" INTEGER NOT NULL,
  "maxStackHeightMm" DECIMAL(65,30) NOT NULL,
  "footprintLengthMm" DECIMAL(65,30),
  "footprintWidthMm" DECIMAL(65,30),
  "footprintStatus" "PackingApprovalStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
  "footprintNote" TEXT,
  "emptyWeightKg" DECIMAL(65,30),
  "ownHeightMm" DECIMAL(65,30),
  "maxPayloadKg" DECIMAL(65,30),
  "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "validTo" TIMESTAMP(3),
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PackingPalletSetting_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PackingPalletSetting_versionNo_key" ON "PackingPalletSetting"("versionNo");


-- Seed: the spools and air coils of the sheet (unique items), then the 45 rows in sheet order.
INSERT INTO "PackingItem" ("id", "code", "itemType", "factoryCode", "label", "outerDiameterMm", "barrelMm", "heightMm", "sourceRef") VALUES
  ('pi_air-230x40', 'AIR-230x40', 'AIR_COIL', NULL, 'Air coil 230 x 40', 230, NULL, 40, 'Building Wire Packing, 2021'),
  ('pi_air-230x60', 'AIR-230x60', 'AIR_COIL', NULL, 'Air coil 230 x 60', 230, NULL, 60, 'Building Wire Packing, 2021'),
  ('pi_air-240x80', 'AIR-240x80', 'AIR_COIL', NULL, 'Air coil 240 x 80', 240, NULL, 80, 'Building Wire Packing, 2021'),
  ('pi_air-240x90', 'AIR-240x90', 'AIR_COIL', NULL, 'Air coil 240 x 90', 240, NULL, 90, 'Building Wire Packing, 2021'),
  ('pi_air-300x100', 'AIR-300x100', 'AIR_COIL', NULL, 'Air coil 300 x 100', 300, NULL, 100, 'Building Wire Packing, 2021'),
  ('pi_air-350x100', 'AIR-350x100', 'AIR_COIL', NULL, 'Air coil 350 x 100', 350, NULL, 100, 'Building Wire Packing, 2021'),
  ('pi_air-350x110', 'AIR-350x110', 'AIR_COIL', NULL, 'Air coil 350 x 110', 350, NULL, 110, 'Building Wire Packing, 2021'),
  ('pi_air-350x130', 'AIR-350x130', 'AIR_COIL', NULL, 'Air coil 350 x 130', 350, NULL, 130, 'Building Wire Packing, 2021'),
  ('pi_air-350x150', 'AIR-350x150', 'AIR_COIL', NULL, 'Air coil 350 x 150', 350, NULL, 150, 'Building Wire Packing, 2021'),
  ('pi_air-350x70', 'AIR-350x70', 'AIR_COIL', NULL, 'Air coil 350 x 70', 350, NULL, 70, 'Building Wire Packing, 2021'),
  ('pi_air-400x100', 'AIR-400x100', 'AIR_COIL', NULL, 'Air coil 400 x 100', 400, NULL, 100, 'Building Wire Packing, 2021'),
  ('pi_air-400x120', 'AIR-400x120', 'AIR_COIL', NULL, 'Air coil 400 x 120', 400, NULL, 120, 'Building Wire Packing, 2021'),
  ('pi_air-400x130', 'AIR-400x130', 'AIR_COIL', NULL, 'Air coil 400 x 130', 400, NULL, 130, 'Building Wire Packing, 2021'),
  ('pi_air-400x140', 'AIR-400x140', 'AIR_COIL', NULL, 'Air coil 400 x 140', 400, NULL, 140, 'Building Wire Packing, 2021'),
  ('pi_air-400x150', 'AIR-400x150', 'AIR_COIL', NULL, 'Air coil 400 x 150', 400, NULL, 150, 'Building Wire Packing, 2021'),
  ('pi_air-400x200', 'AIR-400x200', 'AIR_COIL', NULL, 'Air coil 400 x 200', 400, NULL, 200, 'Building Wire Packing, 2021'),
  ('pi_air-400x70', 'AIR-400x70', 'AIR_COIL', NULL, 'Air coil 400 x 70', 400, NULL, 70, 'Building Wire Packing, 2021'),
  ('pi_csp03', 'CSP03', 'CARTON_SPOOL', 'CSP03', 'CSP03 (carton spool 152 x 81 x 145)', 152, 81, 145, 'Building Wire Packing, 2021'),
  ('pi_csp04', 'CSP04', 'CARTON_SPOOL', 'CSP04', 'CSP04 (carton spool 200 x 81 x 100)', 200, 81, 100, 'Building Wire Packing, 2021'),
  ('pi_csp05', 'CSP05', 'CARTON_SPOOL', 'CSP05', 'CSP05 (carton spool 200 x 81 x 110)', 200, 81, 110, 'Building Wire Packing, 2021'),
  ('pi_csp06', 'CSP06', 'CARTON_SPOOL', 'CSP06', 'CSP06 (carton spool 152 x 81 x 100)', 152, 81, 100, 'Building Wire Packing, 2021'),
  ('pi_pwd01', 'PWD01', 'PLYWOOD_SPOOL', 'PWD01', 'PWD01 (plywood spool 300 x 145 x 200)', 300, 145, 200, 'Building Wire Packing, 2021'),
  ('pi_pwd02', 'PWD02', 'PLYWOOD_SPOOL', 'PWD02', 'PWD02 (plywood spool 300 x 145 x 150)', 300, 145, 150, 'Building Wire Packing, 2021'),
  ('pi_pwd03', 'PWD03', 'PLYWOOD_SPOOL', 'PWD03', 'PWD03 (plywood spool 300 x 145 x 250)', 300, 145, 250, 'Building Wire Packing, 2021'),
  ('pi_pwd04', 'PWD04', 'PLYWOOD_SPOOL', 'PWD04', 'PWD04 (plywood spool 300 x 145 x 110)', 300, 145, 110, 'Building Wire Packing, 2021'),
  ('pi_pwd05', 'PWD05', 'PLYWOOD_SPOOL', 'PWD05', 'PWD05 (plywood spool 350 x 145 x 250)', 350, 145, 250, 'Building Wire Packing, 2021')
ON CONFLICT DO NOTHING;

INSERT INTO "PackingOption" ("id", "sourceTable", "sequence", "construction", "sizeLabel", "packingKind", "coilType", "packingItemId", "pieceLengthM", "piecesPerPallet", "isDefault", "source", "note", "updatedAt") VALUES
  ('po_bw2021_01', 1, 1, NULL, '1x1.5', 'COIL', 'CARTON_SPOOL', 'pi_csp06', 100, 315, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_02', 1, 2, NULL, '1x1.5', 'COIL', 'CARTON_SPOOL', 'pi_csp04', 200, 216, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_03', 1, 3, NULL, '1x1.5', 'COIL', 'PLYWOOD_SPOOL', 'pi_pwd04', 500, 64, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_04', 1, 4, NULL, '1x1.5', 'COIL', 'AIR_COIL', 'pi_air-230x40', 100, 300, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_05', 1, 5, NULL, '1x2.5', 'COIL', 'CARTON_SPOOL', 'pi_csp03', 100, 210, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_06', 1, 6, NULL, '1x2.5', 'COIL', 'PLYWOOD_SPOOL', 'pi_pwd04', 200, 64, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_07', 1, 7, NULL, '1x2.5', 'COIL', 'PLYWOOD_SPOOL', 'pi_pwd02', 500, 48, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_08', 1, 8, NULL, '1x2.5', 'COIL', 'AIR_COIL', 'pi_air-230x60', 100, 225, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_09', 1, 9, NULL, '1x4', 'COIL', 'CARTON_SPOOL', 'pi_csp04', 100, 192, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_10', 1, 10, NULL, '1x4', 'COIL', 'PLYWOOD_SPOOL', 'pi_pwd04', 200, 64, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_11', 1, 11, NULL, '1x4', 'COIL', 'PLYWOOD_SPOOL', 'pi_pwd01', 500, 32, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_12', 1, 12, NULL, '1x4', 'COIL', 'AIR_COIL', 'pi_air-240x80', 100, 165, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_13', 1, 13, NULL, '1x6', 'COIL', 'CARTON_SPOOL', 'pi_csp05', 100, 144, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_14', 1, 14, NULL, '1x6', 'COIL', 'PLYWOOD_SPOOL', 'pi_pwd04', 200, 64, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_15', 1, 15, NULL, '1x6', 'COIL', 'PLYWOOD_SPOOL', 'pi_pwd03', 500, 24, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_16', 1, 16, NULL, '1x6', 'COIL', 'AIR_COIL', 'pi_air-240x90', 100, 150, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_17', 1, 17, NULL, '1x10', 'COIL', 'CARTON_SPOOL', 'pi_csp05', 50, 168, false, 'Building Wire Packing, 2021', 'sheet said CSP06; corrected to CSP05 by the business owner (O26)', CURRENT_TIMESTAMP),
  ('po_bw2021_18', 1, 18, NULL, '1x10', 'COIL', 'PLYWOOD_SPOOL', 'pi_pwd04', 100, 72, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_19', 1, 19, NULL, '1x10', 'COIL', 'PLYWOOD_SPOOL', 'pi_pwd02', 200, 48, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_20', 1, 20, NULL, '1x10', 'COIL', 'PLYWOOD_SPOOL', 'pi_pwd05', 500, 18, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_21', 1, 21, NULL, '1x10', 'COIL', 'AIR_COIL', 'pi_air-350x70', 100, 60, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_22', 1, 22, NULL, '1x16', 'COIL', 'PLYWOOD_SPOOL', 'pi_pwd04', 50, 72, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_23', 1, 23, NULL, '1x16', 'COIL', 'PLYWOOD_SPOOL', 'pi_pwd04', 100, 56, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_24', 1, 24, NULL, '1x16', 'COIL', 'PLYWOOD_SPOOL', 'pi_pwd03', 200, 24, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_25', 1, 25, NULL, '1x16', 'COIL', 'AIR_COIL', 'pi_air-400x70', 100, 60, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_26', 1, 26, NULL, '1x25', 'COIL', 'PLYWOOD_SPOOL', 'pi_pwd04', 50, 64, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_27', 1, 27, NULL, '1x25', 'COIL', 'PLYWOOD_SPOOL', 'pi_pwd01', 100, 40, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_28', 1, 28, NULL, '1x25', 'COIL', 'AIR_COIL', 'pi_air-350x130', 100, 42, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_29', 2, 29, 'CU/PVC/PVC; CU/XLPE/PVC', '2x1', 'COIL', 'AIR_COIL', 'pi_air-300x100', 100, 42, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_30', 2, 30, 'CU/PVC/PVC; CU/XLPE/PVC', '2x1.5', 'COIL', 'AIR_COIL', 'pi_air-350x100', 100, 42, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_31', 2, 31, 'CU/PVC/PVC; CU/XLPE/PVC', '2x2.5', 'COIL', 'AIR_COIL', 'pi_air-400x120', 100, 42, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_32', 2, 32, 'CU/PVC/PVC; CU/XLPE/PVC', '2x4', 'COIL', 'AIR_COIL', 'pi_air-400x140', 100, 36, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_33', 2, 33, 'CU/PVC/PVC; CU/XLPE/PVC', '3x1', 'COIL', 'AIR_COIL', 'pi_air-350x100', 100, 42, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_34', 2, 34, 'CU/PVC/PVC; CU/XLPE/PVC', '3x1.5', 'COIL', 'AIR_COIL', 'pi_air-400x100', 100, 42, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_35', 2, 35, 'CU/PVC/PVC; CU/XLPE/PVC', '3x2.5', 'COIL', 'AIR_COIL', 'pi_air-400x130', 100, 42, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_36', 2, 36, 'CU/PVC/PVC; CU/XLPE/PVC', '3x4', 'COIL', 'AIR_COIL', 'pi_air-400x150', 100, 36, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_37', 2, 37, 'CU/PVC/PVC; CU/XLPE/PVC', '4x1', 'COIL', 'AIR_COIL', 'pi_air-400x100', 100, 42, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_38', 2, 38, 'CU/PVC/PVC; CU/XLPE/PVC', '4x1.5', 'COIL', 'AIR_COIL', 'pi_air-400x120', 100, 42, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_39', 2, 39, 'CU/PVC/PVC; CU/XLPE/PVC', '4x2.5', 'COIL', 'AIR_COIL', 'pi_air-400x130', 100, 36, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_40', 2, 40, 'CU/PVC/PVC; CU/XLPE/PVC', '4x4', 'COIL', 'AIR_COIL', 'pi_air-400x200', 100, 30, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_41', 3, 41, 'CU/PVC/PVC; CU/XLPE/PVC', '1x1.5', 'COIL', 'AIR_COIL', 'pi_air-350x70', 100, 60, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_42', 3, 42, 'CU/PVC/PVC; CU/XLPE/PVC', '1x2.5', 'COIL', 'AIR_COIL', 'pi_air-350x110', 100, 48, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_43', 3, 43, 'CU/PVC/PVC; CU/XLPE/PVC', '1x4', 'COIL', 'AIR_COIL', 'pi_air-350x130', 100, 42, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_44', 3, 44, 'CU/PVC/PVC; CU/XLPE/PVC', '1x6', 'COIL', 'AIR_COIL', 'pi_air-350x150', 100, 36, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP),
  ('po_bw2021_45', 3, 45, 'CU/PVC/PVC; CU/XLPE/PVC', '1x10', 'COIL', 'AIR_COIL', 'pi_air-400x150', 100, 36, false, 'Building Wire Packing, 2021', NULL, CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;

INSERT INTO "PackingPalletSetting" ("id", "versionNo", "maxStackHeightMm", "footprintLengthMm", "footprintWidthMm", "footprintStatus", "footprintNote")
VALUES ('pps_v1', 1, 1000, 1200, 800, 'PENDING_APPROVAL', 'Derived from the sheet''s counts: 44 of the 45 pieces-per-pallet counts fill whole layers on 1200 x 800 mm (the exception is the 2x1 air coil, 42 a pallet). Pallet height and empty weight are not in the sheet.')
ON CONFLICT DO NOTHING;
