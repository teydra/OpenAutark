// "Beta versions" (Settings › About): the page's side of the phone app's copy (src/ui/lib/beta.ts) – the value goes to the
// app when its port comes and at every change, never from a page that may not set the owner's settings, and the switch
// shows only after an app said that it follows it. The updaters' side: test/unit/main/beta-channel.test.ts and
// apps/android/test/UpdateReleaseTest.java. Owns: these assertions. Never: a real app.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Settings } from '../../../src/shared/model/system.ts';
import { appFollowsBeta, showsBetaSwitch, watchBetaVersions } from '../../../src/ui/lib/beta.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { settings } from '../../../src/ui/lib/store.ts';
import { adoptPort, onNative, resetNativePort, sendNative } from '../../../src/ui/pwa/native-port.ts';
import { SECTIONS } from '../../../src/ui/settings/sections.ts';

const open: MessagePort[] = [];
let stop = (): void => {};
afterEach(() => {
  stop(); resetNativePort(); for (const port of open.splice(0)) port.close();
  settings.value = null; session.value = null; appFollowsBeta.value = false;
});

const prefs = (betaVersions?: boolean) => { settings.value = { preferences: { betaVersions } } as unknown as Settings; };
const as = (kind: 'owner' | 'member') => { session.value = { kind, allowedMethods: [] } as unknown as typeof session.value; };

/** An Android app at the other end of the port; `messages` settles after everything sent so far arrived and was answered: a last message goes there and back behind it, however slow the machine is (25.12.2026: 30 ms were too short on a busy one). */
function app(answers: boolean) {
  const { port1, port2 } = new MessageChannel();
  open.push(port2);
  const got: unknown[] = [];
  port2.onmessage = (event: MessageEvent) => {
    const msg = JSON.parse(event.data as string) as { t: string; on?: boolean };
    if (msg.t === 'settled') port2.postMessage(event.data);
    if (msg.t !== 'beta') return;
    got.push(msg.on);
    if (answers) port2.postMessage(JSON.stringify({ t: 'beta', on: msg.on }));
  };
  adoptPort(port1);
  return () => new Promise<unknown[]>((resolve) => {
    const off = onNative('settled', () => { off(); resolve(got); });
    sendNative({ t: 'settled' });
  });
}

test('the app gets the value with its port and at every change, and its answer shows the switch', async () => {
  as('owner');
  prefs();
  stop = watchBetaVersions();
  assert.equal(showsBetaSwitch(), false, 'no app said that it follows the switch');
  const messages = app(true);
  assert.deepEqual(await messages(), [false], 'never set is off');
  assert.equal(showsBetaSwitch(), true);
  prefs(true);
  assert.deepEqual(await messages(), [false, true]);
  prefs(false);
  assert.deepEqual(await messages(), [false, true, false]);
});

test('an app that never answers (older, or the iPhone app) shows no switch', async () => {
  as('owner');
  prefs(true);
  stop = watchBetaVersions();
  assert.deepEqual(await app(false)(), [true]);
  assert.equal(showsBetaSwitch(), false);
});

test('a member of someone else\'s company neither speaks for the owner nor sees the switch', async () => {
  as('member');
  prefs(true);
  stop = watchBetaVersions();
  assert.deepEqual(await app(true)(), []);
  appFollowsBeta.value = true;
  assert.equal(showsBetaSwitch(), false);
});

test('Settings search finds the switch under About', () => {
  assert.ok(SECTIONS.find((section) => section.id === 'about')?.keywords.includes('beta'));
});
