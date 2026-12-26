import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { PLAIN_FAILURE, hideInternalErrorText, isInternalErrorText } from './errorDetailGuard';
import { answerUnhandledError, bodyLimitFor, createBodyReader, PAGE_BODY, SMALL_BODY, WORKBOOK_BODY } from './requestBody';

describe('What a failed request tells the caller', () => {
  let server: http.Server;
  let base = '';
  const logged: unknown[] = [];
  const log = console.error;
  before(async () => {
    console.error = (...args: unknown[]) => void logged.push(args);
    const app = express();
    app.use(hideInternalErrorText);
    app.use(createBodyReader((authorization) => (authorization ? { id: 'u', userType: 'customer' } : {})));
    const answers: Record<string, [number, object]> = {
      database: [500, { error: 'Invalid `prisma.commercialInquiry.findMany()` invocation:\n\nInvalid value for argument `status`.', details: 'at /app/server.ts:12', code: 'X' }],
      ordinary: [409, { error: 'This quotation already has a Sales owner.', code: 'CONFLICT' }],
      fine: [200, { error: 'Invalid `prisma.x()` invocation' }],
    };
    app.get('/:name', (req, res) => res.status(answers[req.params.name][0]).json(answers[req.params.name][1]));
    app.get('/throws/now', () => { throw new Error('column "secret" does not exist'); });
    app.post('/body', (req, res) => res.json({ length: JSON.stringify(req.body).length }));
    app.use(answerUnhandledError);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    console.error = log;
    await new Promise((resolve) => server.close(resolve));
  });
  const get = async (path: string) => { const res = await fetch(base + path); return { status: res.status, body: await res.json() as Record<string, unknown> }; };

  it('a database message stays in the log', async () => {
    assert.deepEqual(await get('/database'), { status: 500, body: { error: PLAIN_FAILURE, code: 'X' } });
    assert.match(JSON.stringify(logged), /findMany/);
  });
  it('a message written for people is passed on, and an answer that did not fail is not looked at', async () => {
    assert.deepEqual((await get('/ordinary')).body, { error: 'This quotation already has a Sales owner.', code: 'CONFLICT' });
    assert.match(String((await get('/fine')).body.error), /prisma/);
  });
  it('an error nobody caught is answered without its text', async () => {
    assert.deepEqual(await get('/throws/now'), { status: 500, body: { error: PLAIN_FAILURE, code: 'INTERNAL_ERROR' } });
  });
  it('knows the texts of the database and the system', () => {
    for (const text of ['PrismaClientKnownRequestError', 'duplicate key value violates unique constraint "x"', "ENOENT: no such file or directory, open '/app/x'", "Cannot read properties of undefined (reading 'id')", "Can't reach database server at `10.0.0.5:5432`", 'Foreign key constraint failed on the field: `x`', 'permission denied for table users', 'getaddrinfo ENOTFOUND db']) assert.equal(isInternalErrorText(text), true, text);
    for (const text of ['Cable 10009487 not found.', 'Choose a column before you save.', 'The relation between the two cables is not known.', 'The column "Price" is missing in the file.']) assert.equal(isInternalErrorText(text), false, text);
  });

  const post = (size: number, signedIn: boolean) =>
    fetch(`${base}/body`, { method: 'POST', headers: { 'content-type': 'application/json', ...(signedIn ? { authorization: 'Bearer x' } : {}) }, body: JSON.stringify({ a: 'x'.repeat(size) }) });
  it('a large body is not read without a session', async () => {
    assert.equal((await post(1000, false)).status, 200);
    const refused = await post(400_000, false);
    assert.equal(refused.status, 413);
    assert.deepEqual(await refused.json(), { error: 'The file or form is larger than this page accepts.', code: 'TOO_LARGE' });
    assert.equal((await post(400_000, true)).status, 200);
  });
  it('only the pages that take workbooks take the largest, and only from staff', () => {
    const staff = { id: 'u', userType: 'internal' };
    assert.equal(bodyLimitFor('/api/quotation-flow/quotations/1/files', staff), WORKBOOK_BODY);
    assert.equal(bodyLimitFor('/api/crm/leads', staff), PAGE_BODY);
    assert.equal(bodyLimitFor('/api/master/imports/preview', { id: 'c', userType: 'customer' }), PAGE_BODY);
    assert.equal(bodyLimitFor('/api/master/imports/preview', {}), SMALL_BODY);
  });
  it('a body that is not JSON is a plain 400', async () => {
    const res = await fetch(`${base}/body`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{not json' });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'The request could not be read.', code: 'BAD_REQUEST' });
  });
});
