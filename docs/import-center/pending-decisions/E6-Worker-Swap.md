# E6 Worker Swap: rc8 worker replaced by the branch worker

Date: 2026-12-14. Branch `feat/enterprise-admin`. Scope approved in chat: build the image with the npmmirror mirror, and replace only the live worker container. The live app container `energya-quotation-app` (port 3860) was not touched.

## 1. Build

- Source: clean `git archive` of HEAD (commit `cffcc89`, which adds an optional `NPM_CONFIG_REGISTRY` build arg to the Dockerfile; default behaviour unchanged when the arg is absent).
- Command shape: `docker build --build-arg NPM_CONFIG_REGISTRY=https://registry.npmmirror.com --secret id=corp_ca,src=<root-ca.pem> -t energya-quotation:import-center-rc1 .`
- TLS verification stayed on. The FortiGate root CA (CN=FG201FT922900226, from the Windows CurrentUser root store) was supplied only through the existing optional `corp_ca` build secret (`NODE_EXTRA_CA_CERTS` during the npm steps). No `strict-ssl=false`, no `NODE_TLS_REJECT_UNAUTHORIZED`, no integrity-check flags. The lockfile has 493 `registry.npmjs.org` and 198 `registry.npmmirror.com` `resolved` URLs; npm's default `replace-registry-host=npmjs` rewrites the former to the configured mirror, and `npm ci` still verifies each package's `integrity` hash. The PEM was deleted after the build and is not committed.
- Result: success. Image `energya-quotation:import-center-rc1`, id `sha256:35690fdcb47aa6592ffaf1f7cc23ea226cecf4777ec5e47e9ad7690f5f9aea8b`.

## 2. Handler superset check (blocking): PASS

| Job type | rc8 worker (read from `/app/dist/worker.cjs` in the rc8 image) | Branch worker (`registeredJobTypes()`, also read from the new image bundle) |
|---|---|---|
| HEALTHCHECK | yes | yes |
| C2_IMPORT_EXECUTE | yes | yes |
| EMAIL_OUTBOX_DRAIN | yes | yes |
| IMPORT_STAGE_SHEETS | no | yes |
| IMPORT_DRY_RUN | no | yes |
| IMPORT_EXECUTE_BATCH | no | yes |
| IMPORT_ROLLBACK_BATCH | no | yes |

The branch worker handles every rc8 type. The live `BackgroundJob` table (read-only query) was empty: no types, no statuses.

## 3. Scratch smoke test: PASS

- Backup (fresh read-only `pg_dump -Fc` of the live DB): `C:\Users\mahmoud.mohamed\Downloads\eland-rc8-portable\docker\backups\energya_quotation-pre-worker-swap-20261213-235756.dump`, 1,242,173 bytes, sha256 `837e007c6eae42c76a83fc6f73854e9f3a0431597d75f653f54c9325a8fd2814` (the same value inside the container and on the host). `pg_restore --list` succeeded (195 TABLE DATA entries).
- Restored into scratch `postgres:18-alpine` with no errors: 108 migrations finished.
- `prisma migrate deploy` (new image) applied `20261214100000_import_center_batch_keyset_indexes`: 109 finished; indexes `ImportSourceRow_batchId_id_idx` and `ValidationIssue_batchId_id_idx` present.
- New image as app (port 3871) plus worker against scratch, env copied from the live containers except `DATABASE_URL`/`DATABASE_URL_UNPOOLED`, fresh temp storage mounted at `/app/.storage` in both. `/api/health` 200. Worker log: `[worker] started: energya-quotation-worker` (the worker does not print its type list; the list in section 2 comes from the bundle).
- Legacy type `HEALTHCHECK` (no side effects, handler returns `{ok:true}`) enqueued directly in scratch: claimed and `SUCCEEDED`, attempts 1.
- `SMOKE_UNKNOWN` enqueued: stayed `QUEUED`, attempts 0, no lease (the claim filter works).
- A first attempt without `sslmode=disable` in the URL failed with a TLS handshake error; the live URL carries `sslmode=disable`, so the scratch URL was corrected to match. Not an image problem.
- Teardown: scratch app, worker and DB containers, the network, the anonymous DB volume and the temp storage were removed.

