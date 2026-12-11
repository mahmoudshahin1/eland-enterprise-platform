import { Router } from 'express';
import { resolveRequestActor } from './auth';
import { assertCanWriteBomAndRawMaterials } from './rbac';
import { listBomVersions, updateBomVersion } from './bomVersionRepository';
import { DomainError } from '../platform/errors/domainError';

export const bomVersionRouter = Router();

bomVersionRouter.get('/', async (req, res) => {
  try {
    const actor = await resolveRequestActor(req.headers.authorization);
    assertCanWriteBomAndRawMaterials(actor);
    res.json({ versions: await listBomVersions(typeof req.query.materialNumber === 'string' ? req.query.materialNumber : undefined) });
  } catch (err) {
    const e = err as Error & { code?: string; http?: number };
    res.status(err instanceof DomainError && err.code === 'UNAUTHORIZED' ? 403 : e.http || 400).json({ error: e.message, code: e.code || 'BAD_REQUEST' });
  }
});

bomVersionRouter.patch('/:id', async (req, res) => {
  try {
    const actor = await resolveRequestActor(req.headers.authorization);
    assertCanWriteBomAndRawMaterials(actor);
    res.json({ version: await updateBomVersion(actor, { id: req.params.id, ...req.body }) });
  } catch (err) {
    const e = err as Error & { code?: string; http?: number };
    const status = e.code === 'NOT_FOUND' ? 404 : e.code === 'INVALID_STATE' ? 409 : e.http || 400;
    res.status(status).json({ error: e.message, code: e.code || 'BAD_REQUEST' });
  }
});
