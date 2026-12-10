#!/usr/bin/env bash
# Restore a pg_dump custom-format file into the empty Docker Postgres volume.
# Usage: ./scripts/deploy/restore-db.sh [path/to/eland-demo-db-*.dump] [--force]
set -euo pipefail

FORCE=0
DUMP_PATH=""
for arg in "$@"; do
  case "$arg" in
    --force) FORCE=1 ;;
    *) DUMP_PATH="$arg" ;;
  esac
done

find_dump() {
  if [[ -n "${DUMP_PATH}" && -f "${DUMP_PATH}" ]]; then
    printf '%s\n' "$(cd "$(dirname "$DUMP_PATH")" && pwd)/$(basename "$DUMP_PATH")"
    return
  fi
  if [[ -n "${ELAND_DB_DUMP:-}" && -f "${ELAND_DB_DUMP}" ]]; then
    printf '%s\n' "$(cd "$(dirname "$ELAND_DB_DUMP")" && pwd)/$(basename "$ELAND_DB_DUMP")"
    return
  fi
  local candidate
  candidate="$(ls -1t ./eland-demo-db-*.dump ../eland-demo-db-*.dump 2>/dev/null | head -n1 || true)"
  if [[ -z "${candidate}" ]]; then
    echo "No dump file found. Place eland-demo-db-<date>.dump next to this project or set ELAND_DB_DUMP." >&2
    exit 1
  fi
  printf '%s\n' "$(cd "$(dirname "$candidate")" && pwd)/$(basename "$candidate")"
}

if [[ ! -f .env ]]; then
  echo ".env is missing. Run start-eland.sh first or copy .env.example." >&2
  exit 1
fi

# shellcheck disable=SC1091
set -a
# shellcheck disable=SC2046
source <(grep -E '^(POSTGRES_USER|POSTGRES_DB)=' .env | sed 's/\r$//')
set +a
POSTGRES_USER="${POSTGRES_USER:-eland}"
POSTGRES_DB="${POSTGRES_DB:-eland_demo}"

DUMP="$(find_dump)"
echo "Using dump: ${DUMP}"
echo "Target: ${POSTGRES_USER}@${POSTGRES_DB} via docker compose service 'db'"

if ! docker compose ps --status running --services 2>/dev/null | grep -qx db; then
  echo "Database container is not running. Start with: docker compose up -d db" >&2
  exit 1
fi

TABLE_COUNT="$(docker compose exec -T db psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -tAc "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';" | tr -d '[:space:]')"
ROW_HINT=0
if [[ "${TABLE_COUNT}" -gt 0 ]]; then
  ROW_HINT="$(docker compose exec -T db psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -tAc "SELECT COALESCE(SUM(n_live_tup),0) FROM pg_stat_user_tables;" | tr -d '[:space:]')"
fi

if [[ "${TABLE_COUNT}" -gt 0 && "${ROW_HINT}" -gt 0 && "${FORCE}" -eq 0 ]]; then
  echo "Database already has data (tables=${TABLE_COUNT} estimated_rows=${ROW_HINT}). Refusing restore without --force." >&2
  exit 1
fi

if [[ "${FORCE}" -eq 1 && "${TABLE_COUNT}" -gt 0 ]]; then
  echo "WARNING: --force set; dropping public schema before restore..."
  docker compose exec -T db psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO ${POSTGRES_USER}; GRANT ALL ON SCHEMA public TO public;"
fi

CONTAINER_DUMP=/tmp/eland-restore.dump
docker compose exec -T db sh -c "cat > ${CONTAINER_DUMP}" < "${DUMP}"
docker compose exec -T db pg_restore --clean --if-exists --no-owner --no-acl -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" "${CONTAINER_DUMP}"
docker compose exec -T db rm -f "${CONTAINER_DUMP}"
echo "Restore finished."
