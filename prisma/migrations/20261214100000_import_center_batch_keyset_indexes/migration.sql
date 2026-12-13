-- Additive only. Keyset paging of one batch's rows/issues in id order (CSV reports, promotion pager).
-- Without these the planner walked the primary key across every batch (6.7 s for a batch with no
-- planned rows among 1.5M staged rows).
CREATE INDEX "ImportSourceRow_batchId_id_idx" ON "ImportSourceRow"("batchId", "id");
CREATE INDEX "ValidationIssue_batchId_id_idx" ON "ValidationIssue"("batchId", "id");
