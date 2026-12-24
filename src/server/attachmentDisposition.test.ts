import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateHeaderValue } from 'node:http';
import { attachmentDisposition } from './attachmentDisposition';

test('a plain name keeps the simple header; any other name is still a header Node accepts', () => {
  assert.equal(attachmentDisposition('10009487 datasheet.pdf'), 'attachment; filename="10009487 datasheet.pdf"');
  assert.equal(attachmentDisposition('a"b\r\n.pdf'), 'attachment; filename="ab.pdf"');
  const arabic = attachmentDisposition('10009487 نشرة.pdf');
  assert.equal(arabic, `attachment; filename="10009487 ____.pdf"; filename*=UTF-8''${encodeURIComponent('10009487 نشرة.pdf')}`);
  assert.doesNotThrow(() => validateHeaderValue('Content-Disposition', arabic));
});
