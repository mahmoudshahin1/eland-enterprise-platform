/**
 * VIP Custom Cables build page: every cable the engineer has on one inquiry, each with the cable the customer
 * asked for, the rematch against the whole library (with % and differences), its history and the design files
 * uploaded for it. "Use this" and "Build new" open the cable editor with starting values from here; saving
 * the cable and sending it for approval stay with the custom cable workflow.
 */
import type { RequestActor } from '../auth';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { designBomToCustomCablePrefill, type CustomCableMatchPrefill } from '../../domain/designBomCableMatch';
import { normalizeBomStage } from '../../domain/customCableBom';
import { prefillFromCableParams } from '../../domain/cableLibrary/cableBuildPrefill';
import { describeCableParams, type CableParams } from '../../domain/cableLibrary/cableParameters';
import { CABLE_SOURCE_LABEL, type CableLibrarySourceKind } from '../../domain/cableLibrary/cableRematch';
import { vipGroupKey } from '../../domain/cableLibrary/vipCableGroups';
import { listCustomCableRequests, type CustomCableRequestView } from '../customCableRequestRepository';
import { CABLE_MASTER_SELECT, cableMasterParams, loadCableLibrary, vipRequestCableParams } from './cableLibraryRepository';
import { assertCanUseCableLibrary, matchAgainst, type CableMatchResult } from './cableRematchService';

function db() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

export interface VipUploadedDesign {
  designBomId: string;
  materialNumber: string;
  designation: string | null;
  fileName: string | null;
  uploadedAt: string;
  uploadedBy: string | null;
  itemCount: number;
}

export interface VipBuildCable extends CableMatchResult {
  request: CustomCableRequestView;
  params: CableParams;
  requestedDescription: string;
  uploadedDesigns: VipUploadedDesign[];
}

export interface VipBuildGroup {
  key: string;
  inquiryId: string | null;
  inquiryNumber: string | null;
  customerName: string | null;
  cables: VipBuildCable[];
}

/**
 * The actor's requests of one group. `request:<id>` names a request: when it sits on an inquiry, the page
 * opens that inquiry's whole group, so a link to one request shows every cable of its inquiry.
 */
async function requestsOfGroup(groupKey: string, actor: RequestActor): Promise<{ key: string; requests: CustomCableRequestView[] }> {
  const requestId = groupKey.startsWith('request:') ? groupKey.slice('request:'.length) : null;
  let key = groupKey;
  if (requestId) {
    const own = await db().technicalOfficeRequest.findUnique({ where: { id: requestId }, select: { inquiryId: true } });
    if (own?.inquiryId) key = own.inquiryId;
  }
  const visible = await listCustomCableRequests(actor, { stage: 'technical_office', inquiryId: key.startsWith('request:') ? undefined : key });
  const group = visible.filter((r) => vipGroupKey(r) === key);
  if (group.length === 0 || (requestId && !group.some((r) => r.id === requestId))) {
    throw issue('NOT_FOUND', 'None of your VIP custom cables is on this inquiry.');
  }
  return { key, requests: group };
}

/** Design files uploaded for these requests (their upload events name the DesignBom). */
async function uploadedDesignsOf(requestIds: string[]): Promise<Map<string, VipUploadedDesign[]>> {
  const events = await db().technicalOfficeRequestEvent.findMany({
    where: { requestId: { in: requestIds }, metadata: { path: ['action'], equals: 'ticket_upload' } },
    orderBy: { createdAt: 'desc' },
    select: { requestId: true, createdAt: true, changedByUserName: true, notes: true, metadata: true },
  });
  const bomIds = events.map((e) => String((e.metadata as Record<string, unknown> | null)?.designBomId || '')).filter(Boolean);
  const boms = bomIds.length
    ? await db().designBom.findMany({ where: { id: { in: bomIds } }, select: { id: true, materialNumber: true, designation: true, itemCount: true } })
    : [];
  const bomById = new Map(boms.map((b) => [b.id, b]));
  const out = new Map<string, VipUploadedDesign[]>();
  for (const e of events) {
    const bom = bomById.get(String((e.metadata as Record<string, unknown> | null)?.designBomId || ''));
    if (!bom) continue;
    const fileName = /workbook (.+?) ->/.exec(e.notes || '')?.[1] ?? null;
    const list = out.get(e.requestId) ?? [];
    list.push({
      designBomId: bom.id,
      materialNumber: bom.materialNumber,
      designation: bom.designation,
      fileName,
      uploadedAt: e.createdAt.toISOString(),
      uploadedBy: e.changedByUserName,
      itemCount: bom.itemCount,
    });
    out.set(e.requestId, list);
  }
  return out;
}

