import { Router } from 'express';
import { resolveRequestActor } from './auth';
import { readStoredFile } from './fileStorage';
import { DomainError } from '../platform/errors/domainError';

export const fileRouter = Router();

fileRouter.get('/:id', async (req, res) => {
  try {
    const actor = await resolveRequestActor(req.headers.authorization);
    if (!actor.id && !actor.email && !actor.name) return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    const result = await readStoredFile(actor, req.params.id);
    res.setHeader('Content-Type', result.file.mimeType);
    res.setHeader('Content-Length', String(result.content.byteLength));
    res.setHeader('Content-Disposition', `inline; filename="${result.file.fileName.replace(/["\r\n]/g, '_')}"`);
    res.send(result.content);
  } catch (err) {
    if (err instanceof DomainError) return res.status(err.code === 'UNAUTHORIZED' ? 403 : err.code === 'NOT_FOUND' ? 404 : 400).json({ error: err.message, code: err.code });
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to read file.', code: 'INTERNAL_ERROR' });
  }
});
