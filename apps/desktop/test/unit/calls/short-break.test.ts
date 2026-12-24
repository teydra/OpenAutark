// 7.1.7: a phone talks to an agent, PC A holds the call, the company has a second PC B. The phone's channel to A breaks for a
// moment and the page moves to B (relay/PcLinks.java pick): the person is still in the call, and a hang-up is one on both PCs.
// Owns: these assertions only; the two PCs and the phone are two-pcs.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { CALL_LOST } from '../../../src/shared/voice/conversation-parts.ts';
import { stopRealtime } from '../../../src/ui/chat/call/realtime-call.ts';
import { PHONE, live, settle, talking } from './two-pcs.ts';

test('voice conversation, a break of 5 s: the page is on B, and A keeps the phone in by the app\'s own new channel, for as long as it is silent', async (t) => {
  const p = await talking();
  t.after(p.stop);
  await p.phone.break(p.a);
  assert.equal(p.phone.page, p.b);
  await p.time.to(5);
  await p.phone.open(p.a);
  assert.equal(p.phone.page, p.b, 'the page does not go back');
  await p.time.to(180);
  assert.deepEqual([p.running(p.a), p.running(p.b), p.voice.active, p.told], [[p.callId], [p.callId], true, []]);
  assert.equal(p.holder(p.a, p.callId), `dev_a/device:${PHONE}`);
  await p.say('Are you still there?');
  assert.deepEqual(p.a.h.chats.messages(p.chat.id, { limit: 50 }).filter((one) => one.authorId === HUMAN_ID && one.kind !== 'status').map((one) => one.body), ['Are you still there?'], 'A has the line too');
  assert.deepEqual([p.running(p.a), p.voice.active], [[p.callId], true]);
  p.a.h.chats.send({ conversationId: p.chat.id, body: 'Yes, I am.', authorId: 'ag_ava', authorKind: 'agent' });
  await settle();
  assert.deepEqual(p.read, ['Yes, I am.'], 'a reply written on A is read on the page at B');
});

test('voice conversation, A\'s channel stays away: a silent phone is out of the call after 30 s', async (t) => {
  const p = await talking();
  t.after(p.stop);
  await p.phone.break(p.a);
  await p.time.to(29);
  assert.deepEqual([p.running(p.b), p.voice.active], [[p.callId], true]);
  await p.time.to(31);
  assert.deepEqual([p.running(p.a), p.running(p.b), p.voice.active], [[], [], false]);
  t.diagnostic(`told: ${JSON.stringify(p.told)}`);
});

test('voice conversation, A\'s channel stays away, a line said on B in the meantime: what becomes of the call at 30 s', async (t) => {
  const p = await talking();
  t.after(p.stop);
  await p.phone.break(p.a);
  await p.time.to(10);
  await p.say('Hello?');
  t.diagnostic(`devices after the line: ${JSON.stringify(p.devices(p.a, p.callId))}`);
  while (p.voice.active && p.time.now < 90_000) await p.time.to(p.time.now / 1000 + 1);
  t.diagnostic(`the page's voice: ${p.voice.active ? 'still in at' : 'out at'} ${p.time.now / 1000} s`);
  await p.time.to(1800);
  t.diagnostic(`at 1800 s: ${JSON.stringify({ a: p.running(p.a), b: p.running(p.b), holder: p.holder(p.a, p.callId), page: p.voice.active, told: p.told })}`);
  assert.deepEqual(p.running(p.b), [p.callId], 'the call goes on, B holds it');
  assert.equal(p.holder(p.b, p.callId), `dev_b/device:${PHONE}`);
  assert.equal(p.voice.active, true, 'the page is still in it');
});

for (const spoke of [false, true]) test(`voice conversation, hung up on B after a break of 5 s${spoke ? ', a line said there' : ', nothing said there'}: the call is over on both`, async (t) => {
  const p = await talking();
  t.after(p.stop);
  await p.phone.break(p.a);
  await p.time.to(5);
  await p.phone.open(p.a);
  if (spoke) await p.say('Goodbye.');
  p.voice.stop();
  await settle();
  await p.time.to(1800);
  t.diagnostic(`devices: ${JSON.stringify(p.devices(p.a, p.callId))}`);
  assert.deepEqual([p.running(p.a), p.running(p.b)], [[], []]);
});

test('live voice, a break of 5 s: the leg stays up while the page is on B, and the page goes back to A, which holds the call', async (t) => {
  const p = await live();
  t.after(p.stop);
  await p.phone.break(p.a);
  assert.equal(p.phone.page, p.b);
  await p.time.to(5);
  await p.phone.open(p.a);
  assert.equal(p.phone.page, p.a);
  await p.time.to(180);
  assert.deepEqual([p.ends, p.peer.closed, p.running(p.a), p.running(p.b)], [[], false, [p.callId], [p.callId]]);
  assert.equal(p.holder(p.a, p.callId), `dev_a/device:${PHONE}`);
});

test('live voice, A\'s channel stays away: the leg ends after 30 s though its sound still runs, and the person hears why (2.1.217)', async (t) => {
  const p = await live();
  t.after(p.stop);
  await p.phone.break(p.a);
  await p.time.to(29);
  assert.deepEqual([p.ends, p.peer.closed], [[], false]);
  await p.time.to(35);
  assert.deepEqual([p.running(p.a), p.peer.closed, p.ends], [[], true, [CALL_LOST]]);
  assert.deepEqual([p.record(p.a, p.callId).lost, p.record(p.b, p.callId).lost], [true, true]);
});

test('live voice, the call is ended on A while the phone cannot reach A: the voice ends and nothing is said to be lost (2.1.217)', async (t) => {
  const p = await live();
  t.after(p.stop);
  await p.phone.break(p.a);
  await p.time.to(5);
  p.a.log.end(p.callId, PHONE);
  await p.time.to(35);
  assert.deepEqual([p.running(p.a), p.running(p.b), p.peer.closed, p.ends], [[], [], true, [undefined]]);
  assert.equal(p.record(p.b, p.callId).lost, undefined);
});

test('live voice, hung up on B while A is away: the call is over on both', async (t) => {
  const p = await live();
  t.after(p.stop);
  await p.phone.break(p.a);
  await p.time.to(5);
  stopRealtime();
  await settle();
  await p.time.to(10);
  await p.phone.open(p.a);
  assert.equal(p.phone.page, p.b, 'no voice any more: the page stays');
  await p.time.to(120);
  assert.deepEqual([p.running(p.a), p.running(p.b)], [[], []]);
});

test('live voice, what A tells the voice of its call reaches the page again after a break', async (t) => {
  const p = await live();
  t.after(p.stop);
  const got: unknown[] = [];
  p.phone.on('calls.voiceControl', (data) => got.push(data));
  const say = async (n: number) => { p.a.h.bus.emit('calls.voiceControl', { callId: p.callId, event: { type: 'test', n } } as never); await settle(); };
  await say(1);
  assert.equal(got.length, 1, 'the page on A hears it');
  await p.phone.break(p.a);
  await p.time.to(5);
  await p.phone.open(p.a);
  await say(2);
  assert.equal(got.length, 2);
});
