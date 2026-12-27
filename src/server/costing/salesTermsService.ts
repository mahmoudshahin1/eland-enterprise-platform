/**
 * Delivery and VAT choices (owner, 27 Dec 2026): Sales chooses the delivery, Costing enters the insurance and may change
 * the VAT rate of one quotation, Admin keeps the general and the customer rates. VIP quotations take none of it.
 */
import { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import { salesPricingApprovalApplies, salesPriceRefusal } from '../../domain/salesPricingApproval';
import {
  EXPORT_INCOTERMS,
  INSURANCE_META_KEY,
  QUOTATION_VAT_META_KEY,
  SALES_TERMS_META_KEY,
  quotationTermsResult,
  readQuotationInsurance,
  readQuotationVat,
  readSalesTerms,
  vatRate,
  type QuotationVat,
  type SalesTerms,
} from '../../domain/salesTerms';
import { quotationFreightTotal } from '../../domain/costing/quotationFreight';
import { typedAmount } from '../../domain/costing/quotationPrice';
import { assertCanManageQuotations, assertCanManagePlatformMetadata } from '../rbac';
import type { RequestActor } from '../auth';
import { appendServerAudit, appendServerAuditTx } from '../serverAudit';
import { loadV2InquiryScoped } from '../v2InquiryConfigurationRepository';
import { getV2CurrentQuotation } from '../v2QuotationRepository';
import { lockQuotationForSalesPrice } from '../salesPricingApproval';
import { assertSalesOfferOwner } from '../salesOfferOwnerGuard';
import { assertStillWithCosting, QuotationFlowError } from '../quotationFlowService';
import { VAT_RATES_SETTING_KEY, appliedVat, readVatRates, record, requirePrisma, type VatRates } from './vatRateStore';

async function view(inquiryId: string, actor: RequestActor) {
  const inquiry = await loadV2InquiryScoped(inquiryId, actor);
  const applies = salesPricingApprovalApplies(inquiry);
  const quotation = applies ? await getV2CurrentQuotation(inquiry.id, actor) : null;
  const metadata = record(inquiry.commercialMetadata);
  const currency = quotation?.currency ?? inquiry.currency;
  const terms = readSalesTerms(metadata);
  const vat = appliedVat(await readVatRates(), inquiry);
  const cables = quotation?.sellingPrice != null ? Number(quotation.sellingPrice) : null;
  const result = cables === null ? null : quotationTermsResult([cables], { ...metadata, ...(vat ? { [QUOTATION_VAT_META_KEY]: vat } : {}) }, currency);
  const editable = applies && !(quotation && (quotation.issuedAt || salesPriceRefusal(quotation)));
  return {
    applies,
    local: inquiry.marketRegion === 'LOCAL',
    editable,
    currency,
    terms,
    incoterms: inquiry.incoterms ?? null,
    incotermOptions: [...EXPORT_INCOTERMS],
    place: typeof metadata.deliveryDestination === 'string' ? metadata.deliveryDestination : '',
    transport: quotationFreightTotal(metadata, currency),
    insurance: readQuotationInsurance(metadata, currency),
    vatRatePercent: vat?.ratePercent ?? null,
    cables,
    result,
  };
}

export type SalesTermsView = Awaited<ReturnType<typeof view>>;

export async function getSalesTerms(inquiryId: string, actor: RequestActor): Promise<SalesTermsView> {
  assertCanManageQuotations(actor);
  return view(inquiryId, actor);
}

/** Saves Sales' choices. A change on a priced quotation clears its approval, as pricing it again does. */
export async function setSalesTerms(inquiryId: string, body: unknown, actor: RequestActor): Promise<SalesTermsView> {
  assertCanManageQuotations(actor);
  const inquiry = await loadV2InquiryScoped(inquiryId, actor);
  if (!salesPricingApprovalApplies(inquiry)) throw new QuotationFlowError('This quotation takes no delivery choice.', 'INVALID_STATE');
  await assertSalesOfferOwner(inquiry, actor, 'PRICE');
  const quotation = await getV2CurrentQuotation(inquiry.id, actor);
  if (quotation?.issuedAt) throw new QuotationFlowError('The offer is issued: its delivery terms no longer change.', 'CONFLICT');
  const frozen = quotation ? salesPriceRefusal(quotation) : null;
  if (frozen) throw new QuotationFlowError(frozen.message, 'CONFLICT');

  const input = record(body);
  const local = inquiry.marketRegion === 'LOCAL';
  const sent = readSalesTerms({ [SALES_TERMS_META_KEY]: input });
  const terms: SalesTerms = local ? { ...sent, incoterm: null } : { delivery: null, vatMode: null, incoterm: sent.incoterm };
  const by = actor.name || actor.email || 'Sales';

  await requirePrisma().$transaction(async (tx) => {
    if (quotation) await lockQuotationForSalesPrice(tx, quotation, { inquiry, actor });
    await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${inquiry.id} FOR UPDATE`;
    const header = await tx.commercialInquiry.findUniqueOrThrow({ where: { id: inquiry.id }, select: { commercialMetadata: true, incoterms: true } });
    const metadata = record(header.commercialMetadata);
    const before = readSalesTerms(metadata);
    const oldPlace = typeof metadata.deliveryDestination === 'string' ? metadata.deliveryDestination : '';
    const place = local || input.place === undefined ? oldPlace : String(input.place).trim().slice(0, 120);
    const incoterm = terms.incoterm;
    const same = JSON.stringify(before) === JSON.stringify(terms) && place === oldPlace && (!incoterm || incoterm === header.incoterms);
    if (same) return;
    await tx.commercialInquiry.update({
      where: { id: inquiry.id },
      data: {
        ...(incoterm ? { incoterms: incoterm } : {}),
        commercialMetadata: {
          ...metadata,
          [SALES_TERMS_META_KEY]: { ...terms, by, at: new Date().toISOString() },
          ...(place !== oldPlace ? { deliveryDestination: place } : {}),
        } as unknown as Prisma.InputJsonValue,
      },
    });
    if (quotation) {
      await tx.commercialQuotation.update({
        where: { id: quotation.id },
        data: {
          ...(incoterm ? { incoterms: incoterm } : {}),
          quotationApprovedAt: null,
          quotationApprovedBy: null,
          ...(quotation.commercialPricingStatus === 'PRICING_APPROVED' ? { commercialPricingStatus: 'PRICING_CALCULATED' } : {}),
        },
      });
      const snapshotIds = quotation.lines.map((l) => l.pricingSnapshot?.id).filter((id): id is string => Boolean(id));
      await tx.commercialPricingSnapshot.updateMany({ where: { id: { in: snapshotIds } }, data: { approvedBy: null, approvedAt: null } });
    }
    await appendServerAuditTx(tx, {
      actorId: actor.id,
      actorName: by,
      entity: 'CommercialInquiry',
      entityId: inquiry.id,
      action: 'SALES_TERMS_SET',
      oldValue: before,
      newValue: terms,
      message: `Delivery terms of ${inquiry.inquiryNumber} V${inquiry.versionNo ?? 1} changed by ${by}`,
    });
  });
  return view(inquiry.id, actor);
}

/**
 * Costing's insurance amount and the VAT rate of this quotation only; an empty value takes it away. Called by the
 * cost preview, which has already checked the user and the stage.
 */
export async function setCostingTerms(inquiryId: string, body: unknown, currency: string, actor: RequestActor): Promise<void> {
  const input = record(body);
  const by = actor.name || actor.email || 'Costing';
  const empty = (v: unknown) => v === null || String(v).trim() === '';
  await requirePrisma().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${inquiryId} FOR UPDATE`;
    await assertStillWithCosting(tx, inquiryId);
    const header = await tx.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId }, select: { marketRegion: true, customerId: true, customerMasterId: true, commercialMetadata: true } });
    const metadata: Record<string, unknown> = { ...record(header.commercialMetadata) };
    const before = { insurance: readQuotationInsurance(metadata), vat: appliedVat(await readVatRates(tx), header)?.ratePercent ?? null };
    const at = new Date().toISOString();
    if (input.insurance !== undefined) {
      if (empty(input.insurance)) delete metadata[INSURANCE_META_KEY];
      else {
        const amount = typedAmount(input.insurance);
        if (amount === null) throw new QuotationFlowError('Enter the insurance above zero, in digits with a point for decimals.', 'VALIDATION_FAILED');
        metadata[INSURANCE_META_KEY] = { amount, currency: currency.toUpperCase(), by, at };
      }
    }
    if (input.vatRatePercent !== undefined) {
      if (header.marketRegion !== 'LOCAL') throw new QuotationFlowError('VAT is on Local quotations only.', 'VALIDATION_FAILED');
      if (empty(input.vatRatePercent)) delete metadata[QUOTATION_VAT_META_KEY];
      else {
        const rate = vatRate(input.vatRatePercent);
        if (rate === null) throw new QuotationFlowError('Enter a VAT rate from 0 to 100.', 'VALIDATION_FAILED');
        // The rate the settings give is not an override: saving it unchanged keeps following the settings.
        if (rate !== before.vat) metadata[QUOTATION_VAT_META_KEY] = { ratePercent: rate, source: 'COSTING', by, at } satisfies QuotationVat;
      }
    }
    await tx.commercialInquiry.update({ where: { id: inquiryId }, data: { commercialMetadata: metadata as unknown as Prisma.InputJsonValue } });
    await appendServerAuditTx(tx, {
      actorId: actor.id,
      actorName: by,
      entity: 'QuotationFreight',
      entityId: inquiryId,
      action: 'QUOTATION_TERMS_SET',
      oldValue: before,
      newValue: { insurance: readQuotationInsurance(metadata), vat: readQuotationVat(metadata)?.ratePercent ?? null },
      message: `Insurance / VAT rate entered by ${by}`,
    });
  });
}

