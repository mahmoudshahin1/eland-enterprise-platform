#!/bin/bash
# Sourced by the e2e shell scripts: where the app, these scripts and the work folder are, from environment variables
# with defaults relative to this repository. Bash only (on Windows run the scripts in Git Bash or WSL).
#   E2E_APP_ROOT  the app checkout                  default: the repository these scripts are in
#   E2E_SCRIPTS   these scripts                     default: the folder of this file (docs/handoff/e2e)
#   E2E_WORK      bundle, logs, state, server pid    default: $E2E_APP_ROOT/.e2e-work (git-ignored)
#   E2E_ENV_FILE  optional file with `export DATABASE_URL=...` lines, kept OUTSIDE the repository or under $E2E_WORK
#   E2E_PW_FILE   optional file with `export TEST_ACCOUNTS_PASSWORD=...`, kept OUTSIDE the repository or under $E2E_WORK
#                 (a file anywhere else in the repository is refused)
#   E2E_PORT      the server's port                 default: 3847 (E2E_BASE defaults to http://127.0.0.1:$E2E_PORT);
#                 export it (export E2E_PORT=3850) so server.sh, fresh.sh and run.mjs in that shell use the same port
# Never commit DATABASE_URL or TEST_ACCOUNTS_PASSWORD; never point DATABASE_URL at a production or demo database.

# An absolute path Node understands: Git Bash's `pwd -W` gives C:/..., elsewhere plain `pwd`.
e2e_abs() { (cd "$1" 2>/dev/null && { pwd -W 2>/dev/null || pwd; }); }

_e2e_here="$(e2e_abs "$(dirname "${BASH_SOURCE[0]}")")"
export E2E_SCRIPTS="${E2E_SCRIPTS:-$_e2e_here}"
export E2E_APP_ROOT="${E2E_APP_ROOT:-$(e2e_abs "$_e2e_here/../../..")}"
export E2E_WORK="${E2E_WORK:-$E2E_APP_ROOT/.e2e-work}"
export E2E_PORT="${E2E_PORT:-3847}"
export E2E_BASE="${E2E_BASE:-http://127.0.0.1:$E2E_PORT}"
mkdir -p "$E2E_WORK/logs" || return 1

