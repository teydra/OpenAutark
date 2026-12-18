// The page's link inside the phone apps (identity-sync P8; ui/pwa/phone-link.ts): the Android app ("AutarkAndroid/") and the
// native iPhone app ("AutarkIOS/", apps/ios since 02.12.2026) hold the channel themselves, so their page's RPC socket is the port's
// frames (NativeLinkSocket) and it has no HTTP route of its own (onPhoneLink); Safari or Chrome keep their own socket.
// Owns: these assertions. Never: a port or a network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { NativeLinkSocket, onPhoneLink, phoneFrame, phoneSocket } from '../../../src/ui/pwa/phone-link.ts';

/** Runs `body` with `agent` as navigator.userAgent. */
function asAgent(agent: string, body: () => void): void {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: agent }, configurable: true, writable: true });
  try { body(); } finally {
    if (before) Object.defineProperty(globalThis, 'navigator', before); else delete (globalThis as { navigator?: unknown }).navigator;
  }
}

const IOS_APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 AutarkIOS/0.1.0 (iOS 18.1; iPhone17,1)';
const ANDROID_APP = 'Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile Safari/537.36 AutarkAndroid/0.3.28';
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

test('the native iPhone app and the Android app take the link through their port; a browser keeps its own socket', () => {
  for (const agent of [IOS_APP, ANDROID_APP]) {
    asAgent(agent, () => {
      const socket = phoneSocket();
      assert.ok(socket instanceof NativeLinkSocket, agent);
      socket.close();
      assert.equal(onPhoneLink(), true, 'no HTTP route of its own: files and media come over the link');
    });
  }
  asAgent(SAFARI, () => {
    assert.equal(phoneSocket(), undefined);
    assert.equal(onPhoneLink(), false);
  });
});

test("an app frame: the shell that kept it gives its address; a refusal, no app and another frame's answer do not", async () => {
  const sent: unknown[] = [];
  const port = { postMessage: (text: string) => { sent.push(JSON.parse(text)); }, close: () => undefined, onmessage: null as ((event: { data: string }) => void) | null };
  const answer = (key: string, ok: boolean) => port.onmessage!({ data: JSON.stringify({ t: 'frame', key, ok }) });
  const before = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { value: { href: 'https://phone.local/#/chat/1' }, configurable: true });
  resetNativePort();
  adoptPort(port as unknown as MessagePort);
  try {
    const kept = phoneFrame('m1-0', '<p>', 'csp');
    assert.deepEqual(sent.at(-1), { t: 'frame', key: 'm1-0', html: '<p>', policy: 'csp' });
    answer('m9-0', false);
    answer('m1-0', true);
    assert.equal(await kept, 'https://phone.local/sandbox/frame/m1-0');
    const refused = phoneFrame('m1-1', '<p>', 'csp');
    answer('m1-1', false);
    await assert.rejects(refused, /did not take the frame/);
    resetNativePort();
    await assert.rejects(phoneFrame('m1-2', '<p>', 'csp'), /did not take the frame/, 'no app: at once');
  } finally {
    resetNativePort();
    if (before) Object.defineProperty(globalThis, 'location', before); else delete (globalThis as { location?: unknown }).location;
  }
});
