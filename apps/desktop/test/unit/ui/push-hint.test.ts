// Settings › Devices on a phone or a person's browser (ui/settings/connect-text.ts pushHint): what the Notifications
// row says once notifications are on – a person of the organisation gets the new messages of their chats (the runtime's
// pwa/person-push.ts rule), the owner's phone to-dos and blockers (and replies when it may chat) – and why a browser
// cannot turn them on.
// Owns: these assertions only. Never: the DOM, the browser's push API or the runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ANDROID_APP_NOTIFY, pushHint } from '../../../src/ui/settings/connect-text.ts';
import { inNativeApp, isAndroidApp } from '../../../src/ui/pwa/native.ts';

test('on: a person hears about their chats, the owner\'s phone about to-dos', () => {
  assert.equal(pushHint('on', { person: true, chat: true }), 'New messages in your chats reach this phone');
  assert.equal(pushHint('on', { person: false, chat: true }), 'To-dos, blockers and replies reach this phone');
  assert.equal(pushHint('on', { person: false, chat: false }), 'To-dos and blockers reach this phone');
});

test('a browser that cannot have notifications says why; off and unread say nothing', () => {
  const who = { person: true, chat: true };
  assert.match(pushHint('blocked', who) ?? '', /browser settings/);
  assert.match(pushHint('unsupported', who) ?? '', /cannot show notifications/);
  assert.match(pushHint('unsupported', { ...who, iosTab: true }) ?? '', /Add to Home Screen.*connect again.*Home Screen app/, 'the iPhone app in a Safari tab shows the way');
  assert.equal(pushHint('on', { ...who, iosTab: true }), 'New messages in your chats reach this phone');
  assert.match(pushHint('insecure', who) ?? '', /HTTPS/);
  assert.equal(pushHint('off', who), undefined);
  assert.equal(pushHint(undefined, who), undefined);
});

test('native phone notifications never show iPhone browser instructions', () => {
  const who = { person: true, chat: true };
  for (const ua of ['Mozilla/5.0 (iPhone; CPU iPhone OS 26_0) AutarkIOS/0.3.28', 'Mozilla/5.0 (Linux; Android 16) AutarkAndroid/0.3.28']) {
    assert.equal(inNativeApp(ua), true);
    for (const status of ['unsupported', 'blocked', 'off', undefined] as const) {
      const hint = pushHint(status, { ...who, iosTab: true, nativeApp: inNativeApp(ua), androidApp: isAndroidApp(ua) });
      assert.doesNotMatch(hint ?? '', /Add to Home Screen|browser settings/);
      assert.equal(hint, isAndroidApp(ua) ? ANDROID_APP_NOTIFY : 'Manage notification permission in iPhone Settings for Autark');
    }
  }
  assert.equal(inNativeApp('Mozilla/5.0 (iPhone) Safari/605.1.15'), false);
  assert.match(pushHint('unsupported', { ...who, iosTab: true }) ?? '', /Share › Add to Home Screen/);
});
