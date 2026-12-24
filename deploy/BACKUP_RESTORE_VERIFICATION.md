# Backup and restore verification

The standalone stack stores PostgreSQL custom-format dumps in `docker/backups` and uploaded files in `docker/storage`.
Back up both locations together for a complete application backup.

## Backup

```bash
docker compose -f docker-compose.standalone.yml exec db \
  sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f "/backups/backup-$(date +%Y%m%d-%H%M%S).dump"'
```

## Safe restore verification

Restore into a temporary database first. This does not stop the application or modify the live database:

```bash
docker compose -f docker-compose.standalone.yml exec db createdb -U "$POSTGRES_USER" energya_restore_verify
docker compose -f docker-compose.standalone.yml exec db \
  pg_restore -U "$POSTGRES_USER" -d energya_restore_verify --no-owner --no-acl /backups/backup.dump
docker compose -f docker-compose.standalone.yml exec db \
  psql -U "$POSTGRES_USER" -d energya_restore_verify -c \
  'SELECT count(*) AS tables FROM information_schema.tables WHERE table_schema = ''public'';'
docker compose -f docker-compose.standalone.yml exec db dropdb -U "$POSTGRES_USER" energya_restore_verify
```

The verification must confirm the expected migration and platform tables, including `BackgroundJob`, `ImportBatch`,
`ImportRecordLink`, and `AdminSetting`. Never run `dropdb` against the live database.

## Verified on the development stack

On 2026-12-11, a custom-format dump was created from `energya_quotation`, restored into a temporary database, and
validated with these results:

- dump size: 1,079,407 bytes
- public tables: 177
- completed Prisma migrations: 97
- required platform tables present: 4/4

The temporary database was removed after verification; the live database and running app were not stopped.
