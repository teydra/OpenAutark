// Team-Call 21.11.2026: the negotiation of people audio (src/ui/chat/call/people-audio.ts) with fake peer connections –
// the smaller id offers, the larger says hello (and a hello makes the smaller offer anew); a signal from a window that is no
// peer is left alone; an offer is answered; the SDP goes out with Opus mono, FEC, DTX and the bitrate cap; a peer that
// leaves the list is closed with bye; a failed connection is offered again; how each link stands is said until it is
// connected; with a relay the SDP waits for its candidate; mute and leaving reach the microphone, and another microphone reaches every connection; an answer to an offer before
// the last one is left alone; on a channel the far side made nothing is said before it can be sent.
// Owns: these assertions only. Never: a real browser or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import type { CallPeer, CallSignal, LiveCall } from '../../../src/shared/model/call.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { callSounds, tabSoundPlaying } from '../../../src/ui/chat/call/call-sound.ts';
import { peopleCircle, peopleCalls, peopleUnlinked, watchPeopleAudio } from '../../../src/ui/chat/call/people-call.ts';
import { ChosenMicrophone } from '../../../src/ui/chat/call/chosen-microphone.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { conversations } from '../../../src/ui/lib/store.ts';
import { CONNECT_MS, LOST_MS, PeopleAudio, RETRIES } from '../../../src/ui/chat/call/people-audio.ts';
import { ARRIVED_MS } from '../../../src/ui/chat/call/people-channel.ts';
import { AUDIO_MAX_BPS, tunedOpus } from '../../../src/ui/chat/call/people-sdp.ts';
import { FakeChannel, FakePeer, SDP } from '../../helpers/fake-rtc.ts';

function rig(options: { mic?: boolean; both?: boolean; lost?: () => boolean } = {}) {
  const peers: FakePeer[] = [];
  const sent: Array<[string, CallSignal]> = [];
  const played: Array<[string, boolean]> = [];
  const track = { enabled: true, stopped: false, stop() { this.stopped = true; } };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream;
  const audio = new PeopleAudio({
    peer: () => { const peer = new FakePeer(); peers.push(peer); return peer; },
    mic: async () => { if (options.mic === false) throw new Error('denied'); return stream; },
    both: options.both,
    play: (id, media) => played.push([id, media !== null]),
    send: async (to, data) => { sent.push([to, data]); return !options.lost?.(); },
    wait: async () => undefined,
  });
  const settle = async () => { for (let round = 0; round < 10; round++) await new Promise<void>((resolve) => setTimeout(resolve, 0)); };
  return { audio, peers, sent, played, track, settle };
}

test('tunedOpus: the Opus line asks for mono, FEC, DTX and the cap; other params stay; an SDP without Opus stays as it is', () => {
  const line = tunedOpus(SDP).split('\r\n').find((entry) => entry.startsWith('a=fmtp:111'))!;
  assert.equal(line, `a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1;stereo=0;sprop-stereo=0;maxaveragebitrate=${AUDIO_MAX_BPS}`);
  const bare = tunedOpus(SDP.replace('\r\na=fmtp:111 minptime=10;useinbandfec=1', '')).split('\r\n');
  assert.equal(bare[bare.indexOf('a=rtpmap:111 opus/48000/2') + 1].startsWith('a=fmtp:111 '), true, 'a line is added after the codec');
  const two = tunedOpus(`${SDP}\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2`).split('\r\n').filter((entry) => entry.startsWith('a=fmtp:111') && entry.includes('usedtx=1'));
  assert.equal(two.length, 2, 'the voice\'s audio section is tuned like the microphone\'s');
  assert.equal(tunedOpus('v=0\r\nm=audio 9 RTP 0'), 'v=0\r\nm=audio 9 RTP 0');
});

test('only the audio slot from a guest asks for continuous stereo, never the microphone', () => {
  const request = tunedOpus(`${SDP}\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2`, true);
  const [mic, tab] = request.split('\r\n').filter((entry) => entry.startsWith('a=fmtp:111'));
  assert.ok(mic.includes('usedtx=1;stereo=0'));
  assert.ok(tab.includes('usedtx=0;stereo=1;sprop-stereo=0;maxaveragebitrate=96000'));
});

test('share audio is per link, needs its screen and is forgotten when a link is replaced', async (t) => {
  const { audio, peers, settle } = rig({ both: true });
  t.after(() => audio.close());
  const screen = { kind: 'screen' as const, track: { kind: 'video' } as MediaStreamTrack };
  const tab = { kind: 'audio' } as MediaStreamTrack;
  audio.setVideo(screen, null, tab);
  audio.update('a', [{ id: 'b', name: 'Sam' }, { id: 'c', name: 'Jo' }]);
  await settle();
  const [modern, old] = peers;
  for (const peer of peers) {
    peer.channel!.readyState = 'open';
    peer.channel!.onopen?.();
    peer.channel!.onmessage?.({ data: 'takes:both' });
  }
  assert.equal(audio.takesTabSound, false);
  modern.channel!.onmessage?.({ data: 'takes:tab' });
  await settle();
  assert.equal(modern.slots[1].track, tab);
  assert.deepEqual(old.slots[1].replaced, []);
  audio.setVideo(null, null, tab);
  await settle();
  assert.equal(modern.slots[1].track, null);
  audio.setVideo(screen, null, tab);
  audio.receive('b', { op: 'hello' });
  await settle();
  modern.channel!.onmessage?.({ data: 'takes:tab' });
  assert.equal(audio.takesTabSound, false);
  assert.deepEqual(peers.at(-1)!.slots[1].replaced, []);
  assert.deepEqual(old.slots[1].replaced, []);
});

