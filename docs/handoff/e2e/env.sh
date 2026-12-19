#!/bin/bash
# Sourced by the e2e shell scripts: where the app, these scripts and the work folder are, from environment variables
# with defaults relative to this repository. Bash only (on Windows run the scripts in Git Bash or WSL).
#   E2E_APP_ROOT  the app checkout                  default: the repository these scripts are in
#   E2E_SCRIPTS   these scripts                     default: the folder of this file (docs/handoff/e2e)
#   E2E_WORK      bundle, logs, state, server pid    default: $E2E_APP_ROOT/.e2e-work (git-ignored)
#   E2E_ENV_FILE  optional file you create OUTSIDE the repository with `export DATABASE_URL=...` lines
#   E2E_PW_FILE   optional file you create OUTSIDE the repository with `export TEST_ACCOUNTS_PASSWORD=...`
#   E2E_PORT      the server's port                 default: 3847 (E2E_BASE defaults to http://127.0.0.1:$E2E_PORT)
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

for _e2e_file in "$E2E_ENV_FILE" "$E2E_PW_FILE"; do
  [ -n "$_e2e_file" ] || continue
  if [ ! -f "$_e2e_file" ]; then echo "[e2e] $_e2e_file does not exist." >&2; return 1; fi
  case "$(e2e_abs "$(dirname "$_e2e_file")")/" in
    "$E2E_APP_ROOT"/*) echo "[e2e] Warning: $_e2e_file is inside the repository; keep it outside so it is never committed." >&2 ;;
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
