// Room signaling routes between active endpoint legs, without opening audio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { AUDIO_PORT_LEG, callRecord, OUTSIDE_LEG, type CallJoin } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog, writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { callPeers, LEGS_PER_PC, sendSignal, servePeer, takesPart, PEER_METHOD } from '../../../src/runtime/calls/call-peer.ts';
import { PICTURE_LEG } from '../../../src/shared/model/picture-leg.ts';
import { ownerPersonId } from '../../../src/runtime/calls/call-row.ts';
import { liveForDevice } from '../../../src/runtime/rpc/ring-device.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { agent, harness } from '../chat/harness.ts';
/** Every local leg counts as live (CallLog.live); S1's own test passes the real log. */
const LIVE = { live: () => true };

const pcRecord = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });
function setup(room = true, restricted = false) {
  const h = harness();
  h.org.add(agent('ag_cleo', 'Cleo'));
  const chat = h.chats.create({ agentIds: ['ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_cleo', ...(restricted ? { settings: { meeting: 'restricted' as const } } : room ? { settings: { room: true as const } } : {}) });
  h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'per_ben', 'human', 1)", [chat.id]);
  const repo = new DevicesRepo(h.db);
  repo.upsert(pcRecord('dev_ava', { self: true }));
  repo.upsert(pcRecord('dev_ben', { personId: 'per_ben' }));
  const sent: Array<{ pc: string; method: string; params: Record<string, unknown> }> = [];
  const events: unknown[] = [];
  h.bus.on('calls.signal', event => events.push(event));
  Object.assign(h.services, { settings: { get: () => ({ profile: { name: 'Ava' } }) }, devices: { call: async (pc: string, method: string, params: Record<string, unknown>) => { sent.push({ pc, method, params }); return { ok: true }; } } });
  const s = h.services as RuntimeServices;
  const log = new CallLog(() => s);
  const id = log.start(chat.id, { key: 'pc', name: 'office' });
  const row = h.chats.messages(chat.id, { limit: 50 }).find(m => callRecord(m)?.id === id)!;
  const local = { participant: 'device:phone', name: 'phone', pc: 'dev_ava' };
  const remotePc = { participant: 'device:pc', name: 'laptop', pc: 'dev_ben', person: 'Ben' };
  const remotePhone = { participant: 'device:mobile', name: 'mobile', pc: 'dev_ben', person: 'Ben' };
  const setJoined = (joined: CallJoin[]) => writeCallRow(s, row.id, record => ({ ...record, joined }));
  setJoined([local, remotePc, remotePhone]);
  return { ...h, s, chat, id, log, sent, events, local, remotePc, remotePhone, setJoined };
}
const hello = { op: 'hello' } as const;

test('room peers include active PC and handset endpoints on both PCs, but not self', async () => {
  const h = setup();
  assert.deepEqual(callPeers(h.s, h.chat.id, h.id, 'phone', LIVE).peers.map(p => p.id).sort(), ['dev_ava/device:pc', 'dev_ben/device:mobile', 'dev_ben/device:pc']);
  assert.equal(await sendSignal(h.s, h.chat.id, h.id, 'phone', 'dev_ava/device:pc', hello, LIVE), true);
  assert.deepEqual(h.events.at(-1), { conversationId: h.chat.id, callId: h.id, from: 'dev_ava/device:phone', to: 'dev_ava/device:pc', data: hello });
  assert.equal(h.sent.length, 0, 'same PC does not use mesh');
  assert.equal(await sendSignal(h.s, h.chat.id, h.id, 'pc', 'dev_ben/device:mobile', hello, LIVE), true);
  assert.deepEqual(h.sent.at(-1), { pc: 'dev_ben', method: PEER_METHOD, params: { op: 'signal', conversationId: h.chat.id, callId: h.id, from: 'dev_ava/device:pc', to: 'dev_ben/device:mobile', data: hello } });
});

