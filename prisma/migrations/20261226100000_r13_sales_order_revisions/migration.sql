-- R13-10B: Sales Order revisions (Rev.0, Rev.1, ...) and the Sales Order Amendment. Additive: three tables, one enum, functions, triggers and a
-- backfill. No existing column is changed and nothing is deleted or rewritten.
--
--   "EpcSalesOrderRevision" / "EpcSalesOrderRevisionLine"
--        One immutable row per revision of an order (root order id and number, revNo from 0, the exact Quotation Version, a snapshot of the
--        header and of every line, who approved, when, why, the previous revision, the amendment that made it). INSERT-ONLY: the database refuses
--        every update, and every delete while the order exists; revNo goes up by one and names the previous revision.
--   "SalesOrderAmendment"
--        A revised Quotation Version waiting to become the next revision of an order (path A: the customer accepted it; path B: it was approved
--        and released internally). It never changes the order. Only its status moves, once, from PENDING_APPROVAL to APPROVED or SUPERSEDED; it is
--        never deleted; at most one is PENDING_APPROVAL per order (partial unique index).
--   Rev.0
--        Written by the database when an order is created: a deferred constraint trigger fires at COMMIT, when the header and its lines exist, so
--        no creation path can forget it. The backfill gives every existing order its Rev.0 from its present state. Existing chains of orders that
--        were superseded one by the other are NOT converted into revisions (nothing is guessed): they stay as they are and a script lists them.
--   "EpcSalesOrder"."revisionNo" (default 1) is kept: it is set to the latest revNo + 1 when a revision is approved (old 1 = Rev.0).
--
-- Rollback (run in this order; the order rows themselves are not touched by this migration):
--   DROP TRIGGER IF EXISTS "EpcSalesOrder_r13_rev0" ON "EpcSalesOrder";
--   DROP TRIGGER IF EXISTS "EpcSalesOrderRevision_r13_guard" ON "EpcSalesOrderRevision";
--   DROP TRIGGER IF EXISTS "EpcSalesOrderRevision_r13_chain" ON "EpcSalesOrderRevision";
--   DROP TRIGGER IF EXISTS "EpcSalesOrderRevisionLine_r13_guard" ON "EpcSalesOrderRevisionLine";
--   DROP TRIGGER IF EXISTS "SalesOrderAmendment_r13_guard" ON "SalesOrderAmendment";
--   DROP TABLE "EpcSalesOrderRevisionLine"; DROP TABLE "EpcSalesOrderRevision"; DROP TABLE "SalesOrderAmendment";
--   DROP TYPE "SalesOrderAmendmentStatus";
--   DROP FUNCTION r13_so_rev0_trigger(); DROP FUNCTION r13_so_record_rev0(text); DROP FUNCTION r13_so_header_snapshot("EpcSalesOrder");
--   DROP FUNCTION r13_so_revision_guard(); DROP FUNCTION r13_so_revision_chain(); DROP FUNCTION r13_so_revision_line_guard(); DROP FUNCTION r13_so_amendment_guard();

CREATE TYPE "SalesOrderAmendmentStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'SUPERSEDED');