test('a guest tab blocks room speech before it plays and never enters the recording as a person or agent', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(ChosenMicrophone.prototype, 'open', async () => { throw new Error('no microphone'); });
  const put = (name: string, value: unknown) => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (saved) Object.defineProperty(globalThis, name, saved); else Reflect.deleteProperty(globalThis, name); });
  };
  put('RTCRtpReceiver', {});
  put('RTCPeerConnection', class extends FakePeer { constructor() { super(true); } });
  put('MediaStream', class { id: string; constructor(tracks: MediaStreamTrack[]) { this.id = tracks[0].id; } });
  const plays: Array<[string, boolean]> = [];
  const players: Array<{ srcObject: MediaStream | null }> = [];
  put('Audio', class {
    srcObject: MediaStream | null = null;
    constructor() { players.push(this); }
    async play() { plays.push([this.srcObject!.id, tabSoundPlaying.peek()]); }
  });
  const circle = peopleCircle({ callId: 'show', conversationId: 'room', guests: true, person: (id) => id, name: () => 'Jo', send: async () => true });
  try {
    circle.audio.update('a', [{ id: 'b', name: 'Jo' }]);
    await new Promise<void>((done) => setImmediate(done));
    const peer = circle.audio.link('b') as FakePeer;
    circle.audio.receive('b', { op: 'answer', sdp: SDP + '\r\nx-slots:audio,audio,video,video' });
    await new Promise<void>((done) => setImmediate(done));
    const channel = peer.channel!;
    channel.readyState = 'open';
    channel.onopen?.();
    channel.onmessage?.({ data: '0:screen' });
    assert.equal(tabSoundPlaying.peek(), false, 'a silent screen does not revoke permission');
    channel.onmessage?.({ data: 'tab:screen' });
    assert.deepEqual(plays, [['mic', false], ['remote-1', true]]);
    assert.deepEqual([...callSounds.peek().values()].map((item) => [item.person, item.stream.id]), [['b', 'mic']]);
    channel.onmessage?.({ data: '0:off' });
    assert.equal(players[1].srcObject, null);
    assert.equal(tabSoundPlaying.peek(), false);
    channel.onmessage?.({ data: 'tab:both' });
    assert.equal(tabSoundPlaying.peek(), true);
  } finally { circle.stop(); }
  assert.equal(tabSoundPlaying.peek(), false);
  assert.ok(players.every((player) => !player.srcObject));
});

test('the smaller id offers with its microphone and the capped SDP; the answer completes it; the larger one says hello', async () => {
  const a = rig();
  a.audio.update('pc_a/device:pc', [{ id: 'pc_b/device:pc', name: 'Momo' }]);
  await a.settle();
  assert.equal(a.peers.length, 1);
  assert.equal(a.peers[0].tracks, 1);
  assert.deepEqual((a.peers[0].bitrate as { encodings: Array<{ maxBitrate: number }> }).encodings[0].maxBitrate, AUDIO_MAX_BPS);
  const [to, offer] = a.sent[0];
  assert.equal(to, 'pc_b/device:pc');
  assert.equal(offer.op, 'offer');
  assert.match((offer as { sdp: string }).sdp, /usedtx=1/);
  a.audio.receive('pc_b/device:pc', { op: 'answer', sdp: SDP });
  await a.settle();
  assert.deepEqual(a.peers[0].remote.map((entry) => entry.type), ['answer']);
  a.peers[0].ontrack?.({ streams: [{} as MediaStream] });
  assert.deepEqual(a.played, [['pc_b/device:pc', true]], 'the far side plays as it comes');

  const b = rig();
  b.audio.update('pc_b/device:pc', [{ id: 'pc_a/device:pc', name: 'Dominik' }]);
  await b.settle();
  assert.deepEqual(b.sent, [['pc_a/device:pc', { op: 'hello' }]]);
  assert.equal(b.peers.length, 0, 'it waits for the offer');
  b.audio.receive('pc_x/device:pc', { op: 'offer', sdp: SDP });
  await b.settle();
  assert.equal(b.peers.length, 0, 'no peer: left alone');
  b.audio.receive('pc_a/device:pc', { op: 'offer', sdp: SDP });
  await b.settle();
  assert.deepEqual([b.peers[0].remote[0].type, b.sent.at(-1)?.[1].op], ['offer', 'answer']);
});

