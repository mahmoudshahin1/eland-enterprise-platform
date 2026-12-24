#!/bin/sh
# usage: q.sh <container> ; SQL on stdin. Read-only psql.
docker exec -i -e PGOPTIONS='-c default_transaction_read_only=on' "$1" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At'