CREATE TABLE "EpcSalesOrderRevision" (
  "id" TEXT NOT NULL,
  "salesOrderId" TEXT NOT NULL,
  "salesOrderNumber" TEXT NOT NULL,
  "revNo" INTEGER NOT NULL,
  "quotationId" TEXT,
  "quotationNumber" TEXT,
  "quotationVersionNo" INTEGER,
  "inquiryId" TEXT,
  "headerSnapshot" JSONB NOT NULL,
  "approvedBy" TEXT NOT NULL,
  "approvedByUserId" TEXT,
  "approvedAt" TIMESTAMP(3) NOT NULL,
  "reason" TEXT NOT NULL,
  "previousRevisionId" TEXT,
  "amendmentId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EpcSalesOrderRevision_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EpcSalesOrderRevision_salesOrderId_revNo_key" ON "EpcSalesOrderRevision"("salesOrderId", "revNo");
CREATE UNIQUE INDEX "EpcSalesOrderRevision_amendmentId_key" ON "EpcSalesOrderRevision"("amendmentId");
CREATE INDEX "EpcSalesOrderRevision_quotationId_idx" ON "EpcSalesOrderRevision"("quotationId");
ALTER TABLE "EpcSalesOrderRevision" ADD CONSTRAINT "EpcSalesOrderRevision_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "EpcSalesOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "EpcSalesOrderRevisionLine" (
  "id" TEXT NOT NULL,
  "revisionId" TEXT NOT NULL,
  "lineNumber" INTEGER NOT NULL,
  "quotationLineId" TEXT,
  "materialNumber" TEXT,
  "itemCode" TEXT,
  "itemDescription" TEXT NOT NULL,
  "customerCableCode" TEXT,
  "quantity" DECIMAL(65,30) NOT NULL,
  "quantityUom" TEXT NOT NULL,
  "unitPrice" DECIMAL(65,30),
  "discountPercent" DECIMAL(65,30),
  "netPrice" DECIMAL(65,30),
  "lineAmount" DECIMAL(65,30),
  "lengthMeters" DECIMAL(65,30),
  "cuttingLengthMeters" DECIMAL(65,30),
  "numberOfCuts" INTEGER,
  "drumType" TEXT,
  "drumSize" TEXT,
  "drumQuantity" DECIMAL(65,30),
  "lineSnapshot" JSONB NOT NULL,
  CONSTRAINT "EpcSalesOrderRevisionLine_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EpcSalesOrderRevisionLine_revisionId_idx" ON "EpcSalesOrderRevisionLine"("revisionId");
ALTER TABLE "EpcSalesOrderRevisionLine" ADD CONSTRAINT "EpcSalesOrderRevisionLine_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "EpcSalesOrderRevision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "SalesOrderAmendment" (
  "id" TEXT NOT NULL,
  "salesOrderId" TEXT NOT NULL,
  "salesOrderNumber" TEXT NOT NULL,
  "fromRevisionId" TEXT NOT NULL,
  "toQuotationId" TEXT NOT NULL,
  "toQuotationNumber" TEXT,
  "toQuotationVersionNo" INTEGER,
  "toInquiryId" TEXT,
  "path" TEXT NOT NULL,
  "preparedBy" TEXT NOT NULL,
  "preparedByUserId" TEXT,
  "preparedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" "SalesOrderAmendmentStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
  "supersededByAmendmentId" TEXT,
  "decidedBy" TEXT,
  "decidedByUserId" TEXT,
  "decidedAt" TIMESTAMP(3),
  "decisionReason" TEXT,
  "approvedRevisionId" TEXT,
  CONSTRAINT "SalesOrderAmendment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SalesOrderAmendment_salesOrderId_status_idx" ON "SalesOrderAmendment"("salesOrderId", "status");
CREATE UNIQUE INDEX "SalesOrderAmendment_one_pending_per_order" ON "SalesOrderAmendment"("salesOrderId") WHERE "status" = 'PENDING_APPROVAL';
ALTER TABLE "SalesOrderAmendment" ADD CONSTRAINT "SalesOrderAmendment_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "EpcSalesOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The commercial header of an order as a revision keeps it (status, form details, document approval and ERP fields are not part of what a revision approves).
CREATE FUNCTION r13_so_header_snapshot(o "EpcSalesOrder") RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'salesOrderNumber', o."salesOrderNumber", 'orderOrigin', o."orderOrigin", 'orderFulfillmentMode', o."orderFulfillmentMode",
    'customerId', o."customerId", 'customerMasterId', o."customerMasterId", 'customerName', o."customerName", 'customerReference', o."customerReference",
    'currency', o."currency", 'paymentTerms', o."paymentTerms", 'deliveryTerms', o."deliveryTerms", 'incoterms', o."incoterms",
    'billTo', o."billTo", 'shipTo', o."shipTo", 'requestedDeliveryDate', o."requestedDeliveryDate",
    'quotationId', o."quotationId", 'inquiryId', o."inquiryId", 'commitmentId', o."commitmentId")
$$;

-- Writes Rev.0 of an order from its present state (header and lines), once. Context settings (all optional): app.so_rev_by, app.so_rev_reason.
CREATE FUNCTION r13_so_record_rev0(order_id text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE o "EpcSalesOrder"%ROWTYPE; q "CommercialQuotation"%ROWTYPE; rev_id text := 'sor_' || replace(gen_random_uuid()::text, '-', '');
BEGIN
  SELECT * INTO o FROM "EpcSalesOrder" WHERE "id" = order_id;
  IF NOT FOUND THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM "EpcSalesOrderRevision" WHERE "salesOrderId" = order_id) THEN RETURN; END IF;
  IF o."quotationId" IS NOT NULL THEN SELECT * INTO q FROM "CommercialQuotation" WHERE "id" = o."quotationId"; END IF;
  INSERT INTO "EpcSalesOrderRevision" ("id", "salesOrderId", "salesOrderNumber", "revNo", "quotationId", "quotationNumber", "quotationVersionNo", "inquiryId",
                                       "headerSnapshot", "approvedBy", "approvedAt", "reason")
  VALUES (rev_id, o."id", o."salesOrderNumber", 0, o."quotationId", q."quotationNumber", q."versionNo", o."inquiryId", r13_so_header_snapshot(o),
          COALESCE(nullif(current_setting('app.so_rev_by', true), ''), o."createdBy", 'System'), o."createdAt",
          COALESCE(nullif(current_setting('app.so_rev_reason', true), ''), 'Revision 0: the order as it was created'));
  INSERT INTO "EpcSalesOrderRevisionLine" ("id", "revisionId", "lineNumber", "quotationLineId", "materialNumber", "itemCode", "itemDescription", "customerCableCode",
          "quantity", "quantityUom", "unitPrice", "discountPercent", "netPrice", "lineAmount", "lengthMeters", "cuttingLengthMeters", "numberOfCuts",
          "drumType", "drumSize", "drumQuantity", "lineSnapshot")
  SELECT 'sorl_' || replace(gen_random_uuid()::text, '-', ''), rev_id, l."lineNumber", l."quotationLineId", l."materialNumber", l."itemCode", l."itemDescription",
         l."customerCableCode", l."quantity", l."quantityUom", l."unitPrice", l."discountPercent", l."netPrice", l."lineAmount", l."lengthMeters",
         l."cuttingLengthMeters", l."numberOfCuts", l."drumType", l."drumSize", l."drumQuantity", to_jsonb(l) - 'id' - 'salesOrderId' - 'createdAt'
  FROM "EpcSalesOrderLine" l WHERE l."salesOrderId" = order_id;
END $$;

-- The creation of an order makes its Rev.0 at COMMIT, when the header and its lines both exist (a deferred constraint trigger).
CREATE FUNCTION r13_so_rev0_trigger() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM r13_so_record_rev0(NEW."id");
  RETURN NULL;
END $$;

-- A revision is history: never updated, and never deleted while its order exists (a revision goes only with an order that is itself deleted).
CREATE FUNCTION r13_so_revision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A Sales Order revision is never changed (% Rev.%).', OLD."salesOrderNumber", OLD."revNo" USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM "EpcSalesOrder" WHERE "id" = OLD."salesOrderId") THEN
    RAISE EXCEPTION 'A Sales Order revision is never deleted (% Rev.%).', OLD."salesOrderNumber", OLD."revNo" USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN OLD;
END $$;

CREATE FUNCTION r13_so_revision_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A Sales Order revision line is never changed.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM "EpcSalesOrderRevision" WHERE "id" = OLD."revisionId") THEN
    RAISE EXCEPTION 'A Sales Order revision line is never deleted.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN OLD;
END $$;

-- The chain: Rev.0 has no previous revision; every other revision is the latest revNo plus one and names the latest revision as its previous one.
CREATE FUNCTION r13_so_revision_chain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE latest "EpcSalesOrderRevision"%ROWTYPE;
BEGIN
  SELECT * INTO latest FROM "EpcSalesOrderRevision" WHERE "salesOrderId" = NEW."salesOrderId" ORDER BY "revNo" DESC LIMIT 1;
  IF NOT FOUND THEN
    IF NEW."revNo" <> 0 OR NEW."previousRevisionId" IS NOT NULL THEN
      RAISE EXCEPTION 'The first revision of an order is Rev.0 with no previous revision.' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  ELSE
    IF NEW."revNo" <> latest."revNo" + 1 OR NEW."previousRevisionId" IS DISTINCT FROM latest."id" THEN
      RAISE EXCEPTION 'Revision % of % must follow Rev.% (the previous revision).', NEW."revNo", NEW."salesOrderNumber", latest."revNo" USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- An amendment never changes what it names. Its status moves once: PENDING_APPROVAL to APPROVED or SUPERSEDED. It is never deleted while the order exists.
CREATE FUNCTION r13_so_amendment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM "EpcSalesOrder" WHERE "id" = OLD."salesOrderId") THEN
      RAISE EXCEPTION 'A Sales Order amendment is never deleted.' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."salesOrderId" IS DISTINCT FROM OLD."salesOrderId" OR NEW."salesOrderNumber" IS DISTINCT FROM OLD."salesOrderNumber" OR NEW."fromRevisionId" IS DISTINCT FROM OLD."fromRevisionId"
     OR NEW."toQuotationId" IS DISTINCT FROM OLD."toQuotationId" OR NEW."path" IS DISTINCT FROM OLD."path" OR NEW."preparedBy" IS DISTINCT FROM OLD."preparedBy"
     OR NEW."preparedByUserId" IS DISTINCT FROM OLD."preparedByUserId" OR NEW."preparedAt" IS DISTINCT FROM OLD."preparedAt" THEN
    RAISE EXCEPTION 'A Sales Order amendment never changes what it names.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."status" <> 'PENDING_APPROVAL' THEN
    RAISE EXCEPTION 'A decided Sales Order amendment (%) is never changed.', OLD."status" USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;

