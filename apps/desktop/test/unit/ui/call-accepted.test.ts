// Calls rebuilt (REVIEW 07.12.2026 U-1): the accept address opens the microphone only when the Android app confirms it
// accepted that very call (src/ui/calls/accepted-call.ts) and the call still rings. The app's port is a MessageChannel.
// Owns: these assertions. Never: renders or starts audio (test/ui/calls-window.test.mjs takes the address in a window).

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import { takeRing, appAccepted, mayAnswer, stillRinging, type RingFacts } from '../../../src/ui/calls/accepted-call.ts';
import { RING_MS, type LiveCall } from '../../../src/shared/model/call.ts';
import { ringingHere } from '../../../src/ui/chat/call/call-notices.ts';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';

const open: MessagePort[] = [];
afterEach(() => { resetNativePort(); for (const port of open.splice(0)) port.close(); });

/** An app whose Accept was tapped for `accepted` ('' none); null: an older app that does not answer. */
function app(accepted: string | null): void {
  const channel = new MessageChannel();
  open.push(channel.port2);
  channel.port2.onmessage = (event: MessageEvent) => {
    if (accepted !== null && JSON.parse(event.data as string).t === 'call.accepted') channel.port2.postMessage(JSON.stringify({ t: 'call.accepted', callId: accepted }));
  };
  adoptPort(channel.port1);
}

const ring = (patch: Partial<RingFacts> = {}): RingFacts => ({ callId: 'c1', state: 'ringing', until: Date.now() + 30_000, ...patch });
const waits = { app: 300, ring: 300 };

test('no app (a browser, a link): never answered', async () => {
  assert.equal(await mayAnswer('c1', signal([ring()]), { app: 50, ring: 50 }), false);
});

test('an older app that does not answer: never answered', async () => {
  app(null);
  assert.equal(await appAccepted('c1', 50), false);
});

test('the app accepted another call, or none: not answered', async () => {
  app('c2');
  assert.equal(await mayAnswer('c1', signal([ring()]), waits), false);
  resetNativePort();
  app('');
  assert.equal(await mayAnswer('c1', signal([ring()]), waits), false);
});

test('the app accepted this call and it rings: answered – also when the port and the list come later', async () => {
  const calls = signal<RingFacts[]>([]);
  const answer = mayAnswer('c1', calls, { app: 2000, ring: 2000 });
  setTimeout(() => app('c1'), 20);
  setTimeout(() => { calls.value = [ring()]; }, 60);
  assert.equal(await answer, true);
});

test('accepted but no longer ringing (taken elsewhere, over, or never listed): not answered', async () => {
  app('c1');
  assert.equal(await mayAnswer('c1', signal([ring({ state: 'running' })]), waits), false);
  assert.equal(await stillRinging('c1', signal([ring({ until: Date.now() - 1 })]), 50), false);
  assert.equal(await stillRinging('c1', signal([ring({ callId: 'other' })]), 50), false);
});

test('an accepted ring has no card, line or tone here while the row still says ringing – a refused accept gives it back', async () => {
  const liveRing: LiveCall = { callId: 'c1', rowId: 'm1', conversationId: 'ch1', state: 'ringing', until: Date.now() + 30_000 };
  const shown = (callId: string) => ringingHere([{ ...liveRing, callId }], { now: Date.now(), talking: () => false }).length; // the line and the tone read this
  assert.equal(shown('c1'), 1);
  app('c1');
  const answer = takeRing('c1', () => mayAnswer('c1', signal([ring()]), waits));
  assert.equal(shown('c1'), 0, 'asking the app: the ring is already taken');
  await answer;
  assert.equal(shown('c1'), 0, 'answered, the row still ringing until the voice stands: no second ring screen');
  resetNativePort();
  app('c2'); // another phone accepted, or a bare address: no answer, the ring shows as before
  await takeRing('c3', () => mayAnswer('c3', signal([ring({ callId: 'c3' })]), waits));
  assert.equal(shown('c3'), 1, 'given back');
});

test('an answer that did not get into the call gives the ring back; one that did keeps it taken (review of #598)', async () => {
  const liveRing: LiveCall = { callId: 'c4', rowId: 'm4', conversationId: 'ch4', state: 'ringing', until: Date.now() + 30_000 };
  const shown = () => ringingHere([liveRing], { now: Date.now(), talking: () => false }).length;
  app('c4');
  await assert.rejects(takeRing('c4', async () => {
    assert.equal(await mayAnswer('c4', signal([ring({ callId: 'c4' })]), waits), true);
    throw new Error('microphone refused');
  }), /microphone refused/);
  assert.equal(shown(), 1, 'not in the call: its card shows again for another tap');
  await takeRing('c4', async () => true);
  assert.equal(shown(), 0, 'in the call: the row may still say ringing, no second ring screen');
  const later = Date.now() + RING_MS;
  assert.equal(ringingHere([{ ...liveRing, until: later + 1000 }], { now: later, talking: () => false }).length, 1, 'a successful tap expires after a ring lifetime');
});

test('manual answer silences every surface while pending, ignores a second tap and gives a failed ring back', async () => {
  const callId = 'manual';
  const liveRing: LiveCall = { callId, rowId: 'm', conversationId: 'ch', state: 'ringing', until: Date.now() + 30_000 };
  const shown = () => ringingHere([liveRing], { now: Date.now(), talking: () => false }).length;
  const wait = Promise.withResolvers<boolean>();
  let attempts = 0;
  const answer = () => takeRing(callId, () => { attempts++; return wait.promise; });
  const a = answer();
  const b = answer();
  assert.equal(shown(), 0, 'pending on the card also silences the notice and tone');
  wait.resolve(false);
  await Promise.all([a, b]);
  assert.equal(attempts, 1, 'a second tap cannot answer the same ring again');
  assert.equal(shown(), 1, 'the microphone failed: another tap can still answer');
});
