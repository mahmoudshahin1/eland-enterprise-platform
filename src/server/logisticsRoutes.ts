/**
 * Logistics & Dispatch workspace (rc6): GET /api/logistics/overview
 *
 * Read-only view over data that already lives in PostgreSQL:
 *   - released sales orders (Order release stage RELEASED / TECHNICAL_RELEASE) with their inquiry's container study
 *   - the latest container studies (3D container study results: containers, types, utilisation)
 *   - drum master (103 official drums) grouped by type
 *   - customer shipping cost rates (DAP / CIF freight per container type)
 * Carrier booking / bills of lading are not integrated (D365 / forwarder): the UI marks that as external.
 */
import { Router } from 'express';
import { seesQuantitiesOnly } from '../domain/planningView';
import { resolveRequestActor } from './auth';
import { getPrisma } from './db';

export const logisticsRouter = Router();

const num = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

type StudyRow = {
  id: string;
  studyNumber: string;
  versionNo: number;
  inquiryId: string;
  status: string;
  stuffingMethod: string;
  region: string;
  updatedAt: Date;
  inquiry: { inquiryNumber: string; customerName: string | null } | null;
  currentResult: {
    calculatedAt: Date;
    containers: Array<{ typeCode: string | null; utilizationWeightPct: unknown; drumCountQ3: number; loadedWeightKg: unknown }>;
  } | null;
};

function summarizeStudy(s: StudyRow) {
  const containers = s.currentResult?.containers || [];
  const types: Record<string, number> = {};
  for (const c of containers) types[c.typeCode || 'Container'] = (types[c.typeCode || 'Container'] || 0) + 1;
  const util = containers.map((c) => num(c.utilizationWeightPct)).filter((n): n is number => n != null);
  return {
    id: s.id,
    studyNumber: `${s.studyNumber} V${s.versionNo}`,
    inquiryId: s.inquiryId,
    inquiryNumber: s.inquiry?.inquiryNumber ?? null,
    customerName: s.inquiry?.customerName ?? null,
    status: s.status,
    stuffingMethod: s.stuffingMethod,
    region: s.region,
    containerCount: containers.length,
    containerTypes: Object.entries(types).map(([type, count]) => `${count} × ${type}`).join(', ') || null,
    drums: containers.reduce((sum, c) => sum + (c.drumCountQ3 || 0), 0),
    loadedWeightKg: containers.reduce((sum, c) => sum + (num(c.loadedWeightKg) || 0), 0),
    avgWeightUtilizationPct: util.length ? Math.round((util.reduce((a, b) => a + b, 0) / util.length) * 10) / 10 : null,
    calculatedAt: s.currentResult?.calculatedAt ?? null,
    updatedAt: s.updatedAt,
  };
}

logisticsRouter.get('/overview', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email && !actor.name) return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
  if (actor.userType === 'customer') return res.status(403).json({ error: 'Logistics is for internal users.', code: 'UNAUTHORIZED' });
  const prisma = getPrisma();
  if (!prisma) return res.status(503).json({ error: 'PostgreSQL is not configured.' });
  try {
    const studyInclude = {
      inquiry: { select: { inquiryNumber: true, customerName: true } },
      currentResult: {
        select: {
          calculatedAt: true,
          containers: { select: { typeCode: true, utilizationWeightPct: true, drumCountQ3: true, loadedWeightKg: true } },
        },
      },
    } as const;

    const [releases, studies, drumGroups, drumTotal, rates] = await Promise.all([
      prisma.salesOrderRelease.findMany({
        where: { stage: { in: ['TECHNICAL_RELEASE', 'RELEASED'] } },
        orderBy: { stageStartedAt: 'desc' },
        take: 100,
        include: {
          salesOrder: {
            select: {
              id: true,
              salesOrderNumber: true,
              customerName: true,
              inquiryId: true,
              incoterms: true,
              shipTo: true,
              deliveryTerms: true,
              requestedDeliveryDate: true,
              currency: true,
            },
          },
        },
      }),
      prisma.containerStudy.findMany({ orderBy: { updatedAt: 'desc' }, take: 40, include: studyInclude }),
      prisma.drumMaster.groupBy({ by: ['drumType'], where: { status: 'ACTIVE' }, _count: { _all: true } }),
      prisma.drumMaster.count(),
      prisma.customerShippingCostRate.findMany({
        where: { status: 'ACTIVE' },
        orderBy: [{ deliveryPoint: 'asc' }, { containerType: 'asc' }],
        take: 100,
        include: { customer: { select: { name: true } }, incoterm: { select: { code: true } } },
      }),
    ]);

    // Latest container study per inquiry of a released order.
    const inquiryIds = Array.from(new Set(releases.map((r) => r.salesOrder.inquiryId).filter((id): id is string => Boolean(id))));
    const orderStudies = inquiryIds.length
      ? await prisma.containerStudy.findMany({ where: { inquiryId: { in: inquiryIds } }, orderBy: { updatedAt: 'desc' }, include: studyInclude })
      : [];
    const studyByInquiry = new Map<string, ReturnType<typeof summarizeStudy>>();
    for (const s of orderStudies as unknown as StudyRow[]) if (!studyByInquiry.has(s.inquiryId)) studyByInquiry.set(s.inquiryId, summarizeStudy(s));

    const dispatch = releases.map((r) => {
      const so = r.salesOrder;
      const study = so.inquiryId ? studyByInquiry.get(so.inquiryId) ?? null : null;
      return {
        salesOrderId: so.id,
        salesOrderNumber: so.salesOrderNumber,
        customerName: so.customerName,
        inquiryId: so.inquiryId,
        incoterms: so.incoterms,
        shipTo: so.shipTo,
        requestedDeliveryDate: so.requestedDeliveryDate,
        stage: r.stage,
        stageStartedAt: r.stageStartedAt,
        dispatchStatus: r.stage === 'RELEASED' ? (study ? 'READY_TO_BOOK' : 'CONTAINER_PLAN_MISSING') : 'AWAITING_PRODUCTION_RELEASE',
        containerStudy: study,
      };
    });

    const quantitiesOnly = seesQuantitiesOnly([...(actor.roles || []), actor.role || '']);
    res.json({
      pricesHidden: quantitiesOnly,
      generatedAt: new Date().toISOString(),
      counts: {
        readyToBook: dispatch.filter((d) => d.dispatchStatus === 'READY_TO_BOOK').length,
        planMissing: dispatch.filter((d) => d.dispatchStatus === 'CONTAINER_PLAN_MISSING').length,
        awaitingRelease: dispatch.filter((d) => d.dispatchStatus === 'AWAITING_PRODUCTION_RELEASE').length,
        containerStudies: studies.length,
        drums: drumTotal,
        freightRates: quantitiesOnly ? 0 : rates.length,
      },
      dispatch,
      containerStudies: (studies as unknown as StudyRow[]).map(summarizeStudy),
      drumTypes: drumGroups
        .map((g) => ({ drumType: g.drumType || 'Unspecified', count: g._count._all }))
        .sort((a, b) => b.count - a.count),
      freightRates: (quantitiesOnly ? [] : rates).map((r) => ({
        id: r.id,
        customerName: r.customer?.name ?? null,
        deliveryPoint: r.deliveryPoint,
        incoterm: r.incoterm?.code ?? null,
        containerType: r.containerType,
        amount: num(r.amount),
        currency: r.currency,
        effectiveFrom: r.effectiveFrom,
        effectiveTo: r.effectiveTo,
      })),
    });
  } catch (err) {
    console.error('[logistics] overview failed', err);
    res.status(500).json({ error: 'The logistics overview could not be loaded.' });
  }
});
