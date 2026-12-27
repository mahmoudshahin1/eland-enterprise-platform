/**
 * The freight of the whole quotation, entered by Costing while it holds it (src/domain/costing/quotationFreight.ts):
 * from the Technical Office's saved container plan, with the rates of Shipping Rates offered when one fits.
 */
import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { appendServerAuditTx } from '../serverAudit';
import {
  QUOTATION_FREIGHT_META_KEY,
  checkFreightInput,
  costPreviewFreight,
  countContainers,
  readQuotationFreight,
  type CostPreviewFreight,
  type FreightContainers,
  type QuotationFreight,
} from '../../domain/costing/quotationFreight';
import { sameCurrency } from '../../domain/currencyConversion';
import { loadVersionWithCosting } from '../costingPreviewService';
import { CONCURRENT_CHANGE_MESSAGE, QuotationFlowError, assertStillWithCosting, isConcurrentChangeAbort } from '../quotationFlowService';
import { resolveShippingCostRateOn } from '../shippingCostRepository';
import { loadFingerprintLines, readContainerStudyStamp, stampIsStale, technicalDrumFingerprint, type ContainerStudyStamp } from '../technicalContainerStamp';
import { currentContainerInputsHash } from '../containerStudy/containerInputsHash';
import { QUOTATION_VAT_META_KEY, quotationTermsResult, readQuotationInsurance, readSalesTerms } from '../../domain/salesTerms';
import { setCostingTerms } from './salesTermsService';
import { appliedVat, readVatRates } from './vatRateStore';

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('PostgreSQL is not configured or not reachable.', 'DB_UNAVAILABLE');
  return prisma;
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function containersOf(stamp: ContainerStudyStamp | null): FreightContainers[] {
  if (stamp?.record) return countContainers(stamp.record.arrangement.containers);
  return stamp?.plan ? [{ type: stamp.plan.containerTypeCode, count: stamp.plan.containers }] : [];
}

/** The approved rate of each container type for the quotation's destination and incoterm, only in its own currency. */
async function knownRatesOf(
  header: { currency: string; incoterms: string | null; inquiryDate: Date; commercialMetadata: unknown },
  containers: readonly FreightContainers[]
): Promise<Record<string, number>> {
  const prisma = prismaOrThrow();
  const meta = record(header.commercialMetadata);
  const names = [meta.destinationPortCode, meta.deliveryDestination].map((v) => String(v ?? '').trim()).filter(Boolean);
  const incotermCode = String(header.incoterms ?? '').trim().split(/\s+/)[0];
  if (!names.length || !incotermCode || !containers.length) return {};
  const ports = await prisma.destinationPort.findMany({
    where: { active: true, OR: names.flatMap((n) => [{ code: { equals: n, mode: 'insensitive' as const } }, { name: { equals: n, mode: 'insensitive' as const } }]) },
    select: { code: true },
  });
  if (ports.length !== 1) return {};
  const out: Record<string, number> = {};
  for (const c of containers) {
    const found = await resolveShippingCostRateOn(prisma, { destinationPortCode: ports[0].code, incotermCode, containerTypeCode: c.type, asOfDate: header.inquiryDate.toISOString().slice(0, 10) });
    if (found.rate && sameCurrency(found.rate.currencyCode, header.currency)) out[c.type] = Number(found.rate.rateAmount);
  }
  return out;
}

/** True when a shipment study already gave this quotation its freight: it is in the cable prices or in the financial offer. */
export const freightFromShipmentStudy = async (db: Pick<Prisma.TransactionClient, 'shipmentCostSnapshot'>, inquiryId: string) => (await db.shipmentCostSnapshot.count({ where: { inquiryId } })) > 0;

const HEADER = { currency: true, incoterms: true, inquiryDate: true, commercialMetadata: true, marketRegion: true, customerId: true, customerMasterId: true } as const;