test('a room peer is an own device of the owner by the proven person, never by a name alone; the seat in an outside meeting is nobody', () => {
  const h = setup();
  const self = ownerPersonId(h.s);
  h.setJoined([
    { ...h.local, name: 'Galaxy S9', personId: self }, // a phone here, its person without a name
    { ...h.remotePc, person: 'Ava', personId: self }, // a second PC of theirs
    { ...h.remotePhone, person: 'Ava', personId: 'user:7' }, // a colleague of the same name
    { participant: `device:${OUTSIDE_LEG}`, name: 'Google Meet', pc: 'dev_ava', person: 'Google Meet' },
  ]);
  const own = () => Object.fromEntries(callPeers(h.s, h.chat.id, h.id, 'pc', LIVE).peers.map((peer) => [peer.id, peer.own]));
  assert.deepEqual(own(), { 'dev_ava/device:phone': true, 'dev_ben/device:pc': true, 'dev_ben/device:mobile': undefined, 'dev_ava/device:outside': undefined });
  h.setJoined([{ ...h.local, person: 'Ava' }, h.remotePc]); // rows of older apps name no person id
  assert.deepEqual(own(), { 'dev_ava/device:phone': true, 'dev_ben/device:pc': undefined });
});

test('on a phone call the AI’s leg is a peer for the devices of the phone’s owner only; in any other call it stays none', async () => {
  const h = setup(false, true);
  const line = { participant: `device:${AUDIO_PORT_LEG}`, name: 'Caller One', pc: 'dev_ava' };
  const port = `dev_ava/${line.participant}`;
  h.setJoined([line, h.local, h.remotePc]);
  const of = (key: string) => callPeers(h.s, h.chat.id, h.id, key, LIVE).peers.map((peer) => peer.id);
  const from = (pc: string) => servePeer(h.s, { op: 'signal', conversationId: h.chat.id, callId: h.id, from: pc, to: port, data: hello }, pc.split('/')[0]!, LIVE);
  assert.deepEqual(of('phone').sort(), ['dev_ava/device:pc', 'dev_ben/device:pc'], 'a port in a meeting of people');

  h.chats.update(h.chat.id, { settings: { source: { kind: 'whatsapp', label: 'WhatsApp' } } }, HUMAN_ID);
  assert.deepEqual(of('phone').sort(), [port, 'dev_ava/device:pc', 'dev_ben/device:pc']);
  assert.deepEqual(of(AUDIO_PORT_LEG).sort(), ['dev_ava/device:pc', 'dev_ava/device:phone'], 'not the colleague');
  assert.equal(await sendSignal(h.s, h.chat.id, h.id, 'phone', port, hello, LIVE), true);
  assert.throws(() => from('dev_ben/device:pc'), /must be in the running call/);
  h.setJoined([line, { ...h.remotePc, personId: ownerPersonId(h.s) }]);
  assert.deepEqual(from('dev_ben/device:pc'), { ok: true }, 'a second PC of the owner');
});

test('room incoming signal requires authenticated sender PC and two active legs in the same room', async () => {
  const h = setup();
  const signal = { op: 'signal', conversationId: h.chat.id, callId: h.id, from: 'dev_ben/device:mobile', to: 'dev_ava/device:phone', data: hello };
  assert.deepEqual(servePeer(h.s, signal, 'dev_ben', LIVE), { ok: true });
  assert.deepEqual(h.events.at(-1), { conversationId: h.chat.id, callId: h.id, from: signal.from, to: signal.to, data: hello });
  assert.throws(() => servePeer(h.s, signal, 'dev_ava', LIVE));
  assert.throws(() => servePeer(h.s, { ...signal, from: 'dev_ben/device:missing' }, 'dev_ben', LIVE));
  assert.throws(() => servePeer(h.s, { ...signal, to: 'dev_ava/device:missing' }, 'dev_ben', LIVE));
  assert.throws(() => servePeer(h.s, { ...signal, conversationId: 'wrong_room' }, 'dev_ben', LIVE));
  h.setJoined([h.remotePc, h.remotePhone]); // recipient leaves while the message was in flight
  assert.throws(() => servePeer(h.s, signal, 'dev_ben', LIVE));
  assert.equal(await sendSignal(h.s, h.chat.id, h.id, 'phone', signal.from, hello, LIVE), false);
  h.setJoined([h.local, h.remotePc]); // sender has left
  assert.throws(() => servePeer(h.s, signal, 'dev_ben', LIVE));
  assert.equal(await sendSignal(h.s, h.chat.id, h.id, 'pc', signal.from, hello, LIVE), false);
  assert.equal(h.events.length, 1, 'rejected signals are not emitted');
});

