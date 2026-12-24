import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { attachSalesOrderTraceRefs } from './commercialCommitmentRepository';
import { projectSalesOrderForActor } from './commercialProjection';
import type { RequestActor } from './auth';

function fakePrisma() {
  return {
    commercialInquiry: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === 'cminq2'
          ? { id: 'cminq2', inquiryNumber: 'INQ26-00010-R2', versionNo: 2, commercialMetadata: { displayInquiryNumber: 'INQ26-00010' } }
          : null,
    },
    costingRun: { findMany: async () => [{ id: 'cmrun', costingRunNumber: 'CR-00012' }] },
    costingCalculation: { findMany: async () => [{ id: 'cmcalc', calculationNumber: 'CC-00034' }] },
  };
}

describe('sales order traceability read model', () => {
  it('resolves the inquiry display number and version, and the costing numbers', async () => {
    const so = await attachSalesOrderTraceRefs(fakePrisma(), {
      inquiryId: null,
      quotation: { inquiryId: 'cminq2' },
      lines: [{ costingRunId: 'cmrun', costingCalculationId: 'cmcalc' }],
    });
    assert.deepEqual(so.inquiry, { id: 'cminq2', inquiryNumber: 'INQ26-00010', versionNo: 2 });
    assert.equal(so.lines[0].costingRunNumber, 'CR-00012');
    assert.equal(so.lines[0].costingCalculationNumber, 'CC-00034');
  });

  it('keeps the order readable when a reference cannot be loaded', async () => {
    const prisma = {
      commercialInquiry: { findUnique: async () => Promise.reject(new Error('down')) },
      costingRun: { findMany: async () => [] },
      costingCalculation: { findMany: async () => [] },
    };
    const so = await attachSalesOrderTraceRefs(prisma, { inquiryId: 'x', lines: [{ costingRunId: 'cmrun' }] });
    assert.equal(so.inquiry, null);
    assert.equal(so.lines[0].costingRunNumber, null);
  });

  it('hides the costing numbers from the customer but keeps the inquiry number', async () => {
    const so = await attachSalesOrderTraceRefs(fakePrisma(), {
      inquiryId: 'cminq2',
      lines: [{ costingRunId: 'cmrun', costingCalculationId: 'cmcalc' }],
    });
    const projected = projectSalesOrderForActor(so, { userType: 'customer' } as RequestActor);
    assert.equal(projected.inquiry?.inquiryNumber, 'INQ26-00010');
    const line = projected.lines[0] as Record<string, unknown>;
    assert.equal(line.costingRunNumber, undefined);
    assert.equal(line.costingCalculationNumber, undefined);
  });
});
