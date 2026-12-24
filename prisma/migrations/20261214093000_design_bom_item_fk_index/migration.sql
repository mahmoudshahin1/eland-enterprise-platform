-- ON DELETE CASCADE from DesignBom scanned DesignBomItem per deleted header (found by the Task 9 realistic run: 8+ min to roll back 20k headers).
CREATE INDEX "DesignBomItem_designBomId_idx" ON "DesignBomItem"("designBomId");
