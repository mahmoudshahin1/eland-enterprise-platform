#!/bin/bash
# Fresh install of the zip's tree into an empty eland_e2e, then the server from that tree's dist (npm start).
set -e
APP=${APP:-/home/user/fresh/energya-quotation-technical-office}
PIDFILE=/home/user/e2e-scripts/server.pid
[ -f $PIDFILE ] && kill $(cat $PIDFILE) 2>/dev/null || true; sleep 2
pkill -f "tsx server.ts" 2>/dev/null || true; pkill -f "dist/server.cjs" 2>/dev/null || true; sleep 1
source /home/user/e2eenv.sh; source /home/user/e2epw.sh
ADMIN=$(echo "$DATABASE_URL" | sed 's#/eland_e2e.*#/postgres#')
psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS eland_e2e WITH (FORCE)" -c "CREATE DATABASE eland_e2e"
cd $APP
npx prisma migrate deploy > /tmp/ci_migrate.log 2>&1; echo "migrate ok: $(grep -c migration.sql /tmp/ci_migrate.log) migrations"
npx prisma db seed > /tmp/ci_seed.log 2>&1; echo "seed ok"
SEED_QUOTATION_FLOW_ACCOUNTS=1 npx tsx scripts/seedQuotationFlowAccounts.ts > /tmp/ci_accounts.log 2>&1; echo "accounts ok: $(grep -c '@' /tmp/ci_accounts.log) lines"
cd /home/user/wt-ui && npx tsx /home/user/e2e-scripts/seedContainers.mts > /tmp/ci_containers.log 2>&1; echo "containers ok"
cd $APP && PORT=3847 nohup node dist/server.cjs > /home/user/e2e-scripts/server.log 2>&1 &
echo $! > $PIDFILE
for i in $(seq 1 60); do curl -s -o /dev/null http://127.0.0.1:3847/api/health && break; sleep 1; done
echo "server pid $(cat $PIDFILE)"; tail -3 /home/user/e2e-scripts/server.log
