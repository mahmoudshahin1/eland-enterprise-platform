-- Sales quotation list: newest activity first (ORDER BY "updatedAt" DESC, id). With this index the page is
-- read in index order instead of sorting every current version on each request.
CREATE INDEX IF NOT EXISTS "CommercialInquiry_updatedAt_id_idx" ON "CommercialInquiry"("updatedAt" DESC, "id");
