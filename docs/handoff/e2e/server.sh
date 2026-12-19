#!/bin/bash
# Start or restart the app server for the UI run (tsx server.ts from E2E_APP_ROOT on E2E_PORT, default 3847).
# Paths and env files: env.sh. Refuses unless DATABASE_URL is an e2e test database (checkDb.mjs).
source "$(dirname "${BASH_SOURCE[0]}")/env.sh" || exit 1
e2e_check_db || exit 1
PIDFILE="$E2E_WORK/server.pid"
LOG="$E2E_WORK/server.log"
# Only the server this script started (its pid file); nothing else is stopped.
if [ -f "$PIDFILE" ]; then kill "$(cat "$PIDFILE")" 2>/dev/null; rm -f "$PIDFILE"; sleep 2; fi
cd "$E2E_APP_ROOT" || exit 1
PORT="$E2E_PORT" nohup node "$E2E_APP_ROOT/node_modules/tsx/dist/cli.mjs" server.ts > "$LOG" 2>&1 &
echo $! > "$PIDFILE"
for i in $(seq 1 60); do curl -s -o /dev/null "$E2E_BASE/api/health" && break; sleep 1; done
echo "server pid $(cat "$PIDFILE") on $E2E_BASE (log: $LOG)"; tail -3 "$LOG"
