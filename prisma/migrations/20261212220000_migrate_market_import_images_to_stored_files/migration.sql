ALTER TABLE "MarketMetalImportBatch" ADD COLUMN "storedFileId" TEXT;
ALTER TABLE "MarketMetalImportBatch" ADD CONSTRAINT "MarketMetalImportBatch_storedFileId_fkey" FOREIGN KEY ("storedFileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