test('a hello makes the smaller offer anew; a peer gone from the list is closed with bye; a failed connection is offered again as long as the peer is there', async () => {
  const { audio, peers, sent, settle } = rig();
  audio.update('pc_a/device:pc', [{ id: 'pc_b/device:pc', name: 'Momo' }]);
  await settle();
  audio.receive('pc_b/device:pc', { op: 'hello' });
  await settle();
  assert.deepEqual([peers.length, peers[0].closed, sent.filter(([, data]) => data.op === 'offer').length], [2, true, 2]);
  for (let round = 0; round < RETRIES + 2; round++) {
    const current = peers.at(-1)!;
    current.connectionState = 'failed';
    current.onconnectionstatechange?.();
    await settle();
  }
  assert.equal(peers.length, 2 + RETRIES + 2, 'offered again each time');
  audio.update('pc_a/device:pc', []);
  assert.deepEqual([peers.at(-1)!.closed, sent.at(-1)], [true, ['pc_b/device:pc', { op: 'bye' }]]);
});

const A = 'pc_a/device:pc';
const B = 'pc_b/device:pc';
const state = (peer: FakePeer, to: string) => { peer.connectionState = to; peer.onconnectionstatechange?.(); };

test('a connection that stood starts its tries over: a call with many short breaks keeps coming back', async () => {
  const { audio, peers, settle } = rig();
  audio.update(A, [{ id: B, name: 'Momo' }]);
  await settle();
  for (let round = 1; round <= RETRIES + 2; round++) {
    state(peers.at(-1)!, 'connected');
    state(peers.at(-1)!, 'failed');
    await settle();
    assert.equal(peers.length, 1 + round);
  }
});

/** A rig whose waits end when the test says so; `stands`: what is said about each link. */
function watched(options: { relayed?: boolean; peer?: () => FakePeer } = {}) {
  const peers: FakePeer[] = [];
  const sent: Array<[string, CallSignal]> = [];
  const stands: Array<[string, string | null]> = [];
  const waits: Array<{ ms: number; end(): void }> = [];
  const audio = new PeopleAudio({
    peer: () => { const peer = options.peer?.() ?? new FakePeer(); peers.push(peer); return peer; },
    mic: async () => ({ getAudioTracks: () => [], getTracks: () => [] }) as unknown as MediaStream,
    play: () => undefined, send: async (to, data) => { sent.push([to, data]); return true; },
    state: (id, stand) => { stands.push([id, stand]); }, relayed: () => options.relayed === true,
    wait: (ms) => new Promise((end) => { waits.push({ ms, end }); }),
  });
  const settle = async () => { for (let round = 0; round < 10; round++) await new Promise<void>((resolve) => setTimeout(resolve, 0)); };
  /** Ends every wait of `ms` that runs now. */
  const pass = async (ms: number) => {
    const due = waits.filter((one) => one.ms === ms);
    waits.splice(0, waits.length, ...waits.filter((one) => one.ms !== ms));
    for (const one of due) one.end();
    await settle();
  };
  return { audio, peers, sent, stands, pass, settle };
}

test('how a link stands: being made, none came about, there again – and nothing more once the peer is gone', async () => {
  const { audio, peers, stands, pass, settle } = watched();
  audio.update(A, [{ id: B, name: 'Momo' }]);
  await settle();
  assert.deepEqual(stands, [[B, 'connecting']]);
  await pass(CONNECT_MS);
  assert.deepEqual(stands.slice(1), [[B, 'failed']], 'said after a while');
  state(peers.at(-1)!, 'failed');
  await pass(1_000);
  assert.ok(peers.length > 1, 'offered again');
  assert.deepEqual(stands.slice(2), [], 'the next try is no news');
  state(peers.at(-1)!, 'connected');
  state(peers.at(-1)!, 'disconnected');
  state(peers.at(-1)!, 'connected');
  assert.deepEqual(stands.slice(2), [[B, 'connected'], [B, 'connecting'], [B, 'connected']]);
  await pass(CONNECT_MS);
  assert.equal(stands.length, 5, 'a link that stands is not watched');
  audio.update(A, []);
  await pass(CONNECT_MS);
  assert.deepEqual(stands.slice(5), [[B, null]]);
  audio.close();
});

test('a connection that broke off is made anew after LOST_MS, long before the browser gives it up; one that came back stays', async () => {
  const { audio, peers, pass, settle } = watched();
  audio.update(A, [{ id: B, name: 'Momo' }]);
  await settle();
  state(peers[0], 'connected');
  state(peers[0], 'disconnected');
  state(peers[0], 'connected');
  await pass(LOST_MS);
  await pass(1_000);
  assert.equal(peers.length, 1, 'a short break heals by itself');
  state(peers[0], 'disconnected');
  await pass(LOST_MS);
  state(peers[0], 'connected');
  await pass(1_000);
  assert.equal(peers.length, 1, 'back in the last moment');
  state(peers[0], 'disconnected');
  await pass(LOST_MS);
  await pass(1_000);
  assert.deepEqual([peers.length, peers[0].closed], [2, true], 'its way is gone: a new connection, with the servers of now');
  audio.close();
});