/** Admin: the general VAT rate and the customers' own. Administrators only, to read and to change. */
export async function getAdminVatRates(actor: RequestActor) {
  assertCanManagePlatformMetadata(actor);
  const prisma = requirePrisma();
  const rates = await readVatRates();
  const customers = await prisma.customer.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } });
  return { ...rates, list: customers };
}

export async function setAdminVatRates(body: unknown, actor: RequestActor) {
  assertCanManagePlatformMetadata(actor);
  const input = record(body);
  const before = await readVatRates();
  const next: VatRates = { general: before.general, customers: { ...before.customers } };
  const parse = (v: unknown) => {
    if (v === null || String(v).trim() === '') return null;
    const rate = vatRate(v);
    if (rate === null) throw new QuotationFlowError('Enter a VAT rate from 0 to 100, or leave it empty.', 'VALIDATION_FAILED');
    return rate;
  };
  if (input.general !== undefined) next.general = parse(input.general);
  if (input.customerId !== undefined) {
    const id = String(input.customerId);
    const rate = parse(input.rate ?? null);
    if (rate === null) delete next.customers[id];
    else next.customers[id] = rate;
  }
  const by = actor.id || actor.email || undefined;
  const valueJson = next as unknown as Prisma.InputJsonValue;
  await requirePrisma().adminSetting.upsert({
    where: { key: VAT_RATES_SETTING_KEY },
    create: { key: VAT_RATES_SETTING_KEY, valueJson, updatedById: by },
    update: { valueJson, version: { increment: 1 }, updatedById: by },
  });
  await appendServerAudit({ actorId: by ?? null, actorName: actor.name || actor.email || null, entity: 'AdminSetting', entityId: VAT_RATES_SETTING_KEY, action: 'UPDATE', oldValue: before, newValue: next });
  return getAdminVatRates(actor);
}
