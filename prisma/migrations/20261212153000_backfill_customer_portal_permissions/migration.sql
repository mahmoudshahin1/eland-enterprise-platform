-- Customer portal access is explicit. Backfill the baseline for existing active links;
-- owners can later reduce or extend access through the customer-user permission UI.
INSERT INTO "CustomerUserPermission" ("id", "customerUserId", "permissionCode", "createdBy")
SELECT md5(cu."id" || ':' || p."permissionCode"), cu."id", p."permissionCode", 'migration'
FROM "CustomerUser" cu
CROSS JOIN (VALUES
  ('CUSTOMER_PORTAL:CATALOG:VIEW'),
  ('CUSTOMER_PORTAL:INQUIRY:VIEW'),
  ('CUSTOMER_PORTAL:INQUIRY:CREATE'),
  ('CUSTOMER_PORTAL:INQUIRY:UPDATE'),
  ('CUSTOMER_PORTAL:QUOTATION:VIEW'),
  ('CUSTOMER_PORTAL:DOCUMENT:VIEW'),
  ('CUSTOMER_PORTAL:SERVICE_CASE:VIEW'),
  ('CUSTOMER_PORTAL:SERVICE_CASE:CREATE'),
  ('CUSTOMER_PORTAL:SERVICE_CASE:UPDATE')
) AS p("permissionCode")
WHERE cu."status" = 'ACTIVE'
  AND NOT EXISTS (
    SELECT 1 FROM "CustomerUserPermission" existing
    WHERE existing."customerUserId" = cu."id"
      AND existing."permissionCode" = p."permissionCode"
  );
