#!/bin/bash
# Start or restart the app server for the UI run (tsx server.ts from E2E_APP_ROOT on E2E_PORT, default 3847).
# Paths and env files: env.sh. Refuses unless DATABASE_URL is an e2e test database (checkDb.mjs), and when anything
# already answers on the port (stop `npm run dev` first, or `export E2E_PORT=3850` so every e2e script in this shell
# uses that port). Fails unless the started server stays up and answers /api/health. Records its pid and address
# (server.pid, server.base under E2E_WORK); stop it with stop.sh.
source "$(dirname "${BASH_SOURCE[0]}")/env.sh" || exit 1
e2e_check_db || exit 1
LOG="$E2E_WORK/server.log"
# Only the server this script started (its pid file) is stopped; then the port must be free, so the steps can never
# reach another server (npm run dev) and its database.
e2e_stop_own_server
e2e_refuse_if_busy || exit 1
cd "$E2E_APP_ROOT" || exit 1
PORT="$E2E_PORT" nohup node "$E2E_APP_ROOT/node_modules/tsx/dist/cli.mjs" server.ts > "$LOG" 2>&1 &
e2e_record_pid $!
e2e_wait_started "$LOG" || exit 1
