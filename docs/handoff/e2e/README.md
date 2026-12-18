# End-to-end button harness (copied from the build machine, was outside git)
- Drives the real built UI in jsdom against a running server, every role, through real buttons.
- `cleanInstall.sh`: fresh DB from the zip tree, migrate, seed, seed role accounts and containers, start the dist server.
- `server.sh`: starts `tsx server.ts` on port 3847. `node build.mjs` builds the client bundle the harness loads.
- `E2E_SKIP_BUILD=1 bash fresh.sh`: run all steps in `steps/`. Last result on 77504ee: 245/245.
- Paths are hard-coded to /home/user/...; change them for your machine.
- Needs env: DATABASE_URL (+ _UNPOOLED) from an env file you create, TEST_ACCOUNTS_PASSWORD. Never commit these.
