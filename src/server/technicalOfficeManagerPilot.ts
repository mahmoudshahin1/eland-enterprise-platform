/**
 * R13-12 (Technical Office Manager Dashboard, pilot layout): "Workload by classification" (Local, Export Europe,
 * Export Africa, Region not set, by status) and "Where TO quotations are now" (by the owning department).
 *
 * Each number is the `total` of the Tracking list it opens (same filter, same reader), so a click shows exactly that
 * many rows. D3: it counts every Technical-Office-originated quotation, wherever it is now; rejected and issued ones
 * are left out, as on the Tracking tab.
 */
import type { RequestActor } from './auth';
import { QuotationFlowError, listTechnicalOfficeQuotations, requireActor } from './quotationFlowService';

export const PILOT_CLASSIFICATIONS = [
  { key: 'LOCAL', label: 'Local' },
  { key: 'EXPORT_EUROPE', label: 'Export Europe' },
  { key: 'EXPORT_AFRICA', label: 'Export Africa' },
  { key: 'NOT_SET', label: 'Region not set' },
] as const;
export const PILOT_STATUSES = [
  { key: 'IN_BOX', label: 'In the box' },
  { key: 'IN_PROGRESS', label: 'In progress' },
  { key: 'ON_HOLD', label: 'On hold' },
  { key: 'AT_PROCUREMENT', label: 'At Procurement' },
  { key: 'RETURNED_TO_SALES', label: 'Returned to Sales' },
  { key: 'RELEASED', label: 'Released' },
] as const;
export const PILOT_OWNERS = [
  { key: 'TECHNICAL_OFFICE', label: 'Technical Office' },
  { key: 'PROCUREMENT', label: 'Procurement' },
  { key: 'COSTING', label: 'Costing' },
  { key: 'SALES', label: 'Sales' },
] as const;

export interface PilotCount {
  count: number;
  /** The Technical Office list and the filter that opens exactly these rows. */
  open: { list: 'technical-office'; query: Record<string, string> };
}
export interface TechnicalOfficeManagerPilot {
  classifications: Array<{ key: string; label: string; total: PilotCount; byStatus: Array<PilotCount & { key: string; label: string }> }>;
  owners: Array<PilotCount & { key: string; label: string }>;
}

async function count(query: Record<string, string>, actor: RequestActor): Promise<PilotCount> {
  const list = await listTechnicalOfficeQuotations({ ...query, pageSize: 1 }, actor);
  return { count: list.total, open: { list: 'technical-office', query } };
}

export async function getTechnicalOfficeManagerPilot(actor: RequestActor): Promise<TechnicalOfficeManagerPilot> {
  const who = requireActor(actor);
  if (!who.roles.technicalOfficeManager) throw new QuotationFlowError('Only the Technical Office manager sees this dashboard.', 'FORBIDDEN');
  const classifications = await Promise.all(
    PILOT_CLASSIFICATIONS.map(async (c) => ({
      key: c.key,
      label: c.label,
      total: await count({ scope: 'tracking', classification: c.key }, actor),
      byStatus: await Promise.all(PILOT_STATUSES.map(async (s) => ({ key: s.key, label: s.label, ...(await count({ scope: 'tracking', classification: c.key, status: s.key }, actor)) }))),
    }))
  );
  const owners = await Promise.all(PILOT_OWNERS.map(async (o) => ({ key: o.key, label: o.label, ...(await count({ scope: 'tracking', owningDepartment: o.key }, actor)) })));
  return { classifications, owners };
}
