// Exits non-zero, with the reason, unless DATABASE_URL may be used by the e2e scripts (see assertE2eDatabase).
import { assertE2eDatabase } from './e2eEnv.mjs';

try {
  const { dbName } = await assertE2eDatabase();
  console.log(`[e2e] database ${dbName}`);
} catch (e) {
  console.error(`[e2e] ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