test('a peer that never answers is greeted again until it does', async () => {  const { audio, sent, stands, pass, settle } = watched();
  audio.update(B, [{ id: A, name: 'Dominik' }]);
  await settle();
  await pass(CONNECT_MS);
  await pass(CONNECT_MS);
  assert.deepEqual(sent, Array.from({ length: 3 }, () => [A, { op: 'hello' }]));
  assert.deepEqual(stands, [[A, 'connecting'], [A, 'failed']]);
  audio.receive(A, { op: 'bye' });
  await pass(CONNECT_MS);
  assert.deepEqual([sent.length, stands.at(-1)], [3, [A, null]], 'it left');
  audio.close();
});

test('with a relay the offer waits for the relay\'s candidate, and goes out without it in the end', async () => {
  const RELAY = 'a=candidate:9 1 udp 1 10.0.0.9 49000 typ relay raddr 0.0.0.0 rport 0';
  const slow = () => Object.assign(new FakePeer(), { iceGatheringState: 'gathering' });
  const { audio, peers, sent, pass, settle } = watched({ relayed: true, peer: slow });
  audio.update(A, [{ id: B, name: 'Momo' }]);
  await settle();
  await pass(1_500);
  await pass(250);
  assert.equal(sent.length, 0, 'the relay has not answered yet');
  peers[0].localDescription!.sdp += `\r\n${RELAY}\r\n`;
  await pass(250);
  assert.match((sent[0][1] as { sdp: string }).sdp, /typ relay/);
  audio.close();

  const none = watched({ relayed: true, peer: slow });
  none.audio.update(A, [{ id: B, name: 'Momo' }]);
  await none.settle();
  await none.pass(1_500);
  for (let step = 0; step < 14; step++) await none.pass(250);
  assert.equal(none.sent[0]?.[1].op, 'offer');
  none.audio.close();

  const direct = watched({ peer: slow });
  direct.audio.update(A, [{ id: B, name: 'Momo' }]);
  await direct.settle();
  await direct.pass(1_500);
  assert.equal(direct.sent[0]?.[1].op, 'offer', 'nothing to wait for without a relay');
  direct.audio.close();
});

test('a signal that did not go out is sent again, a few times, and no longer once the peer is gone', async () => {
  let left = 2;
  const offers = rig({ lost: () => left-- > 0 });
  offers.audio.update(A, [{ id: B, name: 'Momo' }]);
  await offers.settle();
  assert.deepEqual([offers.sent.map(([, data]) => data.op), offers.peers.length], [['offer', 'offer', 'offer'], 1]);
  const down = rig({ lost: () => true });
  down.audio.update(B, [{ id: A, name: 'Dominik' }]);
  await down.settle();
  assert.equal(down.sent.length, 1 + RETRIES);
  const gone = rig({ lost: () => true });
  gone.audio.update(B, [{ id: A, name: 'Dominik' }]);
  gone.audio.update(B, []);
  await gone.settle();
  assert.equal(gone.sent.length, 1);
});

test('the own link is back: who is not connected is greeted anew, a standing connection stays', async () => {
  const peer = [{ id: B, name: 'Momo' }];
  const a = rig();
  a.audio.update(A, peer);
  await a.settle();
  a.audio.update(A, peer);
  await a.settle();
  assert.equal(a.peers.length, 1, 'a change of the call alone starts nothing over');
  a.audio.update(A, peer, true);
  await a.settle();
  assert.deepEqual([a.peers.length, a.peers[0].closed], [2, true]);
  state(a.peers[1], 'connected');
  a.audio.update(A, peer, true);
  await a.settle();
  assert.equal(a.peers.length, 2);
});

test('mute disables the microphone track; leaving closes the connections and stops it; no microphone: receive only', async () => {
  const { audio, peers, track, settle } = rig();
  audio.update('pc_a/device:pc', [{ id: 'pc_b/device:pc', name: 'Momo' }]);
  await settle();
  audio.setMuted(true);
  await settle();
  assert.equal(track.enabled, false);
  audio.close();
  await settle();
  assert.deepEqual([peers[0].closed, track.stopped], [true, true]);

  const deaf = rig({ mic: false });
  deaf.audio.update('pc_a/device:pc', [{ id: 'pc_b/device:pc', name: 'Momo' }]);
  await deaf.settle();
  assert.deepEqual([deaf.peers[0].tracks, deaf.peers[0].recvOnly, deaf.sent[0][1].op], [0, 1, 'offer']);
});

