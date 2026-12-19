import { Router, type Response } from 'express';
import { resolveRequestActor, type RequestActor } from './auth';
import { prismaStaffCustomerMessageDeps as deps } from './customerCableRequestRepository';
import { listCustomerCableRequests, listCustomerMessages, postCustomerMessage } from './customerCableRequestService';
import { sendCustomerCableError } from './customerCableRequestErrors';
import { customerScopeGateDenial } from './customerScope';

/** Customer-only tracker of the signed-in customer's custom cable requests (TCRs) and their message thread. */
export const customerCableRequestRouter = Router();

async function requireCustomer(authorization: string | undefined, res: Response): Promise<RequestActor | null> {
  const actor = await resolveRequestActor(authorization);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  if (actor.userType !== 'customer') {
    res.status(403).json({ error: 'Custom cable request tracking is available to customer users only.', code: 'UNAUTHORIZED' });
    return null;
  }
  // P4: no or several companies is a 403, not an empty list.
  const denied = await customerScopeGateDenial(actor);
  if (denied) {
    res.status(403).json({ error: denied.message, code: denied.code });
    return null;
  }
  return actor;
}

customerCableRequestRouter.get('/', async (req, res) => {
  const actor = await requireCustomer(req.headers.authorization, res);
  if (!actor) return;
  try {
    res.json({ requests: await listCustomerCableRequests(actor, deps) });
  } catch (err) {
    sendCustomerCableError(res, err);
  }
});

customerCableRequestRouter.get('/:id/messages', async (req, res) => {
  const actor = await requireCustomer(req.headers.authorization, res);
  if (!actor) return;
  try {
    res.json({ messages: await listCustomerMessages(actor, req.params.id, deps) });
  } catch (err) {
    sendCustomerCableError(res, err);
  }
});

customerCableRequestRouter.post('/:id/messages', async (req, res) => {
  const actor = await requireCustomer(req.headers.authorization, res);
  if (!actor) return;
  try {
    res.status(201).json({ message: await postCustomerMessage(actor, req.params.id, req.body?.body, deps) });
  } catch (err) {
    sendCustomerCableError(res, err);
  }
});
