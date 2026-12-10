import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_NOTIFICATION_EMAIL_RECIPIENTS, notificationCopyAddresses, resolveNotificationEmailRecipients } from './notificationRecipients';

describe('notification e-mail recipients (rc7: intended recipients only)', () => {
  it('has no fixed team list', () => {
    assert.deepEqual([...DEFAULT_NOTIFICATION_EMAIL_RECIPIENTS], []);
    assert.deepEqual(resolveNotificationEmailRecipients({}), []);
  });

  it('sends to the event audience only', () => {
    assert.deepEqual(resolveNotificationEmailRecipients({}, ['eng@x.com', 'ENG@x.com', 'lead@x.com']), ['eng@x.com', 'lead@x.com']);
  });

  it('adds the optional monitoring copy after the audience', () => {
    assert.deepEqual(resolveNotificationEmailRecipients({ NOTIFICATION_EMAIL_CC: 'audit@x.com' }, ['eng@x.com']), ['eng@x.com', 'audit@x.com']);
    assert.deepEqual(notificationCopyAddresses({ NOTIFICATION_EMAIL_RECIPIENTS: 'a@x.com, b@x.com' }), ['a@x.com', 'b@x.com']);
  });

  it('drops invalid addresses', () => {
    assert.deepEqual(resolveNotificationEmailRecipients({ NOTIFICATION_EMAIL_CC: 'ok@x.com,not-an-address,also bad@x' }), ['ok@x.com']);
  });
});