## 4. Live index migration: PASS

- Before: `current_database()` = `energya_quotation`; CableMaster 432, DrumMaster 103, RawMaterial 80; `_prisma_migrations` 108 finished, 0 rolled back; 195 public tables; ImportSourceRow 0 and ValidationIssue 0 rows; no open transactions in `pg_stat_activity`; master content hash (SHA-256 over the full-row JSON of the three master tables, ordered by row text) `b65675e7d7ee706be1fe66958e5af08d61b1ccb5ed5ab971cf91aaea1351f4b0`.
- `prisma migrate deploy` (new image, run once on the compose network with the live URL passed through the container environment only) applied exactly one migration, the keyset indexes.
- After: 109 finished, 0 rolled back; 195 tables; masters 432/103/80; master hash identical; both indexes present; `/api/health` on 3860 returned 200.

## 5. Worker swap: PASS

Captured config of the old worker (secrets not recorded here): image `energya-quotation:1.0.0-rc8` (`sha256:1d255c77...78a333c`), command `node dist/worker.cjs` with entrypoint `docker-entrypoint.sh`, user `eland`, workdir `/app`, restart `unless-stopped`, network `energya-quotation_default` with aliases `energya-quotation-worker` and `worker`, no volumes, no health check, 21 environment variables from the compose `.env` (including `WORKER_ID=energya-quotation-worker`), compose labels (project `energya-quotation`, service `worker`, config file `...\eland-rc8-portable\docker-compose.standalone.yml`). It was started by compose.

Pre-swap: BackgroundJob empty (no RUNNING jobs), so no waiting was needed.

Steps run:

1. `docker stop energya-quotation-worker` (log: SIGTERM received, stopped cleanly).
2. `docker rename energya-quotation-worker energya-quotation-worker-rc8-old` (kept, stopped, not removed).
3. Started the new worker with `docker run -d --name energya-quotation-worker --network energya-quotation_default --network-alias worker --restart unless-stopped --env-file <captured env> -v "C:\Users\mahmoud.mohamed\Downloads\eland-rc8-portable\docker\storage:/app/.storage" energya-quotation:import-center-rc1 node dist/worker.cjs`. The captured env file lived only in the scratchpad and was deleted afterwards. The container is deliberately started without the compose labels (see section 7).

Verification: container running, 0 restarts, user `eland`, `/app/.storage` writable and bound to the same host folder as the app. Log after 2 minutes: only `[worker] started: energya-quotation-worker`, no errors. BackgroundJob still empty (nothing to process, so legacy-job processing on the live queue was not observed; it was observed in scratch, section 3). `/api/health` on 3860 returned 200. Worker downtime was about 1 minute.

## 6. Rollback recipe (not run)

```
docker stop energya-quotation-worker
docker rm energya-quotation-worker
docker rename energya-quotation-worker-rc8-old energya-quotation-worker
docker start energya-quotation-worker
```

The keyset indexes are additive and can stay when rolling back. Note that the rc8 worker claims every job type, so it would fail any `IMPORT_*` job; roll back only while no import jobs are queued.

## 7. Compose note (not applied)

`C:\Users\mahmoud.mohamed\Downloads\eland-rc8-portable\docker-compose.standalone.yml` still references `image: energya-quotation:1.0.0-rc8` for the `worker` service (and has no `.storage` volume on the worker in that copy). Change needed so the next `docker compose up` does not undo the swap: in the `worker` service set `image: energya-quotation:import-center-rc1` and add
```
    volumes:
      - ./docker/storage:/app/.storage
```
(the branch's own `docker-compose.standalone.yml` already mounts `.storage` into the worker, commit 519f226). Until then, do not run `docker compose up` for that project: it would see the old renamed container (it still has the compose labels) and the name `energya-quotation-worker` is taken by the new unlabelled container. The app container is still rc8 and is unchanged.
