import express, { Router } from 'express';
import { resolveRequestActor } from './auth';
import { readCustomerDocumentFile, writeStoredFile } from './fileStorage';
import { attachmentDisposition } from './attachmentDisposition';
import { mayOpenStoredFile } from './lineAttachmentVisibility';
import { DomainError } from '../platform/errors/domainError';
import { requirePermission } from '../domain/rbacEngine';

export const fileRouter = Router();

fileRouter.post('/', express.raw({ type: '*/*', limit: '10mb' }), async (req, res) => {
  try {
    const actor = await resolveRequestActor(req.headers.authorization);
    requirePermission(actor, 'CUSTOMER', 'PROFILE', 'MANAGE');
    if (actor.userType === 'customer') return res.status(403).json({ error: 'Customer users cannot upload platform files.', code: 'UNAUTHORIZED' });
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const mimeType = String(req.headers['x-file-mime-type'] || req.headers['content-type'] || 'application/octet-stream');
    const fileName = String(req.headers['x-file-name'] || 'upload.bin');
    const ownerCustomerId = typeof req.headers['x-owner-customer-id'] === 'string' ? req.headers['x-owner-customer-id'] : null;
    const stored = await writeStoredFile(actor, { fileName, mimeType, content: body, ownerCustomerId });
    res.status(201).json({ file: stored, url: `/api/files/${stored.id}` });
  } catch (err) {
    if (err instanceof DomainError) return res.status(err.code === 'UNAUTHORIZED' && /sign in/i.test(err.message) ? 401 : err.code === 'NOT_FOUND' ? 404 : 403).json({ error: err.message, code: err.code });
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to store file.', code: 'BAD_REQUEST' });
  }
});

fileRouter.get('/:id', async (req, res) => {
  try {
    const actor = await resolveRequestActor(req.headers.authorization);
    if (!actor.id && !actor.email && !actor.name) return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    if (!(await mayOpenStoredFile(actor, req.params.id))) return res.status(404).json({ error: 'Stored file not found.', code: 'NOT_FOUND' });
    const result = await readCustomerDocumentFile(actor, req.params.id);
    res.setHeader('Content-Type', result.file.mimeType);
    res.setHeader('Content-Length', String(result.content.byteLength));
    res.setHeader('Content-Disposition', attachmentDisposition(result.file.fileName));
    res.send(result.content);
  } catch (err) {
    if (err instanceof DomainError) return res.status(err.code === 'UNAUTHORIZED' ? 403 : err.code === 'NOT_FOUND' ? 404 : 400).json({ error: err.message, code: err.code });
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to read file.', code: 'INTERNAL_ERROR' });
  }
});