# The env files hold DATABASE_URL and TEST_ACCOUNTS_PASSWORD, so they must never be where git can pick them up:
# outside the repository (the app checkout and the one these scripts are in), or under $E2E_WORK (git-ignored).
_e2e_repo="$(e2e_abs "$_e2e_here/../../..")"
_e2e_work_abs="$(e2e_abs "$E2E_WORK")"
for _e2e_file in "$E2E_ENV_FILE" "$E2E_PW_FILE"; do
  [ -n "$_e2e_file" ] || continue
  if [ ! -f "$_e2e_file" ]; then echo "[e2e] $_e2e_file does not exist." >&2; return 1; fi
  _e2e_dir="$(e2e_abs "$(dirname "$_e2e_file")")/"
  case "$_e2e_dir" in
    "$_e2e_work_abs"/*) ;;
    "$E2E_APP_ROOT"/*|"$_e2e_repo"/*)
      echo "[e2e] Refusing: $_e2e_file is inside the repository, where it could be committed. Move it outside the repository, or under $_e2e_work_abs (git-ignored)." >&2
      return 1 ;;
  esac
  # shellcheck disable=SC1090
  source "$_e2e_file"
done

# prisma migrate deploy connects through DATABASE_URL_UNPOOLED and the Prisma CLI fills unset variables from .env:
# set it here so no step reaches another database than DATABASE_URL (the same rule as npm run test:full).
if [ -n "$DATABASE_URL" ]; then export DATABASE_URL_UNPOOLED="${DATABASE_URL_UNPOOLED:-$DATABASE_URL}"; fi
export DATABASE_URL

# Refuses (non-zero) unless DATABASE_URL is a test database ending in _e2e (checkDb.mjs, scripts/lib/testDatabaseGuard.mjs).
e2e_check_db() { node "$E2E_SCRIPTS/checkDb.mjs"; }

# The e2e server: only the one server.sh or cleanInstall.sh started (its pid in $E2E_WORK/server.pid, the address it
# was started on in $E2E_WORK/server.base) is used.
E2E_PIDFILE="$E2E_WORK/server.pid"
E2E_BASEFILE="$E2E_WORK/server.base"
# Whether anything answers on $E2E_BASE/api/health (any HTTP answer counts).
e2e_answers() { curl -s -o /dev/null --max-time 5 "$E2E_BASE/api/health"; }
# Refuses when another server (for example `npm run dev`) already holds the port: the new server could not start and
# the steps would run against that server and its database.
e2e_refuse_if_busy() {
  if e2e_answers; then
    echo "[e2e] Something already answers on $E2E_BASE; stop it (e.g. npm run dev) or export another E2E_PORT (export E2E_PORT=3850), so every e2e script in this shell uses that port." >&2
    return 1
  fi
}
# Stops the server this harness started before (its pid file), and nothing else.
e2e_stop_own_server() {
  if [ -f "$E2E_PIDFILE" ]; then kill "$(cat "$E2E_PIDFILE")" 2>/dev/null || true; sleep 2; fi
  rm -f "$E2E_PIDFILE" "$E2E_WORK/server.winpid" "$E2E_BASEFILE"
  return 0
}
# Records the pid of the server just started and the address it was started on (and, in Git Bash, its Windows pid for
# Node's checks in run.mjs).
e2e_record_pid() {
  echo "$1" > "$E2E_PIDFILE"
  echo "$E2E_BASE" > "$E2E_BASEFILE"
  if [ -r "/proc/$1/winpid" ]; then cat "/proc/$1/winpid" > "$E2E_WORK/server.winpid"; else rm -f "$E2E_WORK/server.winpid"; fi
}
# Whether the server in the pid file is still running.
e2e_server_running() { [ -f "$E2E_PIDFILE" ] && kill -0 "$(cat "$E2E_PIDFILE")" 2>/dev/null; }
# Waits up to 60 s for the started server; succeeds only when its process is alive and health answers.
e2e_wait_started() {
  local log="$1" i
  for i in $(seq 1 60); do
    e2e_server_running || break
    e2e_answers && break
    sleep 1
  done
  if e2e_server_running && e2e_answers; then
    echo "server pid $(cat "$E2E_PIDFILE") on $E2E_BASE (log: $log)"; tail -3 "$log"
    return 0
  fi
  echo "[e2e] The server did not start on $E2E_BASE (its process ended or health never answered). Last lines of $log:" >&2
  tail -20 "$log" >&2
  e2e_stop_own_server
  return 1
}
# The steps run only against the server this harness started.
# A recorded pid only proves that some server.sh server is alive, so the address it was started on must be this
# shell's E2E_BASE too (otherwise the steps would reach whatever answers on this shell's port, e.g. npm run dev).
# Residual risk: if the server stopped without server.sh, a reused pid can look alive; restart with server.sh first.
e2e_require_server() {
  if ! e2e_server_running; then
    echo "[e2e] start the e2e server with server.sh first (no running server in $E2E_PIDFILE)." >&2
    return 1
  fi
  local recorded
  # Trimmed like Node (e2eEnv.mjs); stderr first, so a missing file prints no shell error.
  recorded="$(tr -d '[:space:]' 2>/dev/null < "$E2E_BASEFILE")"
  if [ -z "$recorded" ]; then
    echo "[e2e] no $E2E_BASEFILE: restart the e2e server with server.sh, so it records the address it runs on." >&2
    return 1
  fi
  if [ "$recorded" != "$E2E_BASE" ]; then
    echo "[e2e] the e2e server runs on $recorded, but E2E_BASE is $E2E_BASE; export the same E2E_PORT (export E2E_PORT=...) in this shell, so every e2e script uses that port." >&2
    return 1
  fi
}
