import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildNotificationEmail, buildQuotationEmail, firstReferenceIn, plainTextToEmailHtml, referenceBadge } from './notificationEmailTemplate';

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

describe('quotation mail', () => {
  const base = {
    subject: 'QUO26-00019 V2 was released to Costing',
    heading: 'QUO26-00019 V2 was released to Costing',
    lead: 'Eng One released it for A & B.',
    todo: 'Price the cables.',
    number: 'QUO26-00019',
    versionNo: 2,
    urgent: true,
    facts: [['Customer', 'A & B <Ltd>'], ['Project', ''], ['Region', null]] as Array<[string, string | null]>,
    cables: Array.from({ length: 12 }, (_, i) => ({ line: i + 1, description: `Cable ${i + 1}`, length: '1,000 m' })),
    cableCount: 12,
    actionUrl: 'https://app.test/q/1',
  };

  it('carries the number, the facts, up to ten cables and one button, escaped, in both parts', () => {
    const mail = buildQuotationEmail(base);
    for (const part of [mail.html, mail.text]) {
      assert.match(part, /QUO26-00019/);
      assert.match(part, /Price the cables\./);
      assert.match(part, /and 2 more/);
      assert.match(part, /Cable 10/);
      assert.doesNotMatch(part, /Cable 11\b/);
      assert.doesNotMatch(part, /Project|Region/, 'an empty fact is left out');
    }
    assert.match(mail.html, /A &amp; B &lt;Ltd&gt;/);
    assert.match(mail.html, />Urgent</);
    assert.equal(mail.html.match(/<a /g)?.length, 1);
    assert.match(mail.text, /Open quotation: https:\/\/app\.test\/q\/1/);
  });

  it('shows a timeline with the total days', () => {
    const mail = buildQuotationEmail({ ...base, urgent: false, cables: [], cableCount: 0, timeline: [{ step: 'Released', who: 'Eng One', when: '1 Dec 2026, 10:00' }], total: '3 days' });
    assert.match(mail.text, /Released: Eng One, 1 Dec 2026, 10:00\nTotal: 3 days/);
    assert.doesNotMatch(mail.html, />Urgent<|Cables \(/);
  });
});
