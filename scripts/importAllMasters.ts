/**
 * Import all official master workbooks into PostgreSQL.
 * Order: Raw Materials → Cables → BOMs → Drums (see src/server/masterImportSequence.ts).
 * Does not modify source xlsx files. Does not invent prices.
 */
import dotenv from 'dotenv';
import { runMasterImportSequence } from '../src/server/masterImportSequence';
import { disconnectPrisma } from '../src/server/db';

dotenv.config();

runMasterImportSequence()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await disconnectPrisma();
  });