test('peopleCalls: every running call this window talks in, in any chat; its key changes with the devices in it', () => {
  const base = { rowId: 'm', state: 'running' as const, holder: 'pc_a/device:pc' };
  const calls = [
    { ...base, callId: 'call_1', conversationId: 'ch_1', device: 'Dominik and Momo' },
    { ...base, callId: 'call_2', conversationId: 'ch_2', device: 'Dominik' },
    { ...base, callId: 'call_3', conversationId: 'ch_3', state: 'ringing' as const },
  ];
  const talking = (id: string) => id !== 'ch_2';
  assert.deepEqual(peopleCalls(calls, talking), [{ callId: 'call_1', conversationId: 'ch_1', key: 'pc_a/device:pc Dominik and Momo' }]);
  assert.notEqual(peopleCalls([{ ...calls[0], device: 'Dominik' }], talking)[0].key, peopleCalls(calls, talking)[0].key);
  const seats = (...legs: string[]) => peopleCalls([{ ...calls[0], device: 'Dominik, Google Meet and Momo', legs }], talking)[0].key;
  assert.notEqual(seats('pc_a/device:outside', 'pc_b/device:pc'), seats('pc_a/device:outside', 'pc_b/device:pc', 'pc_b/device:outside'), 'a second seat in the same outside meeting has the same name and is news all the same');
});

test('a live restricted call follows invitations without a device change; late answers and a stale call cannot reopen it', async (t) => {
  const previous = { chats: conversations.peek(), session: session.peek(), rtc: Object.getOwnPropertyDescriptor(globalThis, 'RTCPeerConnection') };
  const links: FakePeer[] = [];
  const asks: Array<(peers: CallPeer[]) => void> = [];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(ChosenMicrophone.prototype, 'open', async () => { throw new Error('no microphone'); });
  t.mock.method(rpc, 'call', async (method: string) => {
    if (method === 'calls.peers') return new Promise((resolve) => asks.push((peers) => resolve({ me: A, peers })));
    if (method === 'calls.signal') return { sent: true };
    return {};
  });
  Object.defineProperty(globalThis, 'RTCPeerConnection', { configurable: true, value: class extends FakePeer {
    constructor() { super(); links.push(this); }
  } });
  const calls = signal<LiveCall[]>([{ callId: 'live', conversationId: 'room', rowId: 'm', state: 'running' }]);
  const chat = (ids: string[]) => ({
    id: 'room', settings: { meeting: 'restricted' }, members: ids.map((memberId) => ({ memberId })),
  } as ConversationSummary);
  const answer = async (round: number, peers: CallPeer[]) => {
    asks[round]!(peers);
    await new Promise<void>((resolve) => setImmediate(resolve));
  };
  const b = { id: B, name: 'Bea' }, c = { id: 'pc_c/device:pc', name: 'Cal' };
  let stop: (() => void) | undefined;
  t.after(() => {
    stop?.();
    conversations.value = previous.chats;
    session.value = previous.session;
    if (previous.rtc) Object.defineProperty(globalThis, 'RTCPeerConnection', previous.rtc);
    else Reflect.deleteProperty(globalThis, 'RTCPeerConnection');
  });
  session.value = { kind: 'owner', secure: true, allowedMethods: [] };
  conversations.value = [chat(['per_coCEO', 'per_b', 'per_c'])]; // no human row: the runtime admits this CEO by id
  stop = watchPeopleAudio(calls, () => true);
  await answer(0, [b, c]);
  assert.equal(links.length, 2);
  conversations.value = [chat(['per_c', 'per_b', 'per_coCEO'])];
  assert.equal(asks.length, 1, 'reordering is not an invitation change');
  conversations.value = [chat(['per_coCEO', 'per_c'])];
  await answer(1, [c]);
  assert.deepEqual(links.map((link) => link.closed), [true, false]);
  assert.deepEqual([...peopleUnlinked.peek().keys()], ['leg:Cal']);
  conversations.value = [chat(['per_coCEO', 'per_c', 'per_b'])];
  conversations.value = [chat(['per_coCEO', 'per_c'])];
  await answer(2, [b, c]);
  assert.equal(links.length, 2, 'the obsolete list is ignored even before the latest reply');
  conversations.value = [];
  assert.equal(links[1]!.closed, true);
  assert.equal(peopleUnlinked.peek().size, 0);
  calls.value = [{ ...calls.value[0]!, device: 'still live' }];
  await answer(3, [c]);
  assert.equal(asks.length, 4);
  assert.equal(links.length, 2);
  conversations.value = [chat(['per_coCEO', 'per_c'])];
  await answer(4, [c]);
  conversations.value = [{ ...chat(['per_coCEO', 'per_c']), archivedAt: 1 }];
  assert.equal(links[2]!.closed, true);
  session.value = { kind: 'person', secure: true, allowedMethods: ['calls.peers'] };
  conversations.value = [chat(['human', 'per_c'])];
  await answer(5, [c]);
  conversations.value = [chat(['per_c'])];
  assert.equal(links[3]!.closed, true, 'a person session lost its own projected row');
});

