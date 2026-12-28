/**
 * B3 (Ehab, 19 Dec: "All tenant and ownership checks must be enforced server-side and fail closed"): every entry
 * point that creates, prices, issues or revises a Sales offer, or makes a Sales Order of it, calls the Sales owner
 * guard before its first write. These tests read the server sources, so removing (or moving below a write) any guard
 * call fails a test here, with no database. The guard's own behaviour is tested in salesOfferOwnerGuard.test.ts and
 * salesOfferOwnerTx.test.ts; the DB cases (403, nothing written) in salesOfferOwnerRegion.db.test.ts.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { mapErrorToHttp } from './httpErrorMapper';
import { SalesOfferOwnerError } from './salesOfferOwnerGuard';

const serverDir = path.dirname(fileURLToPath(import.meta.url));
// Either line ending: a Windows checkout has CRLF.
const source = (file: string) => readFileSync(path.join(serverDir, file), 'utf8').replace(/\r\n/g, '\n');

/** The text of one top-level function (`export async function name(` up to the closing brace at column 0). */
function functionBody(file: string, name: string): string {
  const text = source(file);
  const start = text.search(new RegExp(`\\n(export )?(async )?function ${name}\\(`));
  assert.ok(start >= 0, `${file}: function ${name} not found`);
  const end = text.indexOf('\n}\n', start + 1);
  assert.ok(end > start, `${file}: end of ${name} not found`);
  return text.slice(start, end + 2);
}

/** The text of one property function of an object literal (`  async name(` up to its closing `  },`). */
function methodBody(file: string, name: string): string {
  const text = source(file);
  const start = text.indexOf(`\n  async ${name}(`);
  assert.ok(start >= 0, `${file}: method ${name} not found`);
  const end = text.indexOf('\n  },\n', start + 1);
  assert.ok(end > start, `${file}: end of ${name} not found`);
  return text.slice(start, end);
}

