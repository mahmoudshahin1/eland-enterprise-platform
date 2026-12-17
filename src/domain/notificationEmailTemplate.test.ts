import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildNotificationEmail, firstReferenceIn, plainTextToEmailHtml, referenceBadge } from './notificationEmailTemplate';

describe('notification e-mail template', () => {
  it('html_escapesUserText', () => {
    const mail = buildNotificationEmail({ subject: 'New <b>cable</b> request', lines: ['Customer: A & B "Ltd"'], actionUrl: 'https://x.test/a?b=1&c=2' });
    assert.doesNotMatch(mail.html, /<b>cable<\/b>/);
    assert.match(mail.html, /A &amp; B &quot;Ltd&quot;/);
    assert.match(mail.html, /href="https:\/\/x\.test\/a\?b=1&amp;c=2"/);
  });

  it('tcrReference_getsCableRequestBadge', () => {
    assert.equal(referenceBadge('TCR-2026-000001'), 'Cable request');
    assert.equal(referenceBadge('SO26-00001'), 'Sales Order');
    assert.equal(referenceBadge('QUO26-00004'), 'Quotation');
    assert.equal(referenceBadge('INQ-26-11-000023'), 'Inquiry');
    assert.equal(referenceBadge(''), null);
    const mail = buildNotificationEmail({ subject: 's', lines: ['x'], reference: 'TCR-2026-000001' });
    assert.match(mail.html, /Cable request · TCR-2026-000001/);
  });

  it('text_containsNextAction', () => {
    const mail = buildNotificationEmail({
      subject: 'Your cable TCR-2026-000001 is created as material 19009001',
      greetingName: 'David',
      lines: ['Your cable TCR-2026-000001 is created as material 19009001 — you can calculate it now.', 'Next step: add it to your inquiry.'],
      actionUrl: 'https://app.test/customer/inquiries/1',
    });
    assert.match(mail.text, /^Hello David,/);
    assert.match(mail.text, /Next step: add it to your inquiry\./);
    assert.match(mail.text, /Open: https:\/\/app\.test\/customer\/inquiries\/1/);
    assert.match(mail.text, /— Energya Connect \(automatic message\)$/);
  });

  it('finds the document reference of a plain mail and badges it', () => {
    assert.equal(firstReferenceIn('Sales Order SO26-00012 confirmed — INQ-26-11-000023'), 'SO26-00012');
    assert.match(plainTextToEmailHtml('Quotation QUO26-00004 accepted', 'Line one\nNext step: review.'), /Quotation · QUO26-00004/);
  });

  it('badges a Sales quotation number as Quotation and a customer inquiry number as Inquiry (item 6)', () => {
    assert.equal(referenceBadge('QUO26-00019'), 'Quotation');
    assert.equal(referenceBadge('QUO26-00019-V2'), 'Quotation');
    assert.equal(referenceBadge('INQ26-01489'), 'Inquiry');
    assert.equal(referenceBadge('INQ-26-11-000023'), 'Inquiry');
    assert.equal(firstReferenceIn('Your quotation QUO26-00019 · V2 was returned'), 'QUO26-00019');
    assert.equal(firstReferenceIn('Inquiry INQ26-01489 submitted'), 'INQ26-01489');
  });
});