test('mute is said to each peer once its channel is open, and theirs is told; an app that never says it counts as not muted', async () => {
  const peers: FakePeer[] = [];
  const told: Array<true | undefined> = [];
  const audio = new PeopleAudio({
    peer: () => { const peer = new FakePeer(); peers.push(peer); return peer; },
    mic: async () => ({ getAudioTracks: () => [], getTracks: () => [] }) as unknown as MediaStream,
    play: () => undefined, send: async () => true, wait: async () => undefined,
    media: (_id, media) => { if (media) told.push(media.muted); },
  });
  audio.setMuted(true);
  audio.update('a', [{ id: 'b', name: 'Mia' }]);
  for (let round = 0; round < 10; round++) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const channel = peers[0].channel!;
  const sent: string[] = [];
  channel.send = (data) => { sent.push(data); };
  assert.equal(sent.length, 0, 'nothing before the channel is open');
  channel.readyState = 'open';
  channel.onopen?.();
  audio.setMuted(true);
  audio.setMuted(false);
  assert.deepEqual(sent.filter((line) => line.startsWith('mute')), ['mute:1', 'mute:0']);
  channel.onmessage?.({ data: '0:off' });
  channel.onmessage?.({ data: 'mute:1' });
  channel.onmessage?.({ data: 'mute:2' });
  channel.onmessage?.({ data: 'mute:0' });
  assert.deepEqual(told, [undefined, true, undefined]);
  assert.equal(peers[0].channels.length, 1, 'no side channel unless asked for');
  audio.close();
});

test('each link needs its own opt-in before a camera goes out alongside a screen, including after a reconnect', async () => {
  const { audio, peers, settle } = rig({ both: true });
  const screen = { kind: 'screen' as const, track: { kind: 'video' } as MediaStreamTrack };
  const camera = { kind: 'camera' as const, track: { kind: 'video' } as MediaStreamTrack };
  audio.setVideo(screen, camera);
  audio.update('a', [{ id: 'b', name: 'Sam' }, { id: 'c', name: 'Jo' }]);
  await settle();
  const [modern, old] = peers;
  const open = (peer: FakePeer) => {
    const channel = peer.channel!;
    const sent: string[] = [];
    channel.send = (data) => { sent.push(data); };
    channel.readyState = 'open';
    channel.onopen?.();
    assert.deepEqual(sent, ['0:screen', 'takes:both']);
    assert.equal(peer.slots[3].track, screen.track);
    assert.deepEqual(peer.slots[2].replaced, [], 'not even a single frame of the camera before opt-in');
    return sent;
  };
  const said = open(modern), legacy = open(old);
  old.channel!.onmessage?.({ data: 'takes:720' });
  modern.channel!.onmessage?.({ data: 'takes:both' });
  modern.channel!.onmessage?.({ data: 'takes:both' });
  await settle();
  assert.equal(modern.slots[2].track, camera.track);
  assert.deepEqual(said.slice(2), ['0:both']);
  audio.setVoice({ kind: 'audio' } as MediaStreamTrack);
  await settle();
  assert.equal(said.at(-1), '1:both');
  assert.equal(legacy.at(-1), '1:screen');
  assert.deepEqual(old.slots[2].replaced, []);
  audio.setVoice(null);
  modern.channel!.close();
  await settle();
  assert.equal(modern.slots[2].track, null);
  audio.receive('b', { op: 'hello' });
  await settle();
  const next = peers.at(-1)!;
  open(next);
  modern.channel!.onmessage?.({ data: 'takes:both' });
  await settle();
  assert.deepEqual(next.slots[2].replaced, []);
  audio.setVideo(camera);
  await settle();
  assert.equal(old.slots[2].track, camera.track, 'stopping the screen restores the camera for old apps too');
  assert.deepEqual(legacy.slice(2), ['1:screen', '0:screen', '0:camera']);
  audio.setVideo(screen, camera);
  await settle();
  assert.equal(old.slots[2].track, null, 'starting a screen takes the live camera off a legacy connection');
  assert.equal(old.slots[3].track, screen.track);
  assert.equal(legacy.at(-1), '0:screen');
  audio.close();
});

for (const persistent of [false, true]) {
  test('legacy camera detach is refused ' + (persistent ? 'twice: replace only that link' : 'once: retry'), async (t) => {
    const { audio, peers, track, settle } = rig({ both: true });
    t.after(() => audio.close());
    const screen = { kind: 'screen' as const, track: { kind: 'video' } as MediaStreamTrack };
    const camera = { kind: 'camera' as const, track: { kind: 'video', readyState: 'live' } as MediaStreamTrack };
    audio.setVideo(camera);
    audio.update('a', [{ id: 'b', name: 'Sam' }, { id: 'c', name: 'Jo' }]);
    await settle();
    const [modern, old] = peers;
    modern.channel!.onmessage?.({ data: 'takes:both' });
    const sender = old.slots[2].sender, replace = sender.replaceTrack;
    let attempts = 0;
    sender.replaceTrack = async (next) => {
      if (!next && (++attempts === 1 || persistent)) throw new Error('refused');
      await replace(next);
    };
    audio.setVideo(screen, camera);
    await settle();
    assert.equal(attempts, 2);
    assert.equal(old.closed, persistent);
    const current = peers.at(-1)!;
    assert.equal(current.slots[2].track, null);
    assert.equal(current.slots[3].track, screen.track);
    assert.equal(modern.closed, false);
    assert.equal(modern.slots[2].track, camera.track);
    assert.equal(modern.slots[3].track, screen.track);
    assert.equal(track.stopped, false);
    assert.equal(peers.length, persistent ? 3 : 2);
  });
}

