#!/bin/bash
# The whole ordinary quotation flow with pictures, on a small invented data set, in one command:
#   E2E_ENV_FILE=~/flow-check.env ./run.sh            (or DATABASE_URL and TEST_ACCOUNTS_PASSWORD already exported)
# 1 drops and makes the _e2e database again, 2 starts the app, the mail worker and a local mail catcher, 3 enters the
# data through the screens (masters.mjs), 4 walks every scenario (scenarios.mjs), 5 writes the report (report.mjs).
# Refuses any database whose name does not end in _e2e or that is not on this machine (../env.sh, ../checkDb.mjs).
#   run.sh all | db | up | masters | scenarios [key ...] | report | down        (default: all)
# FLOWCHECK_TEMPLATE_DB: a migrated, empty local database to copy instead of running the migrations; refused when it misses one.
# PW_CHROMIUM: a Chromium binary, when Playwright's own is not installed (npx playwright install chromium).
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export E2E_PORT="${E2E_PORT:-3855}"
source "$here/../env.sh" || exit 1
e2e_check_db || exit 1
[ -n "$TEST_ACCOUNTS_PASSWORD" ] || { echo "[flow check] TEST_ACCOUNTS_PASSWORD is not set." >&2; exit 1; }
case "$(node -e 'const u=new URL(process.env.DATABASE_URL);process.stdout.write(u.searchParams.has("host")?"other":u.hostname)')" in localhost|127.0.0.1|::1|\[::1\]) ;; *) echo "[flow check] Only a local database." >&2; exit 1 ;; esac
OUT="$E2E_WORK/flow-check"; mkdir -p "$OUT/shots"
export FLOWCHECK_SMTP_PORT="${FLOWCHECK_SMTP_PORT:-2526}" FLOWCHECK_MAILS="$OUT/mails.jsonl"
export MARKET_PRICE_AUTO_FETCH=off MAIL_TRANSPORT=smtp SMTP_HOST=127.0.0.1 SMTP_PORT="$FLOWCHECK_SMTP_PORT" SMTP_SECURE=none SMTP_USER= SMTP_PASS= GEMINI_API_KEY= SMTP_FROM=flow-check@local.test APP_BASE_URL="$E2E_BASE" STORAGE_ROOT="$OUT/storage"

# Stops the helpers this script started, and only while the process of the pid file is still that helper.
stop_helpers() {
  local f pid
  for f in worker mail; do
    pid="$(cat "$OUT/$f.pid" 2>/dev/null)"; rm -f "$OUT/$f.pid"
    case "$([ -n "$pid" ] && ps -p "$pid" -f 2>/dev/null)" in *jobs/worker*|*mailCatcher*) kill "$pid" 2>/dev/null ;; esac
  done
  return 0
}
helper() { local name="$1"; shift; nohup "$@" > "$OUT/$name.log" 2>&1 & echo $! > "$OUT/$name.pid"; }
mail_answers() { node -e 'const s=require("net").connect(+process.env.FLOWCHECK_SMTP_PORT,"127.0.0.1");s.on("data",d=>process.exit(/flow check catcher/.test(d)?0:3)).on("error",()=>process.exit(1));setTimeout(()=>process.exit(2),2000)'; }
step() { local name="$1"; shift; "$@" > "$OUT/$name.log" 2>&1 || { echo "[flow check] $name failed, see $OUT/$name.log" >&2; tail -5 "$OUT/$name.log" >&2; exit 1; }; echo "$name ok"; }

down() { stop_helpers; e2e_stop_own_server; }
# A template that misses a migration would test an old schema.
template_is_current() {
  local url done_ m missing=""
  url="$(node -e 'const u=new URL(process.env.DATABASE_URL);u.search="";process.stdout.write(u.toString())')"
  done_=" $(psql "$url" -Atc 'select migration_name from "_prisma_migrations" where finished_at is not null' | tr '\n' ' ') "
  for m in $done_; do [ -d "prisma/migrations/$m" ] || { echo "[flow check] The template database holds a migration this code does not have: $m" >&2; exit 1; }; done
  for m in prisma/migrations/*/; do m="$(basename "$m")"; case "$done_" in *" $m "*) ;; *) missing="$missing $m" ;; esac; done
  [ -z "$missing" ] || { echo "[flow check] The template database misses migrations:$missing" >&2; exit 1; }
}
db() {
  down
  local name admin
  name="$(node -e 'const u=new URL(process.env.DATABASE_URL);process.stdout.write(decodeURIComponent(u.pathname.slice(1)))')"
  admin="$(node -e 'const u=new URL(process.env.DATABASE_URL);u.pathname="/postgres";u.search="";process.stdout.write(u.toString())')"
  psql "$admin" -q -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$name\" WITH (FORCE)" -c "CREATE DATABASE \"$name\"${FLOWCHECK_TEMPLATE_DB:+ TEMPLATE \"$FLOWCHECK_TEMPLATE_DB\"}" || exit 1
  rm -f "$OUT"/*-offer.pdf "$OUT"/*-offer.jpg
  rm -rf "$OUT/report" "$OUT/shots" "$OUT/storage" "$OUT/state.json" "$OUT/results.json" "$OUT/mails.jsonl"; mkdir -p "$OUT/shots" "$OUT/storage"
  cd "$E2E_APP_ROOT" || exit 1
  if [ -z "$FLOWCHECK_TEMPLATE_DB" ]; then step migrate npx prisma migrate deploy; else template_is_current; fi
  step seed npm run -s prisma:seed
  SEED_TEST_ACCOUNTS=1 step accounts npm run -s seed:test-accounts
}
up() {
  stop_helpers; e2e_stop_own_server; e2e_refuse_if_busy || exit 1
  cd "$E2E_APP_ROOT" || exit 1
  mail_answers; [ $? = 1 ] || { echo "[flow check] Port $FLOWCHECK_SMTP_PORT is taken; export another FLOWCHECK_SMTP_PORT." >&2; exit 1; }
  helper mail node "$here/mailCatcher.mjs"
  for _ in 1 2 3 4 5 6 7 8 9 10; do mail_answers && break; sleep 0.5; done
  mail_answers || { echo "[flow check] The local mail catcher did not start; nothing else is started, so no mail can leave." >&2; stop_helpers; exit 1; }
  PORT="$E2E_PORT" nohup node node_modules/tsx/dist/cli.mjs server.ts > "$E2E_WORK/server.log" 2>&1 &
  e2e_record_pid $!
  e2e_wait_started "$E2E_WORK/server.log" || { stop_helpers; exit 1; }
  helper worker node node_modules/tsx/dist/cli.mjs src/server/jobs/worker.ts
}
what="${1:-all}"; shift || true
case "$what" in
  db) db ;; up) up ;; down) down ;;
  masters) node "$here/masters.mjs" "$@" ;;
  scenarios) node "$here/scenarios.mjs" "$@" ;;
  report) node "$here/report.mjs" ;;
  all) trap down EXIT; trap 'exit 130' INT TERM; db; up; node "$here/masters.mjs" && node "$here/scenarios.mjs"; rc=$?; node "$here/report.mjs"; exit $rc ;;
  *) echo "usage: run.sh all|db|up|masters|scenarios [key ...]|report|down" >&2; exit 2 ;;
esac
