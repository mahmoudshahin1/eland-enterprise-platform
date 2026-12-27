import { Router, type Response } from 'express';
import { resolveRequestActor, type RequestActor } from './auth';
import { DomainError } from '../platform/errors/domainError';
import { isSystemAdministrator } from '../domain/orgStructure';
import { actorRoleCodes } from './orgStructureRepository';
import {
  createOrgTeam,
  setOrgTeamRegion,
  getOrgMe,
  getOrgStructure,
  linkOrgTeamCustomer,
  listAssignableEngineers,
  removeOrgTeamMember,
  setOrgTeamMember,
  unlinkOrgTeamCustomer,
} from './orgStructureAdminRepository';

export const orgStructureRouter = Router();

async function requireInternal(authorization: string | undefined, res: Response): Promise<RequestActor | null> {
  const actor = await resolveRequestActor(authorization);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  if (actor.userType === 'customer') {
    res.status(403).json({ error: 'Customer users cannot use the organization structure.', code: 'UNAUTHORIZED' });
    return null;
  }
  return actor;
}

async function requireAdmin(authorization: string | undefined, res: Response): Promise<RequestActor | null> {
  const actor = await requireInternal(authorization, res);
  if (!actor) return null;
  if (!isSystemAdministrator(actorRoleCodes(actor))) {
    res.status(403).json({ error: 'Only a system administrator can change the organization structure.', code: 'UNAUTHORIZED' });
    return null;
  }
  return actor;
}

function sendError(res: Response, err: unknown) {
  const e = err as { code?: string; message?: string };
  if (err instanceof DomainError) return res.status(403).json({ error: err.message, code: err.code });
  switch (e.code) {
    case 'NOT_FOUND':
      return res.status(404).json({ error: e.message, code: e.code });
    case 'VALIDATION_FAILED':
      return res.status(422).json({ error: e.message, code: e.code });
    case 'DB_UNAVAILABLE':
      return res.status(503).json({ error: e.message, code: e.code });
    default:
      return res.status(500).json({ error: e.message || 'Organization request failed.', code: e.code || 'INTERNAL' });
  }
}

/** The signed-in user's Technical Office scope (drives the co-worker filter and the supervisor-only controls). */
orgStructureRouter.get('/me', async (req, res) => {
  const actor = await requireInternal(req.headers.authorization, res);
  if (!actor) return;
  try {
    res.json(await getOrgMe(actor));
  } catch (err) {
    sendError(res, err);
  }
});

/** Engineers the signed-in supervisor may assign work to. */
orgStructureRouter.get('/team-engineers', async (req, res) => {
  const actor = await requireInternal(req.headers.authorization, res);
  if (!actor) return;
  try {
    res.json({ engineers: await listAssignableEngineers(actor) });
  } catch (err) {
    sendError(res, err);
  }
});

orgStructureRouter.get('/structure', async (req, res) => {
  const actor = await requireAdmin(req.headers.authorization, res);
  if (!actor) return;
  try {
    res.json(await getOrgStructure());
  } catch (err) {
    sendError(res, err);
  }
});

orgStructureRouter.post('/teams', async (req, res) => {
  const actor = await requireAdmin(req.headers.authorization, res);
  if (!actor) return;
  try {
    res.status(201).json(await createOrgTeam(req.body || {}, actor));
  } catch (err) {
    sendError(res, err);
  }
});

orgStructureRouter.put('/teams/:teamId/region', async (req, res) => {
  const actor = await requireAdmin(req.headers.authorization, res);
  if (!actor) return;
  try {
    await setOrgTeamRegion(req.params.teamId, req.body || {}, actor);
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

orgStructureRouter.put('/teams/:teamId/members', async (req, res) => {
  const actor = await requireAdmin(req.headers.authorization, res);
  if (!actor) return;
  try {
    await setOrgTeamMember(req.params.teamId, req.body || {}, actor);
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

orgStructureRouter.delete('/teams/:teamId/members/:userId', async (req, res) => {
  const actor = await requireAdmin(req.headers.authorization, res);
  if (!actor) return;
  try {
    await removeOrgTeamMember(req.params.teamId, req.params.userId, actor);
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

orgStructureRouter.put('/teams/:teamId/customers', async (req, res) => {
  const actor = await requireAdmin(req.headers.authorization, res);
  if (!actor) return;
  try {
    await linkOrgTeamCustomer(req.params.teamId, String(req.body?.customerId || ''), actor);
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

orgStructureRouter.delete('/teams/:teamId/customers/:customerId', async (req, res) => {
  const actor = await requireAdmin(req.headers.authorization, res);
  if (!actor) return;
  try {
    await unlinkOrgTeamCustomer(req.params.teamId, req.params.customerId, actor);
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});
