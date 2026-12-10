import type { Response } from 'express';

/** Maps the coded errors thrown by the customer cable request services to HTTP responses. */
export function sendCustomerCableError(res: Response, err: unknown) {
  const e = err as { code?: string; message?: string };
  switch (e.code) {
    case 'NOT_FOUND':
      return res.status(404).json({ error: e.message, code: e.code });
    case 'VALIDATION_FAILED':
      return res.status(422).json({ error: e.message, code: e.code });
    case 'UNAUTHORIZED':
      return res.status(403).json({ error: e.message, code: e.code });
    case 'DB_UNAVAILABLE':
      return res.status(503).json({ error: e.message, code: e.code });
    default:
      return res.status(500).json({ error: 'The request could not be completed.', code: 'INTERNAL' });
  }
}
