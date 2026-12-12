# C2 Import Center — requirements (as given, 2026-12-12)

Source: the user's request in the planning session. Kept verbatim in substance; section numbers are the user's.

Goal: redesign the Admin Import Center so it can safely import the C2 Excel exports
(`Energya_C2_Data_1_Cables_Drums.xlsx`, `Energya_C2_Data_2_DBOM_Routing.xlsx`, `Energya_C2_Data_3_MBOM.xlsx`)
and future files even when workbook names, sheet names, column names, column order or structure change.
The Excel files are source data, not implementation instructions.

Current problems: importer picks the Read Me sheet; fixed column names (Specification Code, Cable Material Number,
Cable Desc, Drum Code, Raw Material); C2 uses Material No., C2 No., Designation, Drum No., Flange Diameter mm,
DBOM / Material No., Component No.; no C2 adapter in Admin UI; no flexible mapping UI; backend requires
approvedBatchNumber but UI never approves; assignment APIs exist without Admin UI; MBOM has >425,000 rows and must not
freeze the browser.

Before changes: inspect architecture; present plan and files; identify ambiguous business mappings; never invent data or
silently map; preserve functionality; add regression tests.

1. Generic Import Framework: workbook fingerprint + SHA256; discover all sheets; auto-exclude Read Me / Instructions /
   Metadata / Notes / empty sheets; header row detection when not row 1; column analysis; manual sheet and header-row
   selection when uncertain; flexible column mapping in Admin UI; configurable aliases/synonyms; saved Import Profiles
   per source/data type; tolerate changed sheet names, column names, column order, extra columns; preserve unknown
   columns raw; explicit confirmation of ambiguous mappings; no code changes for format changes. Display: source sheet,
   source column, target field, sample values, confidence, required/optional, validation result, warnings/errors.
2. C2 Staging Layer (additive): ImportBatch, ImportSourceFile, ImportSourceSheet, ImportSourceRow, SourceColumnMapping,
   ValidationIssue, ImportRelation. Each row keeps source file name, file SHA256, sheet name, original row number, raw
   JSON, normalized values, validation status, error/warning details. Original data stays available for audit, remap,
   reprocess.
3. Data types and expected fields: Cable Master (Material No., C2 No., Designation, Designation 2, Kind, Type, Status,
   Blocked, Customer Group, Put-up, Family, Cores, Outer Diameter mm, Weight kg/km, Created, Changed); Drum Master
   (Drum No., Designation, Class, Category, Flange Diameter mm, Core Diameter mm, Total Width mm, Usable Width mm,
   Edge mm, Drum Weight kg, Max Load kg, Property, Extra Info, Material Status, Blocked); Put-up to Drums (Put-up,
   Cables / Materials with it, Drum No., Drum Class, Drum Category, Flange Diameter mm, Usable Width mm, Max Load kg);
   Drums Used per Cable (Material No., Designation, Drum / LC Type, LC Type Name, Class, Times Used, Total Quantity,
   Last Used); DBOM (DBOM / Material No., C2 No., Variant, Designation, Type, Status, Items, Created, Changed);
   DBOM Items (DBOM / Material No., Variant, Pos., Component No., Component Designation, Component Type, Layer / Part,
   No. of Elements, No. of Drums/Spools, Material Type); Routings (Material No., C2 No., Variant, Preferred, Status,
   Lot Size, Operations, Created, Changed); MBOM (Material No., Routing Variant, Op. No., Machine, Operation Type, Item,
   Component No., Component Designation, Component Type, Quantity, Quantity incl. Scrap, Scrap %, For Quantity).
   Do not assume: C2 No. = Customer Code; Customer Group = Customer Master; Core Diameter = Barrel;
   Total Width = Inner Width; Component No. = Raw Material Code. These need Admin confirmation.
4. Admin Import Wizard (Administration → Master Data → Import Center): Upload, Detect structure, Select worksheet,
   Select header row, Map columns, Configure relationships, Validate, Preview, Submit for approval, Approve, Queue,
   Execute, Monitor job, Review results, Rollback if authorized. No SQL/code needed. Show source/valid/invalid/warning/
   duplicate/skipped/committed counts, progress %, current stage, downloadable validation report and rejected-row report.
5. Lifecycle: DRAFT → VALIDATED → AWAITING_APPROVAL → APPROVED → QUEUED → PROCESSING → COMPLETED; failures REJECTED,
   FAILED, CANCELLED, ROLLED_BACK. No final write before Preview; no commit before Approval; commit includes
   approvedBatchNumber; approved batch SHA256 must equal the commit request's; Approve button for authorized users;
   SHA256 idempotency; every action audited; rollback by batch; no partial commits after failure.
6. Customer Catalog & Assignment UI: create/select customer; map C2 Customer Group → Customer Master; assign many
   cables/drums; filter by Family, Customer Group, Status, Material Number / Class, Category, Status, Drum Code; set
   Available, Approved, Preferred; technical notes; remove; bulk preview before save; assignment audit history.
   FKs: cable in Cable Master, drum in Drum Master, customer in Customer Master. Reuse existing APIs where appropriate.
7. Preserve relationships: Cable → Put-up → Drum No. → Drum Master; Cable → DBOM → DBOM Items → Components;
   Material → Routing → MBOM → Operations → Machines → Components. Keep Variant, Routing Variant, Operation Type,
   Machine, Operation Number, Scrap %, Quantity, Drum/Spool info, source row refs. Do not force DBOM/MBOM into Cable BOM
   if information would be lost.
8. Performance: no whole workbook in React state; no single huge JSON request; backend durable background job;
   chunking/streaming; preview a sample while counting fully; batch processing; progress; backpressure and timeouts;
   responsive browser; metrics: read, validation, commit duration, rows/s, memory, error rate.
9. Security: existing RBAC; separate permissions Import / Approve / Rollback / Customer Assignment; PostgreSQL is
   authoritative; no localStorage SoT; validate size and type; reject unsupported Excel formats; ZIP-bomb protection;
   never log secrets; server-side mapping validation; tenant/customer isolation; audit actor, timestamp, batch, action.
10. Tests (with the three real files): discovery; Read Me exclusion; header detection; manual sheet selection; manual
    mapping; profiles save/reuse; previews for cable, drum, put-up→drum, drums-used-per-cable, DBOM, DBOM items,
    routing, MBOM; valid rows; missing required; duplicate material numbers; duplicate drum codes; unknown columns;
    changed sheet names; changed column names; changed order; extra columns; SHA256 idempotency; approval; worker queue;
    background processing; rollback; customer cable assignment; customer drum assignment; RBAC; large file; browser
    responsiveness; API response times; regression of existing master data imports. No fabricated production data.
11. Database: additive Prisma migrations only; never delete/overwrite production data; indexes on import batch, file
    hash, source material number, cable material number, drum code, customer assignment, DBOM material number, routing
    variant, MBOM material number; uniqueness and FKs where appropriate; source row references; reprocessable/auditable.
12. Deliverables: implementation; migrations; Admin UI; Import Profiles; API docs; worker docs; Admin guide (no code);
    customer assignment guide; DB schema report; UI change report; performance report; security report; test report
    with actual numbers; README with startup; Arabic HTML report (what was built, how to upload, map, approve, link
    cables/drums to customers, monitor large imports, fix validation errors, which future file changes need no code).
    Report every changed file and every unresolved business decision.