export async function loadCostPreviewFreight(inquiryId: string): Promise<CostPreviewFreight> {
  const prisma = prismaOrThrow();
  const header = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId }, select: HEADER });
  const stamp = readContainerStudyStamp(header.commercialMetadata, inquiryId);
  const containers = containersOf(stamp);
  const [insideCables, knownRates, planStale] = await Promise.all([
    freightFromShipmentStudy(prisma, inquiryId),
    knownRatesOf(header, containers),
    stamp
      ? Promise.all([loadFingerprintLines(prisma, inquiryId), stamp.record?.inputsHash ? currentContainerInputsHash(prisma, inquiryId) : null]).then(([lines, hash]) => stampIsStale(stamp, technicalDrumFingerprint(lines), hash))
      : false,
  ]);
  const preview = costPreviewFreight({ metadata: header.commercialMetadata, inquiryId, currency: header.currency.toUpperCase(), containers, planStale, knownRates, insideCables });
  const currency = header.currency.toUpperCase();
  const vat = appliedVat(await readVatRates(prisma), header);
  const metadata = { ...record(header.commercialMetadata), ...(vat ? { [QUOTATION_VAT_META_KEY]: vat } : {}) };
  const terms = readSalesTerms(metadata);
  return {
    ...preview,
    terms: {
      local: header.marketRegion === 'LOCAL',
      delivery: terms.delivery,
      vatMode: terms.vatMode,
      incoterm: terms.incoterm,
      insurance: readQuotationInsurance(metadata, currency),
      vatRatePercent: vat?.ratePercent ?? null,
      vatSource: vat?.source ?? null,
      reminders: quotationTermsResult([0], metadata, currency).reminders,
    },
  };
}

/** Saves the freight Costing entered, or takes it away ({ mode: 'CLEAR' }). */
export async function setQuotationFreight(inquiryId: string, body: unknown, actor: RequestActor): Promise<{ total: number | null }> {
  const version = await loadVersionWithCosting(inquiryId, actor);
  const by = actor.name || actor.email || 'Costing';
  return prismaOrThrow()
    .$transaction(async (tx) => {
      // The metadata also holds the path lock: change only this key, on the row as it is now.
      await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${version.id} FOR UPDATE`;
      await assertStillWithCosting(tx, version.id);
      const header = await tx.commercialInquiry.findUniqueOrThrow({ where: { id: version.id }, select: HEADER });
      const checked = checkFreightInput(body, containersOf(readContainerStudyStamp(header.commercialMetadata, version.id)));
      if (checked.ok === false) throw new QuotationFlowError(checked.error, 'VALIDATION_FAILED');
      if (checked.freight && (await freightFromShipmentStudy(tx, version.id))) throw new QuotationFlowError('A shipment study already gave this quotation its freight. A second one is not added.', 'INVALID_STATE');
      const { [QUOTATION_FREIGHT_META_KEY]: _old, ...metadata } = record(header.commercialMetadata);
      const freight: QuotationFreight | null = checked.freight && {
        ...checked.freight,
        currency: header.currency.toUpperCase(),
        inquiryId: version.id,
        enteredBy: by,
        enteredAt: new Date().toISOString(),
      };
      await tx.commercialInquiry.update({
        where: { id: version.id },
        data: { commercialMetadata: { ...metadata, ...(freight ? { [QUOTATION_FREIGHT_META_KEY]: freight } : {}) } as unknown as Prisma.InputJsonValue },
      });
      const before = readQuotationFreight(header.commercialMetadata);
      await appendServerAuditTx(tx, {
        actorId: actor.id,
        actorName: by,
        // Not the quotation's own activity: Sales reads that, and the rates are Costing's.
        entity: 'QuotationFreight',
        entityId: version.id,
        action: 'QUOTATION_FREIGHT_SET',
        oldValue: before ?? undefined,
        newValue: freight ?? { mode: 'CLEAR' },
        message: freight ? `Freight ${freight.mode === 'NONE' ? 'none' : `${freight.total} ${freight.currency}`} entered on ${version.inquiryNumber} V${version.versionNo}` : `Freight removed from ${version.inquiryNumber} V${version.versionNo}`,
      });
      return { total: freight?.total ?? null };
    })
    .catch((err: unknown) => {
      if (isConcurrentChangeAbort(err)) throw new QuotationFlowError(CONCURRENT_CHANGE_MESSAGE, 'CONFLICT');
      throw err;
    });
}

/** Costing's insurance amount and the VAT rate of this quotation only, under the same rule as the freight. */
export async function setQuotationCostingTerms(inquiryId: string, body: unknown, actor: RequestActor): Promise<CostPreviewFreight> {
  const version = await loadVersionWithCosting(inquiryId, actor);
  const { currency } = await prismaOrThrow().commercialInquiry.findUniqueOrThrow({ where: { id: version.id }, select: { currency: true } });
  await setCostingTerms(version.id, body, currency, actor);
  return loadCostPreviewFreight(version.id);
}
