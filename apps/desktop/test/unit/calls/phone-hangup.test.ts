// 7.1.7: who goes and who stays when a phone hangs up a call that names it on two PCs of its person, or when one of its links
// drops: every leg of that phone goes with a hang-up and none but its own with a drop; other devices follow the rule of the
// chat (leave-rule.ts), a PC's own window is another device on every PC, and nobody else's PC speaks for the phone.
// Owns: these assertions only; the two PCs and the phone are two-pcs.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callDevices, callHolder, callRecord, type CallRecord } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { servePeer } from '../../../src/runtime/calls/call-peer.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { spokenMeta } from '../../../src/shared/voice/conversation-parts.ts';
import { agent, harness } from '../chat/harness.ts';
import { PHONE, settle, world, type Pc } from './two-pcs.ts';

const WINDOW = { key: 'pc', name: 'PC', personId: 'user:1' }; // the owner's window, as rpc/handlers/calls.ts callDevice names it
const ON_A = `dev_a/device:${PHONE}`, ON_B = `dev_b/device:${PHONE}`;

/** The two PCs with the phone's page on A and what these tests do on them. */
async function stage(room: boolean) {
  const w = await world({ room });
  let lines = 0;
  const both = (callId: string) => { assert.deepEqual([w.running(w.b), w.devices(w.b, callId)], [w.running(w.a), w.devices(w.a, callId)], 'both PCs show the same call'); return w.running(w.a).length ? w.devices(w.a, callId) : []; };
  return {
    ...w, both,
    /** The page calls, or comes into the call: the phone holds it on the page's PC from then on. */
    talk: async (callId?: string): Promise<string> => { const got = await w.phone.call('calls.start', { conversationId: w.chat.id, ...(callId ? { callId } : {}) }); await settle(); return got.callId; },
    /** A line said on the page's PC: the phone is in the call there too, beside its other leg. */
    say: async (callId: string) => { await w.phone.call('messages.send', { conversationId: w.chat.id, body: 'Hello?', clientId: `line${++lines}`, speech: { ...spokenMeta(true), call: callId } }); await settle(); },
    hangUp: async (callId: string) => { await w.phone.call('calls.end', { callId }); await settle(); },
    window: async (on: Pc, callId: string) => { on.log.joinDevice(w.chat.id, callId, WINDOW); await settle(); },
    /** The link to A breaks for 5 s: the page is on B. */
    toB: async () => { await w.phone.break(w.a); await w.time.to(w.time.now / 1000 + 5); await w.phone.open(w.a); assert.equal(w.phone.page, w.b); },
  };
}

test('hung up on B: the person\'s window there goes with the phone in a chat, in a room it stays and holds the call', async (t) => {
  for (const room of [false, true]) {
    const p = await stage(room);
    t.after(p.stop);
    const callId = await p.talk();
    await p.window(p.b, callId);
    await p.toB();
    await p.hangUp(callId);
    assert.deepEqual(p.both(callId), room ? ['dev_b/device:pc'] : []);
    await p.time.to(120);
    assert.deepEqual(p.both(callId), room ? ['dev_b/device:pc'] : [], 'and so it stays');
  }
});

test('hung up on A, the phone\'s leg on B in the row too: both go, the window on B holds the room\'s call', async (t) => {
  const p = await stage(true);
  t.after(p.stop);
  const callId = await p.talk();
  await p.window(p.b, callId);
  await p.toB();
  await p.say(callId);
  assert.deepEqual(new Set(p.both(callId)), new Set([ON_A, ON_B, 'dev_b/device:pc']));
  await p.phone.break(p.b);
  assert.equal(p.phone.page, p.a);
  await p.hangUp(callId);
  assert.deepEqual(p.both(callId), ['dev_b/device:pc']);
});

test('the window on B holds the call, the phone is in it through A: hung up on B, the phone is out and the call goes on', async (t) => {
  const p = await stage(true);
  t.after(p.stop);
  const callId = p.b.log.start(p.chat.id, WINDOW);
  await settle();
  await p.talk(callId);
  assert.deepEqual(new Set(p.both(callId)), new Set(['dev_b/device:pc', ON_A]));
  await p.toB();
  await p.hangUp(callId);
  assert.deepEqual(p.both(callId), ['dev_b/device:pc']);
});

