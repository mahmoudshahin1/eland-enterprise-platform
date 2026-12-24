-- Additive: index the foreign keys that point at ImportSourceRow.
-- Without these, deleting staged rows (re-stage, cancel, rollback) scans
-- ValidationIssue and ImportRelation once per deleted row (O(n*m)).
-- Observed: a 202,271-row batch delete ran for over 6 hours.

-- CreateIndex
CREATE INDEX "ValidationIssue_rowId_idx" ON "ValidationIssue"("rowId");

-- CreateIndex
CREATE INDEX "ImportRelation_sourceRowId_idx" ON "ImportRelation"("sourceRowId");