test('do not announce a camera that failed to attach after a screen stop', async (t) => {
  const { audio, peers, settle } = rig({ both: true });
  t.after(() => audio.close());
  const camera = { kind: 'camera' as const, track: {} as MediaStreamTrack };
  audio.setVideo({ kind: 'screen', track: {} as MediaStreamTrack }, camera);
  audio.update('a', [{ id: 'b', name: 'Sam' }]);
  await settle();
  const old = peers[0], channel = old.channel!, sent: string[] = [];
  channel.send = (data) => { sent.push(data); };
  channel.readyState = 'open';
  channel.onopen?.();
  old.slots[2].sender.replaceTrack = async () => { throw new Error('refused'); };
  audio.setVideo(camera);
  await settle();
  assert.equal(old.slots[3].track, null);
  assert.deepEqual(sent, ['0:screen', 'takes:both', '0:off']);
  assert.equal(peers.length, 1);
});

test('the side channel: open once, text both ways, gone with the peer', async () => {
  const peers: FakePeer[] = [];
  const opened: Array<[string, boolean]> = [];
  const got: string[] = [];
  let send: ((text: string) => boolean) | null = null;
  const audio = new PeopleAudio({
    peer: () => { const peer = new FakePeer(); peers.push(peer); return peer; },
    mic: async () => ({ getAudioTracks: () => [], getTracks: () => [] }) as unknown as MediaStream,
    play: () => undefined, send: async () => true, wait: async () => undefined,
    side: { open: (id, line) => { send = line; opened.push([id, line !== null]); }, message: (_id, text) => { got.push(text); } },
  });
  audio.update('a', [{ id: 'b', name: 'Mia' }]);
  for (let round = 0; round < 10; round++) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const [, side] = peers[0].channels;
  const sent: string[] = [];
  side.send = (data) => { sent.push(data); };
  assert.deepEqual(opened, []);
  side.readyState = 'open';
  side.onopen?.();
  side.onopen?.();
  assert.equal(send!('hello'), true);
  side.onmessage?.({ data: 'back' });
  side.onmessage?.({ data: new ArrayBuffer(2) });
  assert.deepEqual([opened, sent, got], [[['b', true]], ['hello'], ['back']]);
  const last = send!;
  audio.update('a', []);
  assert.deepEqual(opened.at(-1), ['b', false]);
  assert.equal(last('late'), false);
  audio.close();
});

/** Its offers carry an ICE name each, like the browser's. */
class NamedPeer extends FakePeer {
  static made = 0;
  readonly name = `ice${++NamedPeer.made}`;
  override async createOffer() { const offer = await super.createOffer(); return { ...offer, sdp: `${offer.sdp}\r\na=ice-ufrag:${this.name}\r\n` }; }
}

test('a hello and an offer that cross: the first offer\'s answer is not put on the second; an app that names no offer is taken as before', async () => {
  const a = watched({ peer: () => new NamedPeer() });
  a.audio.update(A, [{ id: B, name: 'Momo' }]);
  await a.settle();
  a.audio.receive(B, { op: 'hello' });
  await a.settle();
  const offers = a.sent.flatMap(([, data]) => (data.op === 'offer' ? [data.sdp] : []));
  assert.equal(offers.length, 2);

  const b = watched();
  b.audio.update(B, [{ id: A, name: 'Dominik' }]);
  for (const sdp of offers) { b.audio.receive(A, { op: 'offer', sdp }); await b.settle(); }
  const answers = b.sent.flatMap(([, data]) => (data.op === 'answer' ? [data] : []));
  assert.equal(answers.length, 2);

  a.audio.receive(B, answers[0]);
  await a.settle();
  assert.equal(a.peers[1].remote.length, 0, 'late: it is for the connection that is closed');
  a.audio.receive(B, answers[1]);
  await a.settle();
  assert.deepEqual(a.peers[1].remote.map((entry) => entry.type), ['answer']);

  a.audio.receive(B, { op: 'hello' });
  await a.settle();
  a.audio.receive(B, { op: 'answer', sdp: SDP });
  await a.settle();
  assert.deepEqual(a.peers[2].remote.map((entry) => entry.type), ['answer']);
});

