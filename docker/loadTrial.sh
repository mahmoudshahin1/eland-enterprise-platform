#!/bin/sh
# TRIAL DATA ONLY: loads the sample data into a new, empty database from inside the app container, before the first start:
#   docker compose -f docker-compose.server.yml run --rm app sh docker/loadTrial.sh
# Needs scripts/trial (present in the trial package only).
set -e
[ -f scripts/trial/cables.ts ] || { echo "This package holds no trial data."; exit 1; }
: "${TEST_ACCOUNTS_PASSWORD:?Set TEST_ACCOUNTS_PASSWORD in .env}" "${ADMIN_SEED_PASSWORD:?Set ADMIN_SEED_PASSWORD in .env}"
export MAIL_TRANSPORT= MAIL_ALLOWED_RECIPIENTS=@energya.local MARKET_PRICE_AUTO_FETCH=off PORT=3999
node docker/dbcheck.cjs wait
echo "== schema"; npx prisma migrate deploy > /dev/null
[ "$(node docker/dbcheck.cjs cables)" = "0" ] || { echo "This database already has cables: nothing loaded."; exit 1; }
echo "== base data and accounts"
SEED_TEST_ACCOUNTS=1 npx tsx prisma/seed.ts > /dev/null
SEED_TEST_ACCOUNTS=1 npx tsx scripts/seedTestAccounts.ts > /dev/null
SEED_QUOTATION_FLOW_ACCOUNTS=1 npx tsx scripts/seedQuotationFlowAccounts.ts > /dev/null
npx tsx scripts/loadElandApprovedDeliveryMasters.ts > /dev/null
npx tsx scripts/backfillOrgHierarchy.ts > /dev/null
npx tsx scripts/trial/check-drums.ts > /dev/null
npx tsx scripts/trial/reference.ts
npx tsx scripts/trial/containers.ts
echo "== cables and sample quotations"
node dist/server.cjs > /tmp/trial-app.log 2>&1 &
APP=$!
trap 'kill $APP 2>/dev/null || true' EXIT
node -e "(async()=>{for(let i=0;i<90;i++){try{if((await fetch('http://127.0.0.1:3999/api/health')).ok)return}catch{}await new Promise(r=>setTimeout(r,2000))}process.exit(1)})()"
npx tsx scripts/trial/cables.ts
npx tsx scripts/trial/quotations.ts
# Every mail the sample records queued is closed unsent, so the worker finds nothing to send.
node -e "const{PrismaClient}=require('@prisma/client');const p=new PrismaClient();p.emailOutbox.updateMany({where:{status:'QUEUED'},data:{status:'FAILED'}}).then(r=>console.log(r.count+' queued mails closed unsent')).finally(()=>p.\$disconnect())"
echo "== trial data loaded"
