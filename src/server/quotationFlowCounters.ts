/**
 * R13-4 rule 6: the four counters of Sales, the Technical Office engineer and the Technical Office manager:
 * New inquiries, Updates (a new version came back), Clarifications waiting, Return requests open.
 *
 * Each number is the `total` of the very list it opens (same filter, same reader scope), so a counter and its list
 * always agree. `open` is the list and the filter the screen sends when the number is clicked.
 *
 * Technical Office: New = in the box, first version. Updates = in the box, a later version. Clarifications = the
 * questions the Technical Office drafted for the customer that Sales has not sent yet. Return requests = open
 * requests to the Technical Office. Engineer scope: what they hold; manager scope: everything.
 * Sales: New = not sent yet. Updates = back from the Technical Office or Costing (returned or priced).
 * Clarifications = customer threads waiting for an answer from Sales. Return requests = open requests to Sales.
 * Rep scope: their own quotations; manager scope: the Sales list's scope.
 */

import type { RequestActor } from './auth';
import { QuotationFlowError, listSalesQuotationFlows, listTechnicalOfficeQuotations, requireActor } from './quotationFlowService';

import type { FlowCounterAudience, FlowCounterKey } from './quotationCounterQueries';
export type { FlowCounterAudience, FlowCounterKey } from './quotationCounterQueries';

export interface FlowCounter {
  key: FlowCounterKey;
  label: string;
  count: number;
  open: { list: 'technical-office' | 'sales'; query: Record<string, string> };
}

const LABEL: Record<FlowCounterKey, string> = {
  new: 'New inquiries',
  updates: 'Updates',
  clarifications: 'Clarifications waiting',
  returnRequests: 'Return requests open',
};

export async function getFlowCounters(actor: RequestActor, audienceParam?: unknown): Promise<{ audience: FlowCounterAudience; counters: FlowCounter[] }> {
  const who = requireActor(actor);
  const wanted = audienceParam === 'SALES' || audienceParam === 'TECHNICAL_OFFICE' ? audienceParam : null;
  const audience: FlowCounterAudience = wanted ?? (who.roles.technicalOffice ? 'TECHNICAL_OFFICE' : 'SALES');
  if (audience === 'TECHNICAL_OFFICE' && !who.roles.technicalOffice) throw new QuotationFlowError('Only the Technical Office has these counters.', 'FORBIDDEN');
  if (audience === 'SALES' && !who.roles.sales) throw new QuotationFlowError('Only Sales has these counters.', 'FORBIDDEN');
  const keys: FlowCounterKey[] = ['new', 'updates', 'clarifications', 'returnRequests'];

  if (audience === 'TECHNICAL_OFFICE') {
    // An engineer's clarifications and requests are the quotations they hold; a manager's are all of them.
    const scopeFor = (key: FlowCounterKey) => (key === 'new' || key === 'updates' ? 'box' : who.roles.technicalOfficeManager ? 'all' : 'mine');
    const counters = await Promise.all(
      keys.map(async (key): Promise<FlowCounter> => {
        const query = { scope: scopeFor(key), counter: key };
        const list = await listTechnicalOfficeQuotations({ ...query, pageSize: 1 }, actor);
        return { key, label: LABEL[key], count: list.total, open: { list: 'technical-office', query } };
      })
    );
    return { audience, counters };
  }

  const manager = [...(actor.roles || []), actor.role || ''].map((r) => String(r).toUpperCase()).some((r) => r === 'SALES_MANAGER' || r === 'SYSTEM_ADMINISTRATOR');
  const scope = manager ? 'all' : 'mine';
  const queryFor = (key: FlowCounterKey): Record<string, string> =>
    key === 'new' ? { scope, whereNow: 'DRAFT' } : key === 'updates' ? { scope, whereNow: 'RETURNED,PRICED' } : { scope, counter: key };
  const counters = await Promise.all(
    keys.map(async (key): Promise<FlowCounter> => {
      const query = queryFor(key);
      const list = await listSalesQuotationFlows({ ...query, pageSize: 1 }, actor);
      return { key, label: LABEL[key], count: list.total, open: { list: 'sales', query } };
    })
  );
  return { audience, counters };
}