test('an invite-only meeting links every device of its members, like a company room', () => {
  const h = setup(false, true);
  assert.deepEqual(callPeers(h.s, h.chat.id, h.id, 'phone', LIVE).peers.map(p => p.id).sort(), ['dev_ava/device:pc', 'dev_ben/device:mobile', 'dev_ben/device:pc']);
  assert.deepEqual(servePeer(h.s, { op: 'signal', conversationId: h.chat.id, callId: h.id, from: 'dev_ben/device:mobile', to: 'dev_ava/device:phone', data: hello }, 'dev_ben', LIVE), { ok: true });
});

test('a live invite-only meeting drops every device of a former member even with an unchanged call row', async () => {
  const h = setup(false, true);
  const peers = () => callPeers(h.s, h.chat.id, h.id, 'pc', LIVE);
  assert.equal(peers().peers.length, 3);
  h.chats.setMembers(h.chat.id, { remove: ['per_ben'] }, HUMAN_ID);
  assert.deepEqual(peers().peers.map(p => p.id), ['dev_ava/device:phone']);
  for (const from of ['dev_ben/device:pc', 'dev_ben/device:mobile']) {
    assert.equal(await sendSignal(h.s, h.chat.id, h.id, 'pc', from, hello, LIVE), false);
    assert.throws(() => servePeer(h.s, { op: 'signal', conversationId: h.chat.id, callId: h.id, from, to: 'dev_ava/device:pc', data: hello }, 'dev_ben', LIVE));
  }
  assert.equal(h.sent.length, 0);
  assert.equal(h.events.length, 0);
  h.chats.setMembers(h.chat.id, { remove: [HUMAN_ID] }, HUMAN_ID);
  assert.deepEqual(peers().peers, []);
  assert.equal(peers().audio, false);
});

test('the PC holding the call takes a former member out of it: their PC cannot tell that any more', () => {
  const h = setup(false, true);
  const joined = () => callRecord(h.chats.messages(h.chat.id, { limit: 50 }).find(m => callRecord(m)?.id === h.id)!)!.joined?.map(leg => leg.participant) ?? [];
  h.chats.setMembers(h.chat.id, { remove: ['ag_cleo'] }, HUMAN_ID);
  assert.equal(joined().length, 3, 'another change of members moves nobody');
  h.chats.setMembers(h.chat.id, { remove: ['per_ben'] }, HUMAN_ID);
  assert.deepEqual(joined(), ['device:phone']);
});

test('a signal stops once either side lost an invite-only meeting or it was archived', () => {
  for (const close of [(h: ReturnType<typeof setup>) => h.chats.setMembers(h.chat.id, { remove: [HUMAN_ID] }, HUMAN_ID), (h: ReturnType<typeof setup>) => h.chats.archive(h.chat.id)]) {
    const h = setup(false, true);
    close(h);
    assert.throws(() => servePeer(h.s, { op: 'signal', conversationId: h.chat.id, callId: h.id, from: 'dev_ben/device:mobile', to: 'dev_ava/device:phone', data: hello }, 'dev_ben', LIVE));
    assert.equal(h.events.length, 0);
  }
});

test('in an invite-only meeting a former member’s or an unknown PC without a link gets nothing, with one CEO too', () => {
  const h = setup(false, true);
  const peers = () => callPeers(h.s, h.chat.id, h.id, 'phone', LIVE).peers.map(p => p.id).sort();
  const all = peers();
  assert.equal(all.length, 3);
  h.db.run('UPDATE members SET left_at = 2 WHERE conversation_id = ? AND member_id = ?', [h.chat.id, 'per_ben']);
  assert.deepEqual(peers(), ['dev_ava/device:pc']);
  assert.equal(takesPart(h.s, h.chat.id, 'dev_ben'), false);
  assert.equal(takesPart(h.s, h.chat.id, 'dev_unknown'), false);
});

test('the picture of an agent who left an invite-only meeting is dropped, though the row still names it', () => {
  const h = setup(false, true);
  const picture = { participant: `device:${PICTURE_LEG}ag_cleo`, name: 'Cleo', pc: 'dev_ava' };
  h.setJoined([h.local, h.remotePc, picture]);
  const peers = () => callPeers(h.s, h.chat.id, h.id, 'phone', LIVE).peers.map(p => p.id);
  assert.ok(peers().includes(`dev_ava/${picture.participant}`));
  h.db.run("UPDATE members SET left_at = 2 WHERE conversation_id = ? AND member_id = 'ag_cleo'", [h.chat.id]);
  assert.ok(!peers().includes(`dev_ava/${picture.participant}`));
  assert.ok(peers().includes('dev_ben/device:pc'), 'the people stay');
  assert.throws(() => servePeer(h.s, { op: 'signal', conversationId: h.chat.id, callId: h.id, from: 'dev_ben/device:pc', to: `dev_ava/${picture.participant}`, data: hello }, 'dev_ben', LIVE));
});