/** A channel as Chromium hands it to the answerer: it says open, but what is sent before `able` is lost without an error. */
class EarlyChannel extends FakeChannel {
  override readyState = 'open';
  able = false;
  readonly arrivedThere: string[] = [];
  override send(data: string) { if (this.able) this.arrivedThere.push(data); }
}

for (const heard of [true, false]) {
  test(`a channel the far side made: the first word waits until it can be sent (${heard ? 'the far side is heard on it' : 'the far side says nothing'})`, async () => {
    const waits: Array<{ ms: number; end(): void }> = [];
    let peer!: FakePeer;
    const audio = new PeopleAudio({
      peer: () => (peer = new FakePeer()),
      mic: async () => ({ getAudioTracks: () => [], getTracks: () => [] }) as unknown as MediaStream,
      play: () => undefined, send: async () => true, wait: (ms) => new Promise((end) => { waits.push({ ms, end }); }),
      side: { open: (_id, send) => { send?.('label'); }, message: () => undefined },
    });
    const settle = async () => { for (let round = 0; round < 10; round++) await new Promise<void>((resolve) => setTimeout(resolve, 0)); };
    // A bare audio SDP has nowhere to put a screen. Negotiate the same slots as the real offerer.
    const far = rig();
    far.audio.update(A, [{ id: B, name: 'Momo' }]);
    await far.settle();
    const offer = far.sent[0]![1];
    assert.equal(offer.op, 'offer');
    far.audio.close();
    audio.setMuted(true);
    audio.update(B, [{ id: A, name: 'Dominik' }]);
    audio.receive(A, offer);
    await settle();
    const media = new EarlyChannel('autark-media-state-v1'), side = new EarlyChannel('autark-guests-v1');
    for (const channel of [media, side]) (peer as { ondatachannel?: (event: { channel: FakeChannel }) => void }).ondatachannel?.({ channel });
    audio.setVideo({ kind: 'screen', track: { kind: 'video', getSettings: () => ({}) } as unknown as MediaStreamTrack });
    await settle();
    assert.equal(peer.slots[3]?.track?.kind, 'video', 'screen already installed when the first word goes out');
    media.able = side.able = true;
    if (heard) { media.onmessage?.({ data: '0:off' }); side.onmessage?.({ data: '{}' }); }
    for (const one of waits.splice(0)) if (one.ms === ARRIVED_MS) one.end();
    await settle();
    assert.deepEqual([media.arrivedThere, side.arrivedThere], [['mute:1', '0:screen'], ['label']]);
    audio.close();
  });
}

test('mute while another microphone is swapped in: the old one, which is still sent, falls silent too', async () => {
  const { audio, peers, track, settle } = rig();
  audio.update(A, [{ id: B, name: 'Momo' }]);
  await settle();
  const slot = peers[0].slots[0];
  let done = () => {};
  slot.sender.replaceTrack = (next) => new Promise<void>((resolve) => { done = () => { slot.track = next; resolve(); }; });
  const next = { enabled: true, stop() {} };
  const swapped = audio.setMic({ getAudioTracks: () => [next], getTracks: () => [next] } as unknown as MediaStream);
  audio.setMuted(true);
  await settle();
  assert.deepEqual([slot.track as unknown === track, track.enabled, next.enabled], [true, false, false], 'nobody hears either of them');
  audio.setMuted(false);
  await settle();
  assert.deepEqual([track.enabled, next.enabled], [true, true]);
  done();
  await swapped;
  assert.equal(slot.track as unknown, next);
  audio.close();
});

test('another microphone: every connection sends it, muted or not as before; one that still opens takes it; one that went out without a microphone is made anew', async () => {
  const mic = () => { const track = { enabled: true, stop() {} }; return { track, stream: { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream }; };
  const { audio, peers, track, settle } = rig();
  audio.setMuted(true);
  audio.update(A, [{ id: B, name: 'Momo' }]);
  await settle();
  const next = mic();
  await audio.setMic(next.stream);
  await settle();
  assert.deepEqual([peers.length, peers[0].slots[0].track, next.track.enabled], [1, next.track, false], 'swapped on the same connection, still muted');
  assert.equal(track.enabled, false);
  audio.receive(B, { op: 'hello' });
  const last = mic();
  await audio.setMic(last.stream); // while that connection still waits for its microphone
  await settle();
  assert.deepEqual([peers.length, peers[1].slots[0].track], [2, last.track], 'a later connection carries the newest');

  const deaf = rig({ mic: false });
  deaf.audio.update(A, [{ id: B, name: 'Momo' }]);
  await deaf.settle();
  assert.deepEqual([deaf.peers[0].tracks, deaf.peers[0].recvOnly], [0, 1]);
  const found = mic();
  await deaf.audio.setMic(found.stream);
  await deaf.settle();
  assert.deepEqual([deaf.peers.length, deaf.peers[0].closed, deaf.peers[1].slots[0].track], [2, true, found.track]);
  deaf.audio.close();
  await deaf.audio.setMic(mic().stream);
  assert.equal(deaf.peers.length, 2, 'after leaving nothing is made');
});
