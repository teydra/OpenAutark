// 23.12.2026: the address '#/chat/<id>?call=1' opens the chat; its call starts only when the Android app says that it opened
// this chat's call itself (src/ui/calls/accepted-call.ts openedCallLeft), and only as long as the app's bubble waits for it. The
// app's port is a MessageChannel. bubble-call-page-start.test.ts holds what a page that has only just started does with it.
// Owns: these assertions. Never: renders or starts audio (test/ui/calls-window.test.mjs takes the address in a window).

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { openedCallLeft } from '../../../src/ui/calls/accepted-call.ts';
import { callLink, callRequest, takeCallRoute } from '../../../src/ui/lib/router.ts';
import { adoptPort, onNative, resetNativePort, sendNative } from '../../../src/ui/pwa/native-port.ts';

const open: MessagePort[] = [];
afterEach(() => { resetNativePort(); for (const port of open.splice(0)) port.close(); callLink.value = null; callRequest.value = null; });

/** An app that opened the call of `chat` ('' none) and says so once, with the ms its bubble still waits (`wait`); null: no flag, no answer. */
function app(chat: string | null, wait?: number): { asked: number } {
  const channel = new MessageChannel();
  const seen = { asked: 0 };
  let left = chat;
  open.push(channel.port2);
  channel.port2.onmessage = (event: MessageEvent) => {
    if (JSON.parse(event.data as string).t !== 'call.opened') return;
    seen.asked++;
    if (left === null) return;
    channel.port2.postMessage(JSON.stringify({ t: 'call.opened', chat: left, ...(left && wait !== undefined ? { left: wait } : {}) }));
    left = '';
  };
  adoptPort(channel.port1);
  channel.port2.postMessage(JSON.stringify({ t: 'status', connected: true, callPc: true, ...(chat === null ? {} : { callOpened: true }) }));
  return seen;
}

test('the address notes the chat and loses its query; it asks for no call by itself', () => {
  const was = { history: globalThis.history };
  const seen: string[] = [];
  Object.assign(globalThis, { history: { state: null, replaceState: (_state: unknown, _title: string, url: string) => { seen.push(url); } } });
  try { takeCallRoute('#/chat/ch_1?call=1'); } finally { Object.assign(globalThis, was); }
  assert.equal(callRequest.value, null, 'no call yet');
  assert.deepEqual(callLink.value, { conversationId: 'ch_1' });
  assert.deepEqual(seen, ['#/chat/ch_1']);
});

test('a browser, a PC window or the iPhone app: never a call, at once', async () => {
  const at = Date.now();
  assert.equal(await openedCallLeft('ch_1', 5000, false), 0);
  assert.ok(Date.now() - at < 1000);
  const phone = app('ch_1');
  assert.equal(await openedCallLeft('ch_1', 5000, false), 0, 'not even with a port');
  assert.equal(phone.asked, 0);
});

test('the Android app opened this chat\'s call: it starts, once', async () => {
  app('ch_1');
  assert.ok(await openedCallLeft('ch_1', 2000, true) > 0);
  assert.equal(await openedCallLeft('ch_1', 2000, true), 0, 'the same address again');
});

test('7.1.28: the call may start as long as the app\'s bubble waits for it, never longer than the page itself would', async () => {
  for (const [wait, most, least] of [[700, 700, 700], [0, 0, 0], [60_000, 2000, 1000], [undefined, 2000, 1000]] as const) {
    resetNativePort();
    app('ch_1', wait);
    const left = await openedCallLeft('ch_1', 2000, true);
    assert.ok(left <= most && left >= least, `${wait}: ${left}`);
  }
});

test('the Android app opened no call, or another chat\'s: no call', async () => {
  app('');
  assert.equal(await openedCallLeft('ch_1', 2000, true), 0);
  resetNativePort();
  app('ch_2', 1000);
  assert.equal(await openedCallLeft('ch_1', 2000, true), 0);
});

test('the port comes after the address (a cold start): the call still starts', async () => {
  const answer = openedCallLeft('ch_1', 2000, true);
  setTimeout(() => app('ch_1'), 30);
  assert.ok(await answer > 0);
});

test('without callOpened in its status the bubble\'s call starts', async () => {
  const phone = app(null);
  assert.ok(await openedCallLeft('ch_1', 2000, true) > 0);
  assert.ok(phone.asked <= 1);
});

test('an Android app that says nothing at all: no call', async () => {
  assert.equal(await openedCallLeft('ch_1', 60, true), 0);
});

test('nothing of the question stays behind', async () => {
  app('ch_1');
  assert.ok(await openedCallLeft('ch_1', 2000, true) > 0);
  let later = 0;
  const off = onNative('call.opened', () => { later++; });
  const phone = app('');
  assert.equal(phone.asked, 0, 'a new port asks nothing for an address that is done');
  sendNative({ t: 'call.opened' });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual([phone.asked, later], [1, 1]);
  off();
});
