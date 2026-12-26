/**
 * Many routes answer a failure with the message of the error. When the error comes from the database or the system that message names tables,
 * columns and paths of the server. This keeps such text in the server's own log and tells the caller in plain words that it failed.
 * One place for every route, so a new route needs nothing of its own.
 */
import type { NextFunction, Request, Response } from 'express';

export const PLAIN_FAILURE = 'Something went wrong on the server. Please try again.';

const INTERNAL_TEXT =
  /Prisma|\binvocation\b|violates [\w -]*constraint|relation "[a-z_]|column "[a-z_]|syntax error at or near|invalid input syntax|Can't reach database server|constraint failed on the|permission denied for (table|schema|relation|database|sequence|function)|value too long for type|password authentication failed|\bE(CONNREFUSED|CONNRESET|NOENT|NOTFOUND|HOSTUNREACH|ACCES|TIMEDOUT|PERM)\b|node_modules|\bat .+\.(ts|js|cjs|mjs):\d+|Cannot read propert(y|ies) of|is not a function|is not iterable|Invalid time value/;

export function isInternalErrorText(value: unknown): boolean {
  return typeof value === 'string' && INTERNAL_TEXT.test(value);
}

export function hideInternalErrorText(req: Request, res: Response, next: NextFunction) {
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    if (res.statusCode >= 400 && body && typeof body === 'object' && !Array.isArray(body)) {
      const answer = body as Record<string, unknown>;
      const leaking = ['error', 'message', 'details', 'detail'].filter((key) => isInternalErrorText(answer[key]));
      if (leaking.length > 0) {
        console.error(`[http] ${req.method} ${req.baseUrl}${req.path} answered ${res.statusCode}`, ...leaking.map((key) => answer[key]));
        const clean: Record<string, unknown> = { ...answer };
        for (const key of leaking) {
          if (key === 'error' || key === 'message') clean[key] = PLAIN_FAILURE;
          else delete clean[key];
        }
        return json(clean);
      }
    }
    return json(body);
  };
  next();
}
