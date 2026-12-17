/**
 * Where the record of derived Cable Master values is kept: one MasterSourceAttribute row per cable
 * (entityType CableMasterDerivedFields), so no schema change is needed. See rederiveCableConstruction.
 */
import type { Prisma } from '@prisma/client';
import { readCableDerivedRecord as parseCableDerivedRecord, sameCableDerivedRecord, type CableDerivedRecord } from '../domain/cableConstructionFill';

export const CABLE_DERIVED_ENTITY_TYPE = 'CableMasterDerivedFields';
/** Not an import batch: a fixed key so each cable has exactly one record (rollback of a batch never removes it). */
export const CABLE_DERIVED_BATCH_KEY = 'DESCRIPTION_FILL';

type Db = Prisma.TransactionClient;

export async function readCableDerivedRecords(db: Db, materialNumbers?: string[]): Promise<Map<string, CableDerivedRecord>> {
  const rows = await db.masterSourceAttribute.findMany({
    where: { entityType: CABLE_DERIVED_ENTITY_TYPE, importBatchId: CABLE_DERIVED_BATCH_KEY, ...(materialNumbers ? { entityKey: { in: materialNumbers } } : {}) },
    select: { entityKey: true, attributesJson: true },
  });
  const out = new Map<string, CableDerivedRecord>();
  for (const row of rows) {
    const record = parseCableDerivedRecord(row.attributesJson);
    if (record) out.set(row.entityKey, record);
  }
  return out;
}

export async function readCableDerivedRecord(db: Db, materialNumber: string): Promise<CableDerivedRecord | null> {
  return (await readCableDerivedRecords(db, [materialNumber])).get(materialNumber) ?? null;
}

/** The write that saves the record, or null when nothing changed (a cable with nothing derived and no earlier record gets no row). */
export function cableDerivedRecordWrite(db: Db, materialNumber: string, record: CableDerivedRecord, previous: CableDerivedRecord | null) {
  if (sameCableDerivedRecord(record, previous)) return null;
  if (!previous && Object.keys(record.fields).length === 0) return null;
  const attributesJson = { description: record.description, fields: record.fields } as Prisma.InputJsonValue;
  return db.masterSourceAttribute.upsert({
    where: { entityType_entityKey_importBatchId: { entityType: CABLE_DERIVED_ENTITY_TYPE, entityKey: materialNumber, importBatchId: CABLE_DERIVED_BATCH_KEY } },
    create: { entityType: CABLE_DERIVED_ENTITY_TYPE, entityKey: materialNumber, importBatchId: CABLE_DERIVED_BATCH_KEY, sourceSystem: 'DESCRIPTION', attributesJson },
    update: { attributesJson },
  });
}

export async function writeCableDerivedRecord(db: Db, materialNumber: string, record: CableDerivedRecord, previous: CableDerivedRecord | null): Promise<void> {
  await cableDerivedRecordWrite(db, materialNumber, record, previous);
}
