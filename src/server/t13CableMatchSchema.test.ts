import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { Prisma } from '@prisma/client';

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('T13 — InquiryLineCableMatch and DesignBom.sourceInquiryLineId additive schema', () => {
  it('migration is strictly additive and never drops/truncates/alters existing columns', () => {
    const sql = read('prisma/migrations/20261214110000_inquiry_line_cable_match/migration.sql')
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');
    assert.doesNotMatch(sql, /\b(DROP\s+(TABLE|TYPE|COLUMN|INDEX|CONSTRAINT)|TRUNCATE|DELETE\s+FROM|RENAME)\b/i);
    assert.doesNotMatch(sql, /ALTER COLUMN/i);
    assert.match(sql, /CREATE TYPE "InquiryLineCableMatchSource" AS ENUM \('DESIGN_BOM_IMPORT', 'CABLE_MASTER', 'MANUAL_BUILD'\)/);
    assert.match(sql, /CREATE TYPE "InquiryLineCableMatchStatus" AS ENUM \('SUGGESTED', 'LINKED', 'REJECTED'\)/);
    assert.match(sql, /ALTER TABLE "DesignBom" ADD COLUMN "sourceInquiryLineId" TEXT/);
    assert.match(sql, /CREATE TABLE "InquiryLineCableMatch"/);
    assert.match(sql, /CREATE INDEX "InquiryLineCableMatch_inquiryLineId_idx"/);
    assert.match(sql, /CREATE INDEX "InquiryLineCableMatch_designBomId_idx"/);
  });

  it('Prisma generated types expose InquiryLineCableMatch and DesignBom.sourceInquiryLineId', () => {
    const designBomFields = Object.values(Prisma.DesignBomScalarFieldEnum);
    assert.ok(designBomFields.includes('sourceInquiryLineId'));
    const matchFields = Object.values(Prisma.InquiryLineCableMatchScalarFieldEnum);
    for (const expected of [
      'id',
      'inquiryLineId',
      'source',
      'designBomId',
      'cableMasterMaterialNumber',
      'matchScore',
      'matchedFields',
      'status',
      'linkedByUserId',
      'linkedAt',
      'createdAt',
      'updatedAt',
    ] as const) {
      assert.ok(matchFields.includes(expected), `missing field ${expected}`);
    }
  });
});
