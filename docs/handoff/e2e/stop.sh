#!/bin/bash
# Stops the e2e server that server.sh or cleanInstall.sh started (the pid in $E2E_WORK/server.pid) and removes its pid
# and address files (server.pid, server.winpid, server.base). Stops nothing else. Paths: env.sh.
source "$(dirname "${BASH_SOURCE[0]}")/env.sh" || exit 1
e2e_stop_own_server
echo "[e2e] stopped the e2e server this harness started (if one was running)."
