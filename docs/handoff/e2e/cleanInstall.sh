#!/bin/bash
# Fresh install into an EMPTY e2e database, then the built server (dist/server.cjs, from `npm run build`).
# DROPS AND RECREATES the database named in DATABASE_URL, so it refuses unless that name ends in _e2e (checkDb.mjs)
# and the database runs on this machine. Paths and env files: env.sh. E2E_INSTALL_ROOT: the tree to install from
# (default: E2E_APP_ROOT). Needs psql on PATH and a Postgres user allowed to create databases.
set -e
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
e2e_check_db
[ -n "$TEST_ACCOUNTS_PASSWORD" ] || { echo "[e2e] TEST_ACCOUNTS_PASSWORD is not set (in the shell, or in E2E_PW_FILE)." >&2; exit 1; }
APP="${E2E_INSTALL_ROOT:-$E2E_APP_ROOT}"
[ -f "$APP/dist/server.cjs" ] || { echo "[e2e] $APP/dist/server.cjs is missing: run npm run build in $APP first." >&2; exit 1; }
DB_NAME="$(node -e 'const u=new URL(process.env.DATABASE_URL);process.stdout.write(decodeURIComponent(u.pathname.slice(1)))')"
DB_HOST="$(node -e 'process.stdout.write(new URL(process.env.DATABASE_URL).hostname)')"
case "$DB_HOST" in localhost|127.0.0.1|::1|\[::1\]) ;; *) echo "[e2e] Refusing to drop a database on $DB_HOST; cleanInstall.sh only runs on a local database." >&2; exit 1 ;; esac
# The same server and user, on the maintenance database "postgres", to drop and create the e2e database.
ADMIN="$(node -e 'const u=new URL(process.env.DATABASE_URL);u.pathname="/postgres";process.stdout.write(u.toString())')"
PIDFILE="$E2E_WORK/server.pid"
LOGS="$E2E_WORK/logs"
if [ -f "$PIDFILE" ]; then kill "$(cat "$PIDFILE")" 2>/dev/null || true; rm -f "$PIDFILE"; sleep 2; fi
psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS \"$DB_NAME\" WITH (FORCE)" -c "CREATE DATABASE \"$DB_NAME\""
cd "$APP"
step() { local name="$1" log="$LOGS/ci_$1.log"; shift; "$@" > "$log" 2>&1 || { echo "[e2e] $name failed; see $log" >&2; tail -5 "$log" >&2; exit 1; }; }
step migrate npx prisma migrate deploy; echo "migrate ok: $(grep -c migration.sql "$LOGS/ci_migrate.log") migrations"
step seed npx prisma db seed; echo "seed ok"
SEED_TEST_ACCOUNTS=1 step accounts npx tsx scripts/seedAllTestAccounts.ts; echo "accounts: $(tail -1 "$LOGS/ci_accounts.log")"
cd "$E2E_APP_ROOT" && step containers npx tsx "$E2E_SCRIPTS/seedContainers.mts"; echo "containers ok"
cd "$APP" && PORT="$E2E_PORT" nohup node dist/server.cjs > "$E2E_WORK/server.log" 2>&1 &
echo $! > "$PIDFILE"
for i in $(seq 1 60); do curl -s -o /dev/null "$E2E_BASE/api/health" && break; sleep 1; done
echo "server pid $(cat "$PIDFILE") on $E2E_BASE"; tail -3 "$E2E_WORK/server.log"
