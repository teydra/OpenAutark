// 2.1.217: a phone is in a call that PC A holds, its channel to A broke for a moment and its page is on PC B since (relay/PcLinks.java
// pick); nothing was said there yet, so B has no leg of it. Recording from that page works, and what only A can do says so plainly.
// Owns: these assertions only; the two PCs and the phone are two-pcs.ts. Never: a recording's sound and message (recording.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useCallHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { soundLeg } from '../../../src/shared/model/call-audio.ts';
import { tempDir } from '../store/helpers.ts';
import { FakeHub } from './live/fake-hub.ts';
import { PHONE, settle, world } from './two-pcs.ts';

/** What the page asks comes back while the time goes on: its answer, or the words of its refusal. */
async function answer(p: Awaited<ReturnType<typeof world>>, method: string, params: unknown): Promise<any> {
  let out: { value: unknown } | undefined;
  void p.phone.asPage(method, params).then((value) => { out = { value }; }, (error: Error) => { out = { value: error.message }; });
  const on = method === 'calls.recordStart' ? 40 : 8; // a slow disk takes real time only: a sound and the stop after it stay within QUIET_END_MS
  for (let i = 0; i < 1000 && !out; i++) { await new Promise((go) => setTimeout(go, 10)); if (i < on) await p.time.to(p.time.now / 1000 + 1); }
  assert.ok(out, `${method} got an answer`);
  return out.value;
}

async function moved(t: { after(fn: () => void): void }, room: boolean) {
  const p = await world({ room });
  const dirs = [p.a, p.b].map((one) => { const dir = tempDir(); Object.assign(one.h.services, { paths: { data: dir.dir } }); return dir; });
  t.after(() => { p.stop(); for (const dir of dirs) dir.cleanup(); });
  p.phone.onOpen = () => p.phone.call('calls.showsRecording');
  await p.phone.call('calls.showsRecording');
  const { callId } = await p.phone.asPage('calls.start', { conversationId: p.chat.id });
  await settle();
  await p.phone.break(p.a);
  await p.time.to(5);
  await p.phone.open(p.a);
  assert.equal(p.phone.page, p.b);
  assert.deepEqual(p.devices(p.a, callId), [`dev_a/device:${PHONE}`], 'B has no leg of the phone');
  return { ...p, callId };
}

for (const room of [true, false]) test(`${room ? 'a meeting' : 'a chat\'s call'}: the page on B records at once, everyone sees it, and one hang-up there ends the call on both PCs`, async (t) => {
  const p = await moved(t, room);
  const before = p.record(p.a, p.callId);
  const started = await answer(p, 'calls.recordStart', { conversationId: p.chat.id, callId: p.callId });
  assert.equal(typeof started.id, 'string', `it records: ${JSON.stringify(started)}`);
  assert.deepEqual([p.a, p.b].map((one) => p.record(one, p.callId).recording?.id), [started.id, started.id], 'the sign stands on both PCs');
  const now = p.record(p.a, p.callId);
  const who = [before, now].map((row) => [row.participant, row.pc, soundLeg(row, 'user:1'), row.audioSeq]);
  assert.deepEqual(who[1], who[0], 'A still holds the call, the sound is where it was');
  assert.equal(who[1][2], `dev_a/device:${PHONE}`);
  assert.equal(p.b.log.soundElsewhere(p.chat.id, p.callId, { key: PHONE, name: 'S23', personId: 'user:1' }), false, 'to B this is the same phone: its microphone stays open');
  assert.equal(started.numbered, true, 'the PC tells the page it can repeat a piece');
  if (room) {
    const sound = { id: started.id, data: 'AAAA', piece: 1 };
    const voice = { id: started.id, name: 'Anna', turn: 1, at: 500, data: 'AAAAAA==', piece: 2 };
    assert.equal(await answer(p, 'calls.recordSpeech', voice), 'The recording pieces came out of order.');
    assert.deepEqual(await answer(p, 'calls.recordAudio', sound), { ok: true });
    assert.deepEqual(await answer(p, 'calls.recordSpeech', voice), { ok: true });
  } else {
    assert.deepEqual(await answer(p, 'calls.recordAudio', { id: started.id, data: 'AAAA' }), { ok: true }, 'an older page still records');
  }
  assert.deepEqual(await answer(p, 'calls.recordStop', { id: started.id, ...(room ? { durationMs: 1200 } : {}) }), { ok: true });
  const signs = () => [p.a, p.b].map((one) => p.record(one, p.callId).recording);
  for (let i = 0; i < 300 && signs().some(Boolean); i++) { await new Promise((go) => setTimeout(go, 10)); await settle(); } // its end is on the disk first (recording.ts bring)
  assert.deepEqual(signs(), [undefined, undefined], 'the sign goes with its end');
  await p.time.to(120);
  assert.deepEqual([p.running(p.a), p.running(p.b)], [[p.callId], [p.callId]], 'the call goes on');
  assert.deepEqual(signs(), [undefined, undefined], 'and the sign stays away');
  await p.phone.asPage('calls.end', { callId: p.callId });
  await settle();
  assert.deepEqual([p.running(p.a), p.running(p.b)], [[], []], 'one hang-up ends both legs');
});

test('a phone that hung up, or never was in the call, comes into no call by a recording', async (t) => {
  const p = await world({ room: true });
  t.after(p.stop);
  const { callId } = await p.phone.asPage('calls.start', { conversationId: p.chat.id });
  await settle();
  p.a.log.joinDevice(p.chat.id, callId, { key: 'pc', name: 'PC', personId: 'user:1' });
  await p.phone.asPage('calls.end', { callId });
  await p.phone.break(p.a);
  assert.deepEqual([p.phone.page, p.running(p.a), p.running(p.b)], [p.b, [callId], [callId]]);
  assert.equal(await answer(p, 'calls.recordStart', { conversationId: p.chat.id, callId }), 'Join the call first; then you can record it.');
  assert.deepEqual(p.devices(p.a, callId), ['dev_a/device:pc']);
});

test('who is in the call and who speaks next is changed where the call runs: on B the page names that PC, and a call nobody holds is not running', async (t) => {
  const p = await moved(t, false);
  useCallHub(p.b.services, new FakeHub(() => p.time.now));
  const words = 'This call runs on dev_a. Only a device connected to dev_a can change this.';
  assert.equal(await answer(p, 'calls.role', { callId: p.callId, agentId: 'ag_ava', role: 'listening' }), words);
  assert.equal(await answer(p, 'calls.floorTap', { callId: p.callId, agentId: 'ag_ava', op: 'grant' }), words);
  assert.equal(await answer(p, 'calls.invite', { callId: p.callId, agents: ['ag_ava'] }), words);
  await p.phone.asPage('calls.end', { callId: p.callId });
  await settle();
  assert.equal(await answer(p, 'calls.role', { callId: p.callId, agentId: 'ag_ava', role: 'listening' }), 'This call is not running.');
});
