# Pinned to the project Node version (see docs/handoff/ENV_SETUP.md).
# Alpine base avoids apt-get (Debian repos may be unreachable in restricted networks).
FROM node:20.20.2-alpine AS build

RUN --mount=type=secret,id=corp_ca,required=false \
  if [ -s /run/secrets/corp_ca ]; then cat /etc/ssl/certs/ca-certificates.crt /run/secrets/corp_ca > /tmp/ca.pem; export SSL_CERT_FILE=/tmp/ca.pem; fi; \
  apk add --no-cache openssl ca-certificates python3 make g++

WORKDIR /app
ENV NODE_OPTIONS=--max-old-space-size=4096
# Optional npm registry/mirror (build configuration only). Unset => npm default registry.
# With a mirror, npm's default replace-registry-host=npmjs rewrites registry.npmjs.org `resolved`
# URLs in the lockfile to the mirror; integrity hashes are still verified. TLS stays on.
ARG NPM_CONFIG_REGISTRY
# Do not set NODE_ENV here — vite.config.ts rejects a non-production NODE_ENV from .env;
# .env is dockerignored, so the build stays clean.

COPY package.json package-lock.json ./
COPY prisma ./prisma
# Optional corporate TLS-inspection root CA (never committed, never baked into the image):
#   docker build --secret id=corp_ca,src=<path-to-root-ca.pem> ...
# Absent => behaviour is unchanged. TLS verification is never disabled.
RUN --mount=type=secret,id=corp_ca,required=false \
  if [ -s /run/secrets/corp_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/corp_ca; fi; \
  npm ci --maxsockets=3 --fetch-retries=5 --fetch-retry-mintimeout=20000 --fetch-retry-maxtimeout=120000 --fetch-timeout=600000

COPY . .
RUN --mount=type=secret,id=corp_ca,required=false \
  if [ -s /run/secrets/corp_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/corp_ca; fi; \
  npx prisma generate && npm run build

FROM node:20.20.2-alpine AS runtime

ARG NPM_CONFIG_REGISTRY

RUN --mount=type=secret,id=corp_ca,required=false \
  if [ -s /run/secrets/corp_ca ]; then cat /etc/ssl/certs/ca-certificates.crt /run/secrets/corp_ca > /tmp/ca.pem; export SSL_CERT_FILE=/tmp/ca.pem; fi; \
  apk add --no-cache openssl ca-certificates \
  && rm -f /tmp/ca.pem \
  && addgroup -g 1001 -S eland \
  && adduser -D -u 1001 -G eland -h /app -s /sbin/nologin eland

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3847
ENV HOST=0.0.0.0

COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN --mount=type=secret,id=corp_ca,required=false \
  if [ -s /run/secrets/corp_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/corp_ca; fi; \
  npm ci --omit=dev --maxsockets=3 --fetch-retries=5 --fetch-retry-mintimeout=20000 --fetch-retry-maxtimeout=120000 --fetch-timeout=600000 \
  && npx prisma generate \
  && chown -R eland:eland /app

COPY --from=build --chown=eland:eland /app/dist ./dist
COPY --chown=eland:eland scripts ./scripts
COPY --chown=eland:eland data ./data
COPY --chown=eland:eland public ./public
COPY --chown=eland:eland src ./src
COPY --chown=eland:eland database ./database
COPY --chown=eland:eland docker/entrypoint.sh docker/loadTrial.sh docker/dbcheck.cjs docker/applyCostingSeed.cjs ./docker/
# Strip Windows line endings in case the package was unzipped or edited on Windows.
RUN sed -i 's/\r$//' docker/entrypoint.sh docker/loadTrial.sh && chmod +x docker/entrypoint.sh
# Uploaded files (.storage). Made here, owned by the app user, so a named volume mounted on it (deploy/onprem: shared
# by the app and the worker) starts writable. dist/ holds both dist/server.cjs and dist/worker.cjs (npm run build).
RUN mkdir -p /app/.storage && chown eland:eland /app/.storage

USER eland
EXPOSE 3847

# docker-compose.yml (3855 demo stack) keeps using scripts/deployStartup.mjs;
# docker-compose.standalone.yml overrides the command with docker/entrypoint.sh.
CMD ["node", "scripts/deployStartup.mjs"]
