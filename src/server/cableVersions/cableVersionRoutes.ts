/**
 * Cable version routes (R13-10A), mounted under /api/cable-versions. READ ONLY: a cable version is opened by the database when a cable's
 * design or weight changes and is never edited or deleted, so there is no write route here (a test lists the router's methods).
 *
 *   GET /:materialNumber                    every version of the cable, newest first (who, when, why, BOM version, design, quotations using it)
 *   GET /:materialNumber/compare?from=&to=  what differs between two versions
 *
 * Internal users who may view the Cable Master only; customers never see versions.
 */
import { Router, type Request, type Response } from 'express';
import { resolveRequestActor } from '../auth';
import { sendHttpError } from '../httpErrorMapper';
import { issue } from '../../platform/errors/domainError';
import { assertCanViewMasterDataCatalog } from '../rbac';
import { compareCableVersions, listCableVersions } from './cableVersionService';

export const cableVersionRouter = Router();

async function internalViewer(req: Request) {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email && !actor.name) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', 'Cable versions are internal.');
  assertCanViewMasterDataCatalog(actor, 'CABLES');
  return actor;
}

function fail(res: Response, err: unknown) {
  return sendHttpError(res, err, { fallbackMessage: 'The cable version request failed.', authenticated: true });
}

cableVersionRouter.get('/:materialNumber', async (req, res) => {
  try {
    await internalViewer(req);
    res.json({ materialNumber: req.params.materialNumber, versions: await listCableVersions(req.params.materialNumber) });
  } catch (err) {
    fail(res, err);
  }
});

cableVersionRouter.get('/:materialNumber/compare', async (req, res) => {
  try {
    await internalViewer(req);
    res.json(await compareCableVersions(req.params.materialNumber, Number(req.query.from), Number(req.query.to)));
  } catch (err) {
    fail(res, err);
  }
});
