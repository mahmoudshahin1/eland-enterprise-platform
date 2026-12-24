ALTER TABLE "CommercialInquiryAttachment" ADD COLUMN "storedFileId" TEXT;
ALTER TABLE "CommercialInquiryAttachment" ALTER COLUMN "content" DROP NOT NULL;
ALTER TABLE "CableMasterAttachment" ADD COLUMN "storedFileId" TEXT;
ALTER TABLE "CableMasterAttachment" ALTER COLUMN "content" DROP NOT NULL;
ALTER TABLE "CommercialInquiryLineAttachment" ADD COLUMN "storedFileId" TEXT;
ALTER TABLE "CommercialInquiryLineAttachment" ALTER COLUMN "content" DROP NOT NULL;
ALTER TABLE "CaseAttachment" ADD COLUMN "storedFileId" TEXT;
ALTER TABLE "CaseAttachment" ALTER COLUMN "content" DROP NOT NULL;

ALTER TABLE "CommercialInquiryAttachment" ADD CONSTRAINT "CommercialInquiryAttachment_storedFileId_fkey" FOREIGN KEY ("storedFileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CableMasterAttachment" ADD CONSTRAINT "CableMasterAttachment_storedFileId_fkey" FOREIGN KEY ("storedFileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CommercialInquiryLineAttachment" ADD CONSTRAINT "CommercialInquiryLineAttachment_storedFileId_fkey" FOREIGN KEY ("storedFileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CaseAttachment" ADD CONSTRAINT "CaseAttachment_storedFileId_fkey" FOREIGN KEY ("storedFileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
