/**
 * How much a request may send, decided before its body is read. A JSON body is read in one go on the server's only thread, so one very large
 * request holds everybody else up: nobody sends a large one without a session, and only the pages that take workbooks take the largest.
 */
import express, { type NextFunction, type Request, type Response } from 'express';
import { actorFromAuthorizationHeader, type RequestActor } from './auth';

/** Sign-in, a new password, the mail bridge: small forms. */
export const SMALL_BODY = '256kb';
/** A page of the app, with one file of up to 10 MB in it (a file travels as base64, a third larger than it is). */
export const PAGE_BODY = '15mb';
/** Workbooks of up to 50 MB, and several cable files at once. The importers keep their own limits. */
export const WORKBOOK_BODY = '70mb';

const WORKBOOK_PATHS = /^\/api\/(master|market-prices|import-center|cable-library|cable-versions|rfq-intake|quotation-flow|custom-cable-requests\/library|commercial-pricing|costing|admin)(\/|$)/i;

export function bodyLimitFor(path: string, caller: Pick<RequestActor, 'id' | 'userType'>): string {
  if (!caller.id) return SMALL_BODY;
  return caller.userType === 'internal' && WORKBOOK_PATHS.test(path) ? WORKBOOK_BODY : PAGE_BODY;
}

export function createBodyReader(readCaller: (authorization?: string) => RequestActor = actorFromAuthorizationHeader) {
  const readers = Object.fromEntries([SMALL_BODY, PAGE_BODY, WORKBOOK_BODY].map((limit) => [limit, express.json({ limit })]));
  return (req: Request, res: Response, next: NextFunction) => {
    // Only the signature is looked at here (no database): the session itself is checked by the access gate that follows.
    readers[bodyLimitFor(req.path, readCaller(req.headers.authorization))](req, res, next);
  };
}

/** Somebody whose session has ended sends a large form with the small limit of a stranger: they are told to sign in, not that the form is too large. */
const callerIsKnown = (req: Request) => !req.headers.authorization || Boolean(actorFromAuthorizationHeader(req.headers.authorization).id);

/** The last stop of a request that failed on the way: a plain answer, never a stack or a path of the server. */
export function answerUnhandledError(err: Error & { status?: number; type?: string }, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.too.large' && !callerIsKnown(req)) {
    return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
  }
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'The file or form is larger than this page accepts.', code: 'TOO_LARGE' });
  if (err.status && err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'The request could not be read.', code: 'BAD_REQUEST' });
  console.error(`[http] ${req.method} ${req.path} failed`, err);
  return res.status(500).json({ error: 'Something went wrong on the server. Please try again.', code: 'INTERNAL_ERROR' });
}
