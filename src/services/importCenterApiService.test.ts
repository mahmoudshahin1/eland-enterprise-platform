import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { ImportCenterApiError, executeBatch, getIssues, uploadFile } from './importCenterApiService';

class FakeXhr {
  static last: FakeXhr;
  method = '';
  url = '';
  headers: Record<string, string> = {};
  sent: unknown = undefined;
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  status = 200;
  responseText = '{}';
  constructor() {
    FakeXhr.last = this;
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  send(body: unknown) {
    this.sent = body;
  }
}

const g = globalThis as unknown as { XMLHttpRequest?: unknown; fetch?: unknown };
const realFetch = g.fetch;
afterEach(() => {
  delete g.XMLHttpRequest;
  g.fetch = realFetch;
});

describe('importCenterApiService', () => {
  it('uploadFile sends the File itself as an octet-stream body and reports progress', async () => {
    g.XMLHttpRequest = FakeXhr;
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'C2 data.xlsx');
    const seen: number[] = [];
    const p = uploadFile('tok', 'b1', file, (n) => seen.push(n));
    const x = FakeXhr.last;
    assert.equal(x.method, 'PUT');
    assert.equal(x.url, '/api/import-center/batches/b1/files?name=C2%20data.xlsx');
    assert.equal(x.headers['Content-Type'], 'application/octet-stream');
    assert.equal(x.headers.Authorization, 'Bearer tok');
    assert.equal(x.sent, file, 'the File object is sent directly: no FileReader, no base64, no FormData copy');
    x.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
    x.upload.onprogress?.({ lengthComputable: true, loaded: 4, total: 4 });
    x.responseText = JSON.stringify({ file: { id: 'f', fileName: 'C2 data.xlsx', sha256: 'a'.repeat(64), sizeBytes: 4 }, discovery: [], duplicates: [] });
    x.onload?.();
    const result = await p;
    assert.deepEqual(seen.slice(0, 2), [25, 100]);
    assert.equal(result.file.sizeBytes, 4);
  });

  it('uploadFile rejects with the server error code', async () => {
    g.XMLHttpRequest = FakeXhr;
    const p = uploadFile('tok', 'b1', new File(['x'], 'a.xlsx'), () => undefined);
    const x = FakeXhr.last;
    x.status = 409;
    x.responseText = JSON.stringify({ error: 'This exact file is already attached to this batch.', code: 'FILE_ALREADY_IN_BATCH' });
    x.onload?.();
    await assert.rejects(p, (e: unknown) => e instanceof ImportCenterApiError && e.status === 409 && e.code === 'FILE_ALREADY_IN_BATCH');
  });

  it('execute sends approvedBatchNumber and workbookSha256', async () => {
    let captured: { url: string; init: RequestInit } | null = null;
    g.fetch = async (url: string, init: RequestInit) => {
      captured = { url, init };
      return new Response(JSON.stringify({ jobId: 'j1' }), { status: 202, headers: { 'content-type': 'application/json' } });
    };
    const r = await executeBatch('tok', 'b1', { approvedBatchNumber: 'IC-1', workbookSha256: 'f'.repeat(64) });
    assert.equal(r.jobId, 'j1');
    assert.equal(captured!.url, '/api/import-center/batches/b1/execute');
    assert.equal(captured!.init.method, 'POST');
    assert.deepEqual(JSON.parse(captured!.init.body as string), { approvedBatchNumber: 'IC-1', workbookSha256: 'f'.repeat(64) });
    assert.equal((captured!.init.headers as Record<string, string>).Authorization, 'Bearer tok');
  });

  it('getIssues builds a server-paged query and skips empty filters', async () => {
    let url = '';
    g.fetch = async (u: string) => {
      url = u;
      return new Response(JSON.stringify({ issues: [], total: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    await getIssues('tok', 'b1', { page: 3, pageSize: 50, severity: 'ERROR', code: '', sheetId: undefined });
    assert.equal(url, '/api/import-center/batches/b1/issues?page=3&pageSize=50&severity=ERROR');
  });

  it('maps a 403 JSON error to ImportCenterApiError with status and code', async () => {
    g.fetch = async () => new Response(JSON.stringify({ error: 'Not allowed', code: 'UNAUTHORIZED' }), { status: 403, headers: { 'content-type': 'application/json' } });
    await assert.rejects(getIssues('tok', 'b1'), (e: unknown) => e instanceof ImportCenterApiError && e.status === 403 && e.code === 'UNAUTHORIZED');
  });
});
