import { Router } from 'express';
import { DomainError } from '../platform/errors/domainError';
import {
  assertNotEavTransactionStore,
  inquiryManifestAsMetadata,
  mergeFieldMetadata,
  projectMetadataForActor,
  toPlatformMergeInput,
} from '../platform/metadata/metadataService';
import { resolveRequestActor } from './auth';
import { listPlatformFieldDefinitions, upsertPlatformFieldDefinition } from './platformConfigurationRepository';
import { assertCanManagePlatformMetadata } from './rbac';

export const v2PlatformRouter = Router();

async function actorFromRequest(req: { headers: { authorization?: string } }) {
  return resolveRequestActor(req.headers.authorization);
}

async function requireAuth(
  req: { headers: { authorization?: string } },
  res: { status: (n: number) => { json: (b: unknown) => unknown } }
) {
  const actor = await actorFromRequest(req);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  return actor;
}

function handleErr(err: unknown, res: { status: (n: number) => { json: (b: unknown) => unknown } }) {
  if (err instanceof DomainError) {
    const status =
      err.code === 'UNAUTHORIZED' && /sign in/i.test(err.message)
        ? 401
        : err.code === 'UNAUTHORIZED'
          ? 403
          : err.code === 'NOT_FOUND'
            ? 404
            : err.code === 'VALIDATION_FAILED'
              ? 400
              : 403;
    return res.status(status).json({ error: err.message, code: err.code });
  }
  const e = err as Error & { code?: string; http?: number };
  if (e.http === 401 || e.code === 'UNAUTHORIZED') {
    return res.status(401).json({ error: e.message, code: 'UNAUTHORIZED' });
  }
  return res.status(e.http || 400).json({ error: e.message, code: e.code || 'BAD_REQUEST' });
}

v2PlatformRouter.get('/metadata/fields', async (req, res) => {
  const actor = await requireAuth(req, res);
  if (!actor) return;
  try {
    const entity = typeof req.query.entity === 'string' ? req.query.entity : undefined;
    const dbRows = await listPlatformFieldDefinitions(entity);
    const manifest = inquiryManifestAsMetadata().filter(
      (f) => !entity || f.entityCode === entity
    );
    const fields = projectMetadataForActor(
      mergeFieldMetadata(manifest, toPlatformMergeInput(dbRows)),
      actor
    );
    res.json({
      fields,
      eav: assertNotEavTransactionStore(),
      sourceOfTruth: 'PlatformFieldDefinition overlays CODE_MANIFEST for inquiry fields',
    });
  } catch (err) {
    handleErr(err, res);
  }
});

v2PlatformRouter.post('/metadata/fields', async (req, res) => {
  const actor = await requireAuth(req, res);
  if (!actor) return;
  try {
    assertCanManagePlatformMetadata(actor);
    const field = await upsertPlatformFieldDefinition(req.body || {}, actor);
    res.json({ field });
  } catch (err) {
    handleErr(err, res);
  }
});