/** The build page of one inquiry: each cable with its requested parameters, rematch, history and design files. */
export async function getVipBuildGroup(groupKey: string, actor: RequestActor): Promise<VipBuildGroup> {
  assertCanUseCableLibrary(actor);
  const { key, requests } = await requestsOfGroup(groupKey, actor);
  const ids = requests.map((r) => r.id);
  const rows = await db().technicalOfficeRequest.findMany({
    where: { id: { in: ids } },
    select: { id: true, customerId: true, inquiryLine: { select: { configurationPayload: true } } },
  });
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const owners = [...new Set(rows.map((r) => r.customerId).filter((v): v is string => Boolean(v)))];
  const [library, designs] = await Promise.all([loadCableLibrary({ customerMasterIds: owners, excludeRequestIds: ids }), uploadedDesignsOf(ids)]);
  const first = requests[0];
  return {
    key,
    inquiryId: first.inquiryId,
    inquiryNumber: first.inquiryNumber,
    customerName: first.customerName,
    cables: requests.map((request) => {
      const params = vipRequestCableParams(request.configuration, request.description, rowById.get(request.id)?.inquiryLine?.configurationPayload);
      return {
        request,
        params,
        requestedDescription: describeCableParams(params) || request.description,
        uploadedDesigns: designs.get(request.id) ?? [],
        ...matchAgainst({ materialNumber: request.createdMaterialNumber, params }, library),
      };
    }),
  };
}

async function bomLinesOf(materialNumber: string | null): Promise<CustomCableMatchPrefill['bomLines']> {
  if (!materialNumber) return [];
  const lines = await db().cableBomLine.findMany({
    where: { cableMaterialNumber: materialNumber },
    orderBy: [{ bomVersion: 'desc' }, { id: 'asc' }],
    select: { rawMaterialCode: true, consumption: true, uom: true, processStage: true, bomVersion: true },
  });
  const latest = lines[0]?.bomVersion;
  return lines
    .filter((l) => l.bomVersion === latest)
    .map((l) => ({ rawMaterialCode: l.rawMaterialCode, consumption: String(l.consumption), uom: l.uom || 'kg', stage: normalizeBomStage(l.processStage) }));
}

/**
 * "Use this": the editor's starting values from a rematch candidate or an uploaded design. A C2 design keeps
 * its own material number and BOM; any other cable gives its parameters and BOM, and the new cable gets a
 * number of its own.
 */
export async function vipCablePrefill(body: { source?: unknown; id?: unknown }, actor: RequestActor): Promise<{ prefill: CustomCableMatchPrefill; basedOn: string }> {
  assertCanUseCableLibrary(actor);
  const source = String(body.source || '') as CableLibrarySourceKind;
  const id = String(body.id || '');
  if (!CABLE_SOURCE_LABEL[source] || !id) throw issue('VALIDATION_FAILED', 'Choose a cable from the rematch or an uploaded design.');
  if (source === 'C2_LIBRARY') {
    const bom = await db().designBom.findUnique({ where: { id }, include: { items: { orderBy: { position: 'asc' } } } });
    if (!bom) throw issue('NOT_FOUND', 'That design is no longer in the cable library.');
    return { prefill: designBomToCustomCablePrefill(bom), basedOn: `C2 design ${bom.materialNumber}` };
  }
  if (source === 'CABLE_MASTER') {
    const cable = await db().cableMaster.findUnique({ where: { materialNumber: id }, select: CABLE_MASTER_SELECT });
    if (!cable) throw issue('NOT_FOUND', 'That cable is no longer in the Cable Master.');
    const prefill = prefillFromCableParams(cableMasterParams(cable), { description: cable.description, bomLines: await bomLinesOf(cable.materialNumber) });
    return { prefill, basedOn: `Cable Master ${cable.materialNumber}` };
  }
  const library = await loadCableLibrary({}, [source]);
  const picked = library.find((c) => c.id === id);
  if (!picked) throw issue('NOT_FOUND', 'That cable is no longer in the library. Rematch again.');
  const prefill = prefillFromCableParams(picked.params, { description: picked.description, bomLines: await bomLinesOf(picked.materialNumber) });
  return { prefill, basedOn: `${CABLE_SOURCE_LABEL[source]} ${picked.reference || picked.materialNumber || ''}`.trim() };
}
