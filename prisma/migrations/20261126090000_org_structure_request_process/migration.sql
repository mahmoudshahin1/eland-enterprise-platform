-- Technical Office org structure and request process snapshot (additive only).

-- AlterTable
ALTER TABLE "public"."TechnicalOfficeRequest" ADD COLUMN     "processCode" TEXT,
ADD COLUMN     "teamId" TEXT;

-- CreateTable
CREATE TABLE "public"."OrgDepartment" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrgDepartment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."OrgTeam" (
    "id" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrgTeam_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."OrgTeamMember" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "position" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrgTeamMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."OrgTeamCustomer" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrgTeamCustomer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OrgDepartment_code_key" ON "public"."OrgDepartment"("code");
CREATE UNIQUE INDEX "OrgTeam_code_key" ON "public"."OrgTeam"("code");
CREATE INDEX "OrgTeam_departmentId_idx" ON "public"."OrgTeam"("departmentId");
CREATE INDEX "OrgTeamMember_userId_idx" ON "public"."OrgTeamMember"("userId");
CREATE UNIQUE INDEX "OrgTeamMember_teamId_userId_key" ON "public"."OrgTeamMember"("teamId", "userId");
CREATE INDEX "OrgTeamCustomer_customerId_idx" ON "public"."OrgTeamCustomer"("customerId");
CREATE UNIQUE INDEX "OrgTeamCustomer_teamId_customerId_key" ON "public"."OrgTeamCustomer"("teamId", "customerId");
CREATE INDEX "TechnicalOfficeRequest_teamId_idx" ON "public"."TechnicalOfficeRequest"("teamId");

-- AddForeignKey
ALTER TABLE "public"."OrgTeam" ADD CONSTRAINT "OrgTeam_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "public"."OrgDepartment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."OrgTeamMember" ADD CONSTRAINT "OrgTeamMember_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "public"."OrgTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."OrgTeamMember" ADD CONSTRAINT "OrgTeamMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."UserAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."OrgTeamCustomer" ADD CONSTRAINT "OrgTeamCustomer_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "public"."OrgTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."OrgTeamCustomer" ADD CONSTRAINT "OrgTeamCustomer_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "public"."Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."TechnicalOfficeRequest" ADD CONSTRAINT "TechnicalOfficeRequest_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "public"."OrgTeam"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed departments
INSERT INTO "public"."OrgDepartment" ("id", "code", "name", "updatedAt") VALUES
  ('org_dept_technical_office', 'TECHNICAL_OFFICE', 'Technical Office', CURRENT_TIMESTAMP),
  ('org_dept_sales', 'SALES', 'Sales', CURRENT_TIMESTAMP),
  ('org_dept_costing', 'COSTING', 'Costing', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
