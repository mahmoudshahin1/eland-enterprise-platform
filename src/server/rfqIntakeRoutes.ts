/**
 * RFQ intake API (Workflow B — sales-led RFQ).
 *
 *   GET  /api/rfq-intake/customers?q=            customer picker for internal sales users
 *   POST /api/rfq-intake/preview                  read BOQ files / pasted text → proposals (no writes)
 *   POST /api/rfq-intake/inquiries/:id/commit     add the lines a person confirmed; request designs
 *
 * Internal users only. The VIP self-service path (customer portal, VIP Calculate) is untouched.
 * The agent proposes; it never writes on its own and never invents a quantity.
 */
import { Router } from 'express';
import { DomainError, issue } from '../platform/errors/domainError';
import { resolveRequestActor, type RequestActor } from './auth';
import { assertCanManageInquiry, assertCanWriteCommercialRecords } from './rbac';
import { getPrisma } from './db';
import { isCustomerInactiveForQuotingError } from './customerCompanyStatus';
import { searchIntakeCustomerOptions } from './rfqIntakeCustomers';
import { commitIntake, previewIntake } from './rfqIntakeService';

export const rfqIntakeRouter = Router();

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

async function requireInternalSales(req: { headers: { authorization?: string } }): Promise<RequestActor> {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email && !actor.name) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', 'RFQ intake is for internal sales users.');
  assertCanManageInquiry(actor);
  // RFQ intake creates inquiries: Sales work.
  assertCanWriteCommercialRecords(actor);
  return actor;
}

function send(res: { status: (n: number) => { json: (b: unknown) => unknown } }, err: unknown) {
  if (err instanceof DomainError) {
    const status =
      err.code === 'UNAUTHORIZED' ? 403 : err.code === 'NOT_FOUND' ? 404 : err.code === 'DATA_REQUIRED' ? 503 : isCustomerInactiveForQuotingError(err) ? 409 : 400;
    return res.status(status).json({ error: err.message, code: err.code, details: err.details });
  }
  const e = err as { code?: string; message?: string };
  if (e?.code === 'NOT_FOUND') return res.status(404).json({ error: e.message, code: e.code });
  if (e?.code === 'INVALID_STATE' || e?.code === 'INVALID_CONFIGURATION') return res.status(400).json({ error: e.message, code: e.code });
  return res.status(500).json({ error: e?.message || 'RFQ intake failed.', code: 'ERROR' });
}

/* ---------------- customer picker ---------------- */

rfqIntakeRouter.get('/customers', async (req, res) => {
  try {
    await requireInternalSales(req);
    const prisma = requirePrisma();
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({ customers: await searchIntakeCustomerOptions(prisma, q) });
  } catch (err) {
    send(res, err);
  }
});

/* ---------------- preview (read-only) ---------------- */

rfqIntakeRouter.post('/preview', async (req, res) => {
  try {
    const actor = await requireInternalSales(req);
    res.json(await previewIntake(req.body || {}, actor));
  } catch (err) {
    send(res, err);
  }
});

/* ---------------- commit (person-confirmed) ---------------- */

rfqIntakeRouter.post('/inquiries/:id/commit', async (req, res) => {
  try {
    const actor = await requireInternalSales(req);
    res.status(201).json(await commitIntake(req.params.id, req.body || {}, actor));
  } catch (err) {
    send(res, err);
  }
});