test('non-room keeps its existing PC-only peer behavior', () => {
  const h = setup(false);
  assert.deepEqual(callPeers(h.s, h.chat.id, h.id, 'phone', LIVE).peers, []);
  assert.deepEqual(callPeers(h.s, h.chat.id, h.id, 'pc', LIVE).peers.map(p => p.id), ['dev_ben/device:pc']);
});

test('S1: this PC is the authority for its own legs – a leg that left is refused even while the row copy still names it', async () => {
  const h = setup();
  h.log.joinDevice(h.chat.id, h.id, { key: 'phone', name: 'phone' });
  h.setJoined([h.local, h.remotePc, h.remotePhone]);
  const signal = { op: 'signal', conversationId: h.chat.id, callId: h.id, from: 'dev_ben/device:mobile', to: 'dev_ava/device:phone', data: hello };
  assert.deepEqual(servePeer(h.s, signal, 'dev_ben', h.log), { ok: true }, 'a live local leg gets the signal');
  assert.ok(callPeers(h.s, h.chat.id, h.id, 'pc', h.log).peers.some(p => p.id === 'dev_ava/device:phone'));
  h.log.end(h.id, 'phone'); // the phone leaves on this PC …
  h.setJoined([h.local, h.remotePc, h.remotePhone]); // … but a stale row copy still names it
  assert.throws(() => servePeer(h.s, signal, 'dev_ben', h.log), /running call/);
  assert.deepEqual(callPeers(h.s, h.chat.id, h.id, 'phone', h.log).peers, [], 'a left leg talks to nobody');
  assert.equal(callPeers(h.s, h.chat.id, h.id, 'pc', h.log).peers.some(p => p.id === 'dev_ava/device:phone'), false, 'nor is it anyone\'s peer');
  assert.equal(await sendSignal(h.s, h.chat.id, h.id, 'pc', 'dev_ava/device:phone', hello, h.log), false);
});

test('S2/S4: one linked PC adds at most LEGS_PER_PC legs; the audio port is never a room peer', () => {
  const h = setup();
  const note = (key: string) => ({ op: 'note', conversationId: h.chat.id, callId: h.id, device: { participant: `device:${key}`, name: key, pc: 'dev_ben', person: 'Ben' }, left: false });
  assert.deepEqual(servePeer(h.s, note('tab1'), 'dev_ben', LIVE), { ok: true });
  assert.deepEqual(servePeer(h.s, note('tab2'), 'dev_ben', LIVE), { ok: true });
  assert.equal(LEGS_PER_PC, 4);
  assert.throws(() => servePeer(h.s, note('tab3'), 'dev_ben', LIVE), /at most 4/);
  assert.deepEqual(servePeer(h.s, note('mobile'), 'dev_ben', LIVE), { ok: true }, 'a leg already in may note again');
  assert.deepEqual(servePeer(h.s, { ...note('tab1'), left: true }, 'dev_ben', LIVE), { ok: true }, 'leaving is never capped');
  h.setJoined([h.local, h.remotePc, { participant: `device:${AUDIO_PORT_LEG}`, name: 'Audio Port', pc: 'dev_ava' }]);
  assert.deepEqual(callPeers(h.s, h.chat.id, h.id, 'phone', LIVE).peers.map(p => p.id).sort(), ['dev_ava/device:pc', 'dev_ben/device:pc']);
});

test('the call of an invite-only meeting is not listed for a person who is no longer in it, though this PC keeps the chat', () => {
  const h = setup(true, true);
  const call = { callId: h.id, rowId: 'row', conversationId: h.chat.id, state: 'running' as const };
  const person = { kind: 'owner' as const, person: true as const };
  assert.deepEqual(liveForDevice(h.s, person, [call]), [call]);
  h.db.run('UPDATE members SET left_at = 1 WHERE conversation_id = ? AND member_id = ?', [h.chat.id, HUMAN_ID]);
  assert.deepEqual(liveForDevice(h.s, person, [call]), []);
  assert.deepEqual(liveForDevice(h.s, { kind: 'owner', agentId: 'ag_cleo' }, [call]), [call], 'an agent view is decided elsewhere');
});