-- Backfill: Rev.0 of every existing order from its present state (before the guards exist, so the backfill is not run through them).
SELECT set_config('app.so_rev_reason', 'Revision 0: the order as it was when revisions were introduced', true);
SELECT r13_so_record_rev0(o."id") FROM "EpcSalesOrder" o;
SELECT set_config('app.so_rev_reason', '', true);

CREATE CONSTRAINT TRIGGER "EpcSalesOrder_r13_rev0" AFTER INSERT ON "EpcSalesOrder" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION r13_so_rev0_trigger();
CREATE TRIGGER "EpcSalesOrderRevision_r13_guard" BEFORE UPDATE OR DELETE ON "EpcSalesOrderRevision" FOR EACH ROW EXECUTE FUNCTION r13_so_revision_guard();
CREATE TRIGGER "EpcSalesOrderRevision_r13_chain" BEFORE INSERT ON "EpcSalesOrderRevision" FOR EACH ROW EXECUTE FUNCTION r13_so_revision_chain();
CREATE TRIGGER "EpcSalesOrderRevisionLine_r13_guard" BEFORE UPDATE OR DELETE ON "EpcSalesOrderRevisionLine" FOR EACH ROW EXECUTE FUNCTION r13_so_revision_line_guard();
CREATE TRIGGER "SalesOrderAmendment_r13_guard" BEFORE UPDATE OR DELETE ON "SalesOrderAmendment" FOR EACH ROW EXECUTE FUNCTION r13_so_amendment_guard();
