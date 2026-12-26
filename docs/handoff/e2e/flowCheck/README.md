# Flow check: every scenario, with pictures

One command builds a throwaway database, enters a small invented data set through the app's own screens,
walks the ordinary quotation flow from Sales back to Sales in eight scenarios, compares the cost, drum and
container figures with an independent hand calculation, and writes a picture report.

```
docs/handoff/e2e/flowCheck/run.sh                # everything
docs/handoff/e2e/flowCheck/run.sh db             # step by step: db, then up, then masters, then scenarios
docs/handoff/e2e/flowCheck/run.sh scenarios s4   # one scenario on a database that is already filled
docs/handoff/e2e/flowCheck/run.sh report         # the page again, from the last results
```

Run it after each cleanup step. It passes when no line reads `FAIL`; `KNOWN` lines are the findings listed in
`findings.mjs`. When a finding is fixed in the app, delete it there: the same check must then read `PASS`.

- Needs: a local PostgreSQL, `npm ci`, `npx playwright install chromium` (or `PW_CHROMIUM`), and `DATABASE_URL` and
  `TEST_ACCOUNTS_PASSWORD`, exported or in a file outside the repository: `E2E_ENV_FILE=~/flow-check.env`.
- Works only on a local database whose name ends in `_e2e`; `db` drops and rebuilds that one.
- E-mails stop at a local catcher. Nothing leaves the machine.
- `s2`, `s5` and `s6` add prices and cables, so each runs once on a built database; `s6` needs the price `s2` entered.
- Do not edit files of the repository during a run: the open pages reload.
- The drum choice and the container packing in `expected.mjs` follow the application's own rules, written again by hand: a
  match proves that nothing changed, not that the rules are right.

| File | What it holds |
| --- | --- |
| `data.mjs` | the invented cables, BOMs, drums, prices per kg, rates and rules |
| `masters.mjs` | entering that data through the screens |
| `scenarios.mjs`, `scenarioSteps.mjs`, `flow.mjs` | the scenarios and the actions they share |
| `expected.mjs`, `figures.mjs` | the hand calculation (imports nothing from the app) and the comparison |
| `findings.mjs` | known differences, and what the run does not cover |
| `report.mjs` | the page |
