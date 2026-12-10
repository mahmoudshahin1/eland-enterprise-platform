#!/bin/sh
# Restore a pg_dump (custom format, -Fc) taken from the 3855 database (PostgreSQL 18) into the rc4 standalone database.
# Usage (from the project root, stack running):
#   sh docker/restore-3855-data.sh docker/backups/eland-3855.dump
# The current standalone database is backed up to docker/backups/ before it is replaced.
set -e
sed -i 's/\r$//' "$0" 2>/dev/null || true
DUMP="$1"
COMPOSE="docker compose -f docker-compose.standalone.yml"
if [ -z "$DUMP" ] || [ ! -f "$DUMP" ]; then
  echo "Usage: sh docker/restore-3855-data.sh docker/backups/<file>.dump  (the file must be inside docker/backups/)"; exit 1
fi
case "$DUMP" in docker/backups/*) ;; *) echo "Copy the dump into docker/backups/ first."; exit 1;; esac
NAME="$(basename "$DUMP")"
. ./.env
DB="${POSTGRES_DB:-energya_quotation}"; USER="${POSTGRES_USER:-energya}"
printf "This replaces ALL data in the standalone database '%s' with %s. Type YES to continue: " "$DB" "$NAME"
read ANSWER
[ "$ANSWER" = "YES" ] || { echo "Cancelled."; exit 1; }
STAMP="$(date +%Y%m%d-%H%M%S)"
echo "Backing up the current standalone database to docker/backups/standalone-before-restore-$STAMP.dump"
$COMPOSE exec -T db pg_dump -U "$USER" -d "$DB" -Fc -f "/backups/standalone-before-restore-$STAMP.dump"
$COMPOSE stop app
$COMPOSE exec -T db psql -U "$USER" -d postgres -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE);"
$COMPOSE exec -T db psql -U "$USER" -d postgres -c "CREATE DATABASE \"$DB\" OWNER \"$USER\";"
$COMPOSE exec -T db pg_restore -U "$USER" -d "$DB" --no-owner --no-privileges "/backups/$NAME" || echo "pg_restore reported warnings (usually ownership/extension notices); check the output above."
echo "Starting the app: it applies the rc4 migrations (CRM tables) on top of the 3855 data."
$COMPOSE start app
echo "Done. Follow the start-up with: $COMPOSE logs -f app"
