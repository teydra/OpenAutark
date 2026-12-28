// The sender for fallback speech: actual outgoing side-channel frames, no guest history or internal ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beginGuestReading, guestReadingSide } from '../../../src/ui/chat/call/guest-reading.ts';
import { peerVoiced, voiceOut } from '../../../src/ui/chat/call/voice-out.ts';

const call = { conversationId: 'private-chat', callId: 'private-call' };
const line = { ...call, row: 'private-row', text: 'Ready.' };
const frames = () => {
  const sent: { read: string; token: string; text?: string }[] = [];
  return { sent, send(text: string) { sent.push(JSON.parse(text)); return true; } };
};
async function waitFor(ready: () => boolean) {
  const end = Date.now() + 3000;
  while (!ready()) { assert.ok(Date.now() < end); await new Promise((resolve) => setTimeout(resolve, 5)); }
}

test('only the exact call, only current guests, no late join or reconnected seat, only opaque tokens', async () => {
  const side = guestReadingSide(call);
  const a = frames(), b = frames();
  side.open('a', a.send);
  side.open('b', b.send);
  const ends = [{ ...line, callId: 'other' }, { ...line, conversationId: 'other' }, { ...line, row: '' },
    { ...line, text: 'x'.repeat(4097) }].map(beginGuestReading);
  const end = beginGuestReading(line);
  side.open('b', null);
  side.open('b', b.send);
  side.open('c', b.send);
  await waitFor(() => a.sent.length > 0);
  const token = a.sent[0].token;
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.deepEqual(a.sent, [{ read: 'start', token, text: 'Ready.' }]);
  end(true);
  end(true);
  for (const close of ends) close(true);
  assert.deepEqual(a.sent.slice(1), [{ read: 'stop', token }]);
  assert.deepEqual(b.sent, []);
  for (const id of ['a','b','c']) side.open(id, null);
});

test('synchronous natural finish allows local guest speech; interruption before start cancels', async () => {
  const side = guestReadingSide(call);
  const a = frames();
  side.open('a', a.send);
  beginGuestReading({ ...line, row: 'cut', text: 'Not heard' })(true);
  beginGuestReading(line)(false);
  await waitFor(() => a.sent.length > 0);
  const end = beginGuestReading(line);
  await waitFor(() => a.sent.length > 1);
  assert.deepEqual(a.sent[1], a.sent[0]);
  assert.equal(a.sent[0].text, 'Ready.');
  peerVoiced.value = new Set([call.conversationId]);
  end(false);
  assert.deepEqual(a.sent.slice(2), [{ read: 'stop', token: a.sent[0].token }]);
  peerVoiced.value = new Set();
  side.open('a', null);
});

test('a live voice arriving during preparation prevents stale playback even if it leaves again', async () => {
  const side = guestReadingSide(call);
  const a = frames();
  side.open('a', a.send);
  const end = beginGuestReading(line);
  voiceOut.value = { conversationId: call.conversationId, track: {} as MediaStreamTrack };
  voiceOut.value = null;
  beginGuestReading({ ...line, row: 'after', text: 'After' })(false);
  await waitFor(() => a.sent.length > 0);
  end(false);
  assert.deepEqual(a.sent.map((frame) => frame.text), ['After']);
  side.open('a', null);
});