test('the windows of two PCs have one key and are two devices: one hangs up, the other stays', async (t) => {
  const p = await stage(true);
  t.after(p.stop);
  const callId = p.a.log.start(p.chat.id, WINDOW);
  await settle();
  await p.window(p.b, callId);
  assert.deepEqual(p.both(callId), ['dev_a/device:pc', 'dev_b/device:pc']);
  p.b.log.hangUp(callId, 'pc');
  await settle();
  assert.deepEqual(p.both(callId), ['dev_a/device:pc']);
});

test('a link that drops takes out its own leg only: the phone is still in by the other PC', async (t) => {
  const p = await stage(true);
  t.after(p.stop);
  const callId = await p.talk();
  await p.toB();
  await p.say(callId);
  assert.deepEqual(new Set(p.both(callId)), new Set([ON_A, ON_B]));
  await p.phone.break(p.b);
  await p.time.to(120);
  assert.deepEqual(p.both(callId), [ON_A]);
});

test('hung up on A and back in on B: the phone is in, also after its channel to A closed', async (t) => {
  const p = await stage(true);
  t.after(p.stop);
  const callId = await p.talk();
  await p.window(p.b, callId);
  await p.hangUp(callId);
  assert.deepEqual(p.both(callId), ['dev_b/device:pc']);
  await p.toB();
  await p.talk(callId);
  assert.deepEqual(new Set(p.both(callId)), new Set(['dev_b/device:pc', ON_B]));
  await p.phone.break(p.a);
  await p.time.to(120);
  assert.deepEqual(new Set(p.both(callId)), new Set(['dev_b/device:pc', ON_B]));
});

test('hung up on B, then a late word of its recording and a late line: the phone stays out on both PCs', async (t) => {
  const p = await stage(true);
  t.after(p.stop);
  const callId = p.a.log.start(p.chat.id, WINDOW);
  await settle();
  await p.toB();
  await p.talk(callId);
  await p.hangUp(callId);
  assert.deepEqual(p.both(callId), ['dev_a/device:pc']);
  p.b.log.tellRecording(p.chat.id, callId, { key: PHONE, name: 'Phone' }, { id: 'rec_late' });
  await settle();
  await p.say(callId);
  assert.deepEqual(p.both(callId), ['dev_a/device:pc']);
});

test('another person\'s PC holds the call: my second PC hangs up my phone, a third person\'s cannot', () => {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  const repo = new DevicesRepo(h.db);
  const people = { dev_a: 'per_me', dev_b: 'per_me', dev_x: 'per_other' } as const;
  for (const person of new Set(Object.values(people))) h.db.run('INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, ?, \'human\', 1)', [chat.id, person]);
  for (const person of new Set(Object.values(people))) giveUser(h.db, person, 'human', 1);
  repo.upsert({ id: 'dev_boss', name: 'boss', kind: 'pc', role: 'home', fingerprint: 'fp_boss', addresses: [], caps: {}, status: 'online', self: true } as never);
  for (const [id, personId] of Object.entries(people)) repo.upsert({ id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, personId } as never);
  Object.assign(h.services, { settings: { get: () => ({ profile: { name: 'Boss' } }) }, devices: { online: () => true, call: async () => ({ ok: true }) } });
  const s = h.services as RuntimeServices;
  const log = new CallLog(() => s);
  const callId = log.start(chat.id, WINDOW);
  const record = (): CallRecord => h.chats.messages(chat.id, { limit: 50 }).map((one) => callRecord(one)).find((one) => one?.id === callId)!;
  const legs = () => callDevices(record()).map((one) => callHolder(one));
  const note = (pc: string, left: boolean) => servePeer(s, { op: 'note', conversationId: chat.id, callId, device: { participant: `device:${PHONE}`, name: 'Phone', pc }, left, ...(left ? { hungUp: true } : {}) }, pc, { live: () => true });
  note('dev_a', false);
  assert.deepEqual(legs(), ['dev_boss/device:pc', ON_A]);
  note('dev_x', true);
  assert.deepEqual(legs(), ['dev_boss/device:pc', ON_A], 'the same key told by another person\'s PC is another device');
  note('dev_b', true);
  assert.deepEqual(legs(), ['dev_boss/device:pc'], 'the person\'s other PC');
  log.stop();
});