/** A database write, a transaction or a call that writes (the first of them is where the guard must already have run). */
const WRITE =
  /\$transaction\(|\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(|appendServerAudit|allocate\w*Number\(|lockSalesOfferNumberTx\(/;

function firstIndex(body: string, pattern: RegExp): number {
  const m = pattern.exec(body);
  return m ? m.index : -1;
}

/** Asserts `guard` appears in the function and before its first write (or before `writeMarker` when given). */
function assertGuardFirst(label: string, body: string, guard: RegExp, writeMarker: RegExp = WRITE) {
  const g = firstIndex(body, guard);
  assert.ok(g >= 0, `${label}: the Sales owner guard is missing (${guard})`);
  const w = firstIndex(body, writeMarker);
  assert.ok(w >= 0, `${label}: no write found (${writeMarker}); the test needs updating`);
  assert.ok(g < w, `${label}: the Sales owner guard must come before the first write`);
}

describe('B3: the Sales owner guard runs before any write (source order)', () => {
  it('Create draft: V2 createV2QuotationDraft (also the workbench Generate) and the legacy createQuotationFromInquiry', () => {
    const v2 = functionBody('v2QuotationRepository.ts', 'createV2QuotationDraft');
    assertGuardFirst('createV2QuotationDraft', v2, /if \(!options\?\.vipOrchestratorBypassRbac\) await assertSalesOfferOwner\(inquiry, actor, 'CREATE_DRAFT'\)/);
    const legacy = functionBody('commercialRepository.ts', 'createQuotationFromInquiry');
    assertGuardFirst('createQuotationFromInquiry', legacy, /await assertSalesOfferOwner\(inquiry, actor, 'CREATE_DRAFT'\)/);
  });

  it('Revise (a new offer draft): V2 reviseV2Quotation (also the custom-cable revise-quotation route) and the legacy createQuotationRevision', () => {
    const v2 = functionBody('v2QuotationRepository.ts', 'reviseV2Quotation');
    assertGuardFirst('reviseV2Quotation', v2, /await assertSalesOfferOwner\(quotation\.inquiry, actor, 'CREATE_DRAFT'\)/);
    // No bypass: Revise is never the automatic VIP flow's.
    assert.doesNotMatch(v2, /vipOrchestratorBypassRbac/);
    const legacy = functionBody('commercialRepository.ts', 'createQuotationRevision');
    assertGuardFirst('createQuotationRevision', legacy, /if \(current\.inquiry\) await assertSalesOfferOwner\(current\.inquiry, actor, 'CREATE_DRAFT'\)/);
    // The custom-cable route revises through reviseV2Quotation and writes nothing before it.
    const custom = functionBody('customCableRequestRepository.ts', 'reviseQuotationWithReadyCustomCables');
    assert.match(custom, /await reviseV2Quotation\(inquiry\.id, actor, \{ additionalInquiryLineIds: lineIds \}\)/);
    assert.doesNotMatch(custom, WRITE, 'reviseQuotationWithReadyCustomCables writes only through reviseV2Quotation');
  });

  it('Price: V2 persistV2QuotationPricing and the legacy priceQuotation', () => {
    const v2 = functionBody('v2QuotationRepository.ts', 'persistV2QuotationPricing');
    assertGuardFirst('persistV2QuotationPricing', v2, /if \(!options\?\.vipOrchestratorBypassRbac\) await assertSalesOfferOwner\(inquiry, actor, 'PRICE'\)/);
    const legacy = functionBody('commercialPricingRepository.ts', 'priceQuotation');
    assertGuardFirst('priceQuotation', legacy, /await assertSalesOfferOwner\(quotation\.inquiry, actor, 'PRICE'\)/);
  });

  it('Issue: issueV2Quotation (also the workbench Send)', () => {
    const body = functionBody('v2QuotationRepository.ts', 'issueV2Quotation');
    assertGuardFirst('issueV2Quotation', body, /await assertSalesOfferOwner\(inquiry, actor, 'ISSUE'\)/);
  });

  it('the workbench Generate and Send go through the guarded V2 functions, without the VIP bypass', () => {
    const body = functionBody('salesWorkbenchService.ts', 'runQuotationStep');
    assert.match(body, /if \(step === 'generate'\) await createV2QuotationDraft\(row\.id, actor\);/);
    assert.match(body, /else await issueV2Quotation\(row\.id, actor\);/);
    assert.doesNotMatch(body, /vipOrchestratorBypassRbac|ForVipCalculate/);
  });

  it('Create Sales Order: the service asks assertCanActOnQuotation before persist, and the deps wire the owner check', () => {
    const service = functionBody('salesOrderCreationService.ts', 'createSalesOrderForInquiry');
    assertGuardFirst('createSalesOrderForInquiry', service, /await deps\.assertCanActOnQuotation\(actor, target\)/, /deps\.persist\(/);
    assert.match(source('salesOrderCreationDeps.ts'), /assertCanActOnQuotation: salesOrderOwnerCheck\(\),/);
  });

  it('the legacy commitment paths: createSalesOrderFromCommitment, createAgreementRelease, createSalesOrderFromApprovedQuotation, approveAndReleaseQuotation (DIRECT_ORDER)', () => {
    const file = 'commercialCommitmentRepository.ts';
    assertGuardFirst(
      'createSalesOrderFromCommitment',
      functionBody(file, 'createSalesOrderFromCommitment'),
      /await assertSalesOfferOwnerOfInquiryDomain\(commitment\.quotation\.inquiryId, actor, 'CREATE_SALES_ORDER'\)/
    );
    assertGuardFirst(
      'createAgreementRelease',
      functionBody(file, 'createAgreementRelease'),
      /await assertSalesOfferOwnerOfInquiryDomain\(agreement\.commitment\.quotation\.inquiryId, actor, 'CREATE_SALES_ORDER'\)/
    );
    assertGuardFirst(
      'createSalesOrderFromApprovedQuotation',
      functionBody(file, 'createSalesOrderFromApprovedQuotation'),
      /await assertSalesOfferOwnerOfInquiryDomain\(quotation\.inquiryId, actor, 'CREATE_SALES_ORDER'\)/,
      // Its writes are the commitment and the Sales Order it then makes.
      /createCommitmentFromQuotation\(|createSalesOrderFromCommitment\(/
    );
    assertGuardFirst(
      'approveAndReleaseQuotation',
      functionBody(file, 'approveAndReleaseQuotation'),
      /if \(input\.fulfillmentType === 'DIRECT_ORDER'\) await assertSalesOfferOwnerOfInquiryDomain\(current\.inquiryId, actor, 'CREATE_SALES_ORDER'\)/,
      // Its first write is the commercial approval (then the Sales Order), before any database call of its own.
      new RegExp(`approveCommercialQuotation\\(|createSalesOrderFromApprovedQuotation\\(|${WRITE.source}`)
    );
  });
});

describe('B3: the owner is checked again inside the write transaction (source order)', () => {
  it('the Price and Issue write locks re-check the owner after the quotation-row lock', () => {
    for (const [name, step] of [
      ['lockQuotationForSalesPrice', 'PRICE'],
      ['lockQuotationForSalesIssue', 'ISSUE'],
    ] as const) {
      const body = functionBody('salesPricingApproval.ts', name);
      const lock = body.indexOf('await lockQuotationForApproval(tx, read.id)');
      const recheck = body.indexOf(`if (owner) await assertSalesOfferOwnerInTx(tx, { ...owner, step: '${step}' })`);
      assert.ok(lock >= 0 && recheck > lock, `${name}: the owner re-check comes after the row lock`);
    }
  });

  it('V2 Price, legacy Price and Issue pass the owner to their write lock (never null, but for the VIP bypass)', () => {
    const v2Price = functionBody('v2QuotationRepository.ts', 'persistV2QuotationPricing');
    assert.match(v2Price, /lockQuotationForSalesPrice\(tx, quotation, options\?\.vipOrchestratorBypassRbac \? null : \{ inquiry, actor \}\)/);
    const issue = functionBody('v2QuotationRepository.ts', 'issueV2Quotation');
    assert.match(issue, /lockQuotationForSalesIssue\(tx, quotation, \{ inquiry, actor \}\)/);
    const legacy = functionBody('commercialPricingRepository.ts', 'priceQuotation');
    assert.match(legacy, /lockQuotationForSalesPrice\(tx, quotation, quotation\.inquiry \? \{ inquiry: quotation\.inquiry, actor \} : null\)/);
  });

  it('the legacy Sales Order transactions (from a commitment, which direct-order releases reach; an agreement release) re-check the owner first', () => {
    const file = 'commercialCommitmentRepository.ts';
    for (const [name, inquiryId] of [
      ['createSalesOrderFromCommitment', 'commitment\\.quotation\\.inquiryId'],
      ['createAgreementRelease', 'agreement\\.commitment\\.quotation\\.inquiryId'],
    ] as const) {
      const body = functionBody(file, name);
      const tx = body.slice(body.indexOf('prisma.$transaction(async (tx) => {'));
      assert.ok(tx.length < body.length, `${name}: its write transaction`);
      const recheck = firstIndex(tx, new RegExp(`await assertSalesOfferOwnerOfInquiryDomainInTx\\(tx, ${inquiryId}, actor, 'CREATE_SALES_ORDER'\\)`));
      assert.ok(recheck > 0, `${name}: the owner is checked again inside the transaction`);
      const firstWrite = firstIndex(tx, /\.(create|update|updateMany|upsert)\(|allocateNextNumberTx\(/);
      assert.ok(recheck < firstWrite, `${name}: before the transaction's first write`);
    }
  });

  it('Create Sales Order: persist locks the quotation row, then re-checks the owner before its first write in the transaction', () => {
    const persist = methodBody('salesOrderCreationDeps.ts', 'persist');
    const tx = persist.slice(persist.indexOf('prisma.$transaction('));
    const lock = tx.indexOf('SELECT id FROM "CommercialQuotation" WHERE id = ${quotation.id} FOR UPDATE');
    const recheck = tx.indexOf("await assertSalesOfferOwnerDomainInTx(tx, { inquiry: current, actor, step: 'CREATE_SALES_ORDER' })");
    assert.ok(lock > 0, 'the quotation row is locked first');
    assert.ok(recheck > lock, 'then the owner is checked again');
    const firstWrite = firstIndex(tx.slice(recheck), /confirmDraftSalesOrder\(|createPortalSalesOrder\(|\.(create|update|updateMany)\(/);
    assert.ok(firstWrite > 0, 'before the first write');
  });
});

describe('B3: the routes answer the refusal with 403, not 500', () => {
  it('the custom-cable routes (sendHttpError) and the V2 routes (FORBIDDEN) map SalesOfferOwnerError to 403', () => {
    const mapped = mapErrorToHttp(new SalesOfferOwnerError("Only the quotation's Sales owner or a Sales manager can create the offer draft."), {
      authenticated: true,
    });
    assert.equal(mapped.status, 403);
    assert.match(source('v2InquiryConfigurationRoutes.ts'), /if \(e\.code === 'UNAUTHORIZED' \|\| e\.code === 'FORBIDDEN'\) return res\.status\(403\)/);
  });

  it('the legacy POST /quotations/:id/versions answers FORBIDDEN with 403', () => {
    const text = source('commercialRoutes.ts');
    const start = text.indexOf("quotationsRouter.post('/:id/versions'");
    const route = text.slice(start, text.indexOf('\n});\n', start));
    assert.match(route, /if \(err\.code === 'UNAUTHORIZED' \|\| err\.code === 'FORBIDDEN'\) return res\.status\(403\)/);
    assert.ok(route.indexOf("err.code === 'FORBIDDEN'") < route.indexOf('res.status(500)'));
  });
});
