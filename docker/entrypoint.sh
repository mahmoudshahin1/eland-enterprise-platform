#!/bin/sh
# Energya Quotation standalone container start-up.
# Order: wait for PostgreSQL -> migrations -> base seed (+ admin) -> master data (first boot)
#        -> costing seed (first boot, rc6) -> test accounts (opt-in) -> server.
set -e

echo "[entrypoint] Energya Quotation ${APP_VERSION:-}"
node docker/dbcheck.cjs wait

if [ "${SKIP_MIGRATE:-0}" != "1" ]; then
  echo "[entrypoint] applying database migrations (prisma migrate deploy)"
  npx prisma migrate deploy
fi

if [ "${RUN_SEED:-1}" = "1" ]; then
  # Idempotent upserts: cable parameters, number sequences, identity roles, incoterms.
  # Creates the 'admin' user once when ADMIN_SEED_PASSWORD is set.
  echo "[entrypoint] base seed (idempotent)"
  npx tsx prisma/seed.ts
fi

if [ "${IMPORT_MASTERS:-1}" = "1" ]; then
  CABLES="$(node docker/dbcheck.cjs cables)"
  if [ "$CABLES" = "0" ]; then
    echo "[entrypoint] CableMaster is empty: importing official master data from data/source"
    npx tsx scripts/importAllMasters.ts
  else
    echo "[entrypoint] master data present ($CABLES cables): import skipped"
  fi
fi

if [ "${LOAD_DELIVERY_MASTERS:-1}" = "1" ]; then
  # rc8: approved delivery combinations (country / incoterm / destination port) of the customers that have
  # them in the old project, e.g. ELAND (Doncaster DAP, Rotterdam CIF, Sines / Lisbon …). Idempotent.
  echo "[entrypoint] customer delivery combinations (ports) — idempotent"
  npx tsx scripts/loadElandApprovedDeliveryMasters.ts > /tmp/delivery-masters.log 2>&1 \
    && echo "[entrypoint] delivery combinations ready" \
    || echo "[entrypoint] delivery combinations skipped (see /tmp/delivery-masters.log)"
fi

if [ "${APPLY_COSTING_SEED:-1}" = "1" ]; then
  # rc6: CostSheet parameters, FX, LME, formulas, pricing rule and priced raw materials from
  # database/costing_seed_ready.sql, only while no CostingEstimateSetting exists (first boot).
  # Without it VIP "Calculate" stops with SETTINGS_MISSING on a fresh database.
  echo "[entrypoint] costing seed (first boot only)"
  node docker/applyCostingSeed.cjs
fi

if [ "${SEED_TEST_ACCOUNTS:-0}" = "1" ]; then
  # The accounts of each department first (manager, section head, two staff; Sales and the Technical Office by
  # region), since they create the departments and teams; then one account for every other role.
  echo "[entrypoint] test accounts of every department"
  SEED_QUOTATION_FLOW_ACCOUNTS=1 npx tsx scripts/seedQuotationFlowAccounts.ts
  echo "[entrypoint] test accounts for every role"
  npx tsx scripts/seedTestAccounts.ts
fi

echo "[entrypoint] customer portal permission backfill (idempotent)"
npx tsx scripts/backfillCustomerPortalPermissions.ts

echo "[entrypoint] Phase 3A/3B costing English-only & org hierarchy backfill (idempotent)"
npx tsx scripts/fixCostingArabicData.ts
npx tsx scripts/backfillOrgHierarchy.ts

echo "[entrypoint] starting web server on port ${PORT:-3860}"
exec node dist/server.cjs
