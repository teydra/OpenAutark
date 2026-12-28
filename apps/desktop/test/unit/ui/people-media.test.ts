// Meetings v2: video and the agents' voice on the people-audio connections (ui/chat/call/people-media.ts, people-call.ts,
// voice-out.ts) with fake peers wired to each other through the runtime's signal check – a camera turned on after connecting
// arrives without a second offer and is capped, screen off removes it, a closed peer's entries go, the voice gets its own
// slot and is never sent back, mute is the microphone's alone, a share on a one-to-one call stays for the agent, who is
// speaking is held briefly, who is not connected is named until one of their devices is, and tileKey names a roster member as both signals do on the holder's PC and on a joiner's.
// Owns: these assertions only. Never: a real browser or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callPeople, callRoster } from '../../../src/runtime/calls/live/call-people.ts';
import { callSignal, type CallRecord, type CallSignal } from '../../../src/shared/model/call.ts';
import type { CallLiveState } from '../../../src/shared/model/call-live.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { callsOfTwo, peerKey, peopleHeard, PeopleSeen, peopleSpeaking, peopleUnlinked, peopleVideo, peopleWatching, SPEAKING_HOLD_MS, tileKey, videoFor } from '../../../src/ui/chat/call/people-call.ts';
import { PeopleAudio } from '../../../src/ui/chat/call/people-audio.ts';
import { LOOK_MS } from '../../../src/ui/chat/call/people-large.ts';
import { handheld, PeerSlots, scaleDown, type PeerMedia } from '../../../src/ui/chat/call/people-media.ts';
import { callShare } from '../../../src/ui/chat/call/call-view.ts';
import { dropLive, putLive } from '../../../src/ui/calls/call-live-store.ts';
import { recordKey } from '../../../src/ui/chat/composer/record-take.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { negotiated, session } from '../../../src/ui/lib/session.ts';
import { openVoiceOut, peerVoiced, voiceOut } from '../../../src/ui/chat/call/voice-out.ts';
import { conversations } from '../../../src/ui/lib/store.ts';
import { FakeChannel, FakePeer } from '../../helpers/fake-rtc.ts';

const A = 'pc_a/device:pc';
const B = 'pc_b/device:pc';
const CHAT = 'ch_room';

const track = (kind: 'audio' | 'video', size: { width?: number; height?: number } = {}) => {
  const one = { kind, enabled: true, stopped: false, stop: () => { one.stopped = true; }, getSettings: () => size };
  return one as unknown as MediaStreamTrack;
};
/** Read fresh: an earlier assertion would narrow the signal's value. */
const videos = () => peopleVideo.value;
const settle = async () => { for (let round = 0; round < 30; round++) await new Promise<void>((resolve) => setImmediate(resolve)); };

/** Two windows, A (the smaller id, offers) and B, whose signals pass the runtime's check; B's received media goes into the page's signals. */
function pair(large: { alex?: boolean; sam?: boolean } = {}) {
  const side = (me: string, name: string) => {
    const peers: FakePeer[] = [];
    const sent: CallSignal[] = [];
    const media: Array<PeerMedia | null> = [];
    const played: string[] = [];
    const looks: Array<() => void> = [];
    const mic = track('audio');
    const stream = { getAudioTracks: () => [mic], getTracks: () => [mic] } as unknown as MediaStream;
    return { me, name, peers, sent, media, played, looks, mic, stream };
  };
  const a = side(A, 'Alex');
  const b = side(B, 'Sam');
  const seen = new PeopleSeen();
  const make = (own: typeof a, other: () => PeopleAudio, takes = false, hears?: string) => new PeopleAudio({
    large: takes, both: true,
    peer: () => { const peer = new FakePeer(true); own.peers.push(peer); return peer; },
    mic: async () => own.stream,
    play: (_id, stream) => { if (stream) own.played.push((stream as unknown as { id: string }).id); },
    media: (id, media) => { own.media.push(media); if (hears) seen.media(`call_1 ${id}`, 'call_1', CHAT, hears, media, { from: id, name: own.name }); },
    stream: (one) => ({ id: (one as unknown as { id: string }).id, getTracks: () => [one] }) as unknown as MediaStream,
    send: async (_to, data) => {
      own.sent.push(data);
      const checked = callSignal(JSON.parse(JSON.stringify(data)));
      assert.ok(checked, 'the runtime passes it');
      queueMicrotask(() => other().receive(own.me, checked));
      return true;
    },
    wait: (ms) => (ms === LOOK_MS ? new Promise((resolve) => { own.looks.push(resolve); }) : Promise.resolve()),
  });
  const alex: PeopleAudio = make(a, () => sam, large.alex);
  const sam: PeopleAudio = make(b, () => alex, large.sam, 'leg:Alex');
  const connect = async (beforeOpen?: (answerer: FakePeer) => void) => {
    sam.update(B, [{ id: A, name: 'Alex' }]);
    alex.update(A, [{ id: B, name: 'Sam' }]);
    await settle();
    const [left, right] = [a.peers.at(-1)!, b.peers.at(-1)!];
    const wire = (from: FakePeer, to: FakePeer) => from.slots.forEach((slot, at) => {
      const remote = to.remoteTracks[at];
      if (!remote) return;
      const update = (track: MediaStreamTrack | null) => { remote.muted = !track; remote.dispatchEvent(new Event(track ? 'unmute' : 'mute')); };
      slot.changed = update;
      update(slot.track);
    });
    wire(left, right); wire(right, left);
    beforeOpen?.(right);
    const local = left.channel!;
    const remote = new FakeChannel(local.label);
    local.other = remote; remote.other = local;
    // Chromium can dispatch datachannel at the answerer with readyState already open.
    local.readyState = remote.readyState = 'open';
    right.ondatachannel?.({ channel: remote });
    local.onopen?.();
  };
  const close = async () => { alex.close(); sam.close(); await settle(); };
  return { a, b, alex, sam, connect, close };
}

test('a camera turned on after connecting arrives without a new offer, capped; screen takes its place; off removes it', async () => {
  const t = pair();
  await t.connect();
  const [from, to] = [t.a.peers.at(-1)!, t.b.peers.at(-1)!];
  assert.deepEqual(from.getTransceivers().map((slot) => [slot.kind, slot.direction]), [['audio', 'sendrecv'], ['audio', 'sendrecv'], ['video', 'sendrecv'], ['video', 'sendrecv']]);
  assert.deepEqual(to.getTransceivers().map((slot) => [slot.kind, slot.mid]), [['audio', '0'], ['audio', '1'], ['video', '2'], ['video', '3']], 'the answerer takes the offered slots');
  assert.deepEqual(videos(), []);
  assert.equal(callSignal({ op: 'media', voice: true, video: 'camera' }), undefined);
  const offers = from.offers;

  const camera = track('video', { width: 1280, height: 720 });
  t.alex.setVideo({ kind: 'camera', track: camera });
  await settle();
  assert.equal(from.getTransceivers()[2].track, camera);
  assert.deepEqual(from.getTransceivers()[2].parameters.encodings, [{ maxBitrate: 600_000, maxFramerate: 15, scaleResolutionDownBy: 2 }]);
  assert.deepEqual(videos().map((one) => [one.callId, one.personId, one.kind]), [['call_1', 'leg:Alex', 'camera']]);
  assert.equal((videos()[0].stream as unknown as { id: string }).id, 'remote-2');
  assert.equal(from.offers, offers, 'no second negotiation');

  const screen = track('video', { width: 2560, height: 1440 });
  t.alex.setVideo({ kind: 'screen', track: screen });
  await settle();
  assert.equal(videos()[0].kind, 'screen');
  assert.deepEqual(from.getTransceivers()[3].parameters.encodings, [{ maxBitrate: 1_500_000, maxFramerate: 8, scaleResolutionDownBy: 2 }]);
  assert.equal(from.getTransceivers()[3].parameters.degradationPreference, 'maintain-resolution');

  t.alex.setVideo(null);
  await settle();
  assert.deepEqual(videos(), []);
  assert.equal(from.getTransceivers()[2].track, null);
  assert.equal((camera as unknown as { stopped: boolean }).stopped, false, 'the share\'s track stays call-view\'s');
  await t.close();
});

test('a camera that is on before the other joins arrives with the connection; a peer that leaves takes its entries along', async () => {
  const t = pair();
  t.alex.setVideo({ kind: 'camera', track: track('video') });
  await t.connect();
  assert.equal(videos().length, 1);
  t.sam.update(B, []);
  await settle();
  assert.deepEqual(videos(), []);
  assert.equal(t.b.media.at(-1), null);
  await t.close();
});

test('the agents\' voice goes on its own slot, is heard apart from the person, is never sent back, and Mute leaves it', async () => {
  const t = pair();
  await t.connect();
  const [from, to] = [t.a.peers.at(-1)!, t.b.peers.at(-1)!];
  const voice = track('audio');
  t.alex.setVoice(voice);
  await settle();
  assert.equal(from.getTransceivers()[1].track, voice);
  assert.equal(from.getTransceivers()[0].track, t.a.mic, 'the microphone stays on its own');
  assert.equal((t.b.media.at(-1)!.voice as unknown as { id: string }).id, 'remote-1');
  assert.equal(t.b.media.at(-1)!.voiced, true);
  assert.deepEqual(t.b.played, ['mic'], 'only the microphone is the person\'s sound (their level, their ring)');
  assert.deepEqual([...peerVoiced.value], [CHAT]);
  assert.deepEqual([to.getTransceivers()[1].track, to.getTransceivers()[0].track], [null, t.b.mic], 'what B sends is its own microphone, never the voice it hears');

  t.alex.setMuted(true);
  await settle();
  assert.deepEqual([(t.a.mic as unknown as { enabled: boolean }).enabled, (voice as unknown as { enabled: boolean }).enabled], [false, true]);

  // Chromium can keep the remote voice track unmuted after replaceTrack(null).
  from.slots[1].changed = undefined;
  t.alex.setVoice(null);
  await settle();
  assert.equal(t.b.media.at(-1)!.voice, undefined);
  assert.equal(t.b.media.at(-1)!.voiced, false);
  assert.deepEqual([...peerVoiced.value], []);
  await t.close();
});

test('an older app on the other side: its offer has the microphone alone and is answered as before', async () => {
  const t = pair();
  t.sam.update(B, [{ id: A, name: 'Alex' }]);
  await settle();
  const old = new FakePeer();
  old.addTrack(track('audio'));
  await old.setLocalDescription(await old.createOffer());
  t.sam.setVideo({ kind: 'camera', track: track('video') });
  t.sam.receive(A, { op: 'offer', sdp: old.localDescription!.sdp });
  await settle();
  assert.equal(t.b.peers.at(-1)!.getTransceivers().length, 1);
  assert.ok(t.b.sent.some((data) => data.op === 'answer'));
  await t.close();
});

test('the page shares only into a room or group call, and only the share of that chat', (t) => {
  const member = (memberId: string, kind: 'human' | 'agent') => ({ memberId, kind });
  const before = rpc.status.peek();
  rpc.status.value = 'open';
  session.value = { kind: 'owner', chatRefs: true, allowedMethods: [] } as unknown as typeof session.value;
  negotiated.value = session.value;
  t.after(() => {
    callShare.value = null;
    conversations.value = [];
    dropLive('call_one'); dropLive('call_two');
    negotiated.value = session.value = null;
    rpc.status.value = before;
  });
  conversations.value = [
    { id: CHAT, chatRef: 'ref:one', settings: { room: true }, members: [member('human', 'human')] },
    { id: 'ch_two', chatRef: 'ref:two', settings: {}, members: [member('human', 'human'), member('ext:x:1', 'human')] },
  ] as unknown as ConversationSummary[];
  const shown = track('video');
  const stream = { getVideoTracks: () => [shown] } as unknown as MediaStream;
  const show = (conversationId: string, callId: string, chatRef: string) => {
    putLive({ callId, conversationId, state: 'running', seq: 1 } as CallLiveState);
    callShare.value = { kind: 'screen', conversationId, callId, chatRef, scope: 'owner', author: recordKey(conversationId), stream };
  };
  show(CHAT, 'call_one', 'ref:one');
  assert.deepEqual(videoFor(CHAT, 'call_one'), { kind: 'screen', track: shown });
  assert.equal(videoFor(CHAT, 'another_call'), null, 'a new peer circle at the old number');
  assert.equal(videoFor('ch_two', 'call_two'), null, 'not this chat\'s share');
  show('ch_two', 'call_two', 'ref:two');
  assert.equal(videoFor('ch_two', 'call_two'), null, 'a one-to-one call: the share is for the agent');
});

const SMALL = [{ maxBitrate: 600_000, maxFramerate: 15, scaleResolutionDownBy: 2 }];
const LARGE = [{ maxBitrate: 1_700_000, maxFramerate: 30, scaleResolutionDownBy: 1 }];
const camera = () => track('video', { width: 1280, height: 720 });
type Side = ReturnType<typeof pair>['a'];
/** What this side's camera is sent as now. */
const cameraOf = (side: Side) => side.peers.at(-1)!.getTransceivers()[2].parameters.encodings;
/** The next look at this side's line, which carries `line` bits per second by then. */
async function look(side: Side, line: number | undefined) {
  side.peers.at(-1)!.line = line;
  assert.equal(side.looks.length, 1, 'one look at a time');
  side.looks.shift()!();
  await settle();
}

test('camera and screen share one connection but stop separately, with the smaller camera while sharing', async () => {
  const t = pair({ sam: true });
  const face = { kind: 'camera' as const, track: camera() };
  const display = { kind: 'screen' as const, track: track('video', { width: 2560, height: 1440 }) };
  const voice = track('audio');
  await t.connect();
  const from = t.a.peers.at(-1)!;
  from.line = 3_000_000;
  t.alex.setAlone(true);
  t.alex.setVideo(face);
  await settle();
  assert.deepEqual(cameraOf(t.a), LARGE);
  t.alex.setVideo(display, face);
  t.alex.setVoice(voice);
  t.alex.setMuted(true);
  await settle();
  const both = t.b.media.at(-1)!;
  assert.deepEqual([both.video?.kind, both.video?.stream.id, both.extraCamera?.kind, both.extraCamera?.stream.id],
    ['screen', 'remote-3', 'camera', 'remote-2']);
  assert.deepEqual([both.voiced, both.voice?.id, both.muted], [true, 'remote-1', true]);
  assert.deepEqual(from.slots.map((slot) => slot.track), [t.a.mic, voice, face.track, display.track]);
  assert.deepEqual([t.a.mic.enabled, voice.enabled], [false, true]);
  assert.deepEqual(cameraOf(t.a), [{ maxBitrate: 250_000, maxFramerate: 10, scaleResolutionDownBy: 4 }]);
  assert.deepEqual(from.slots[3].parameters.encodings, [{ maxBitrate: 1_500_000, maxFramerate: 8, scaleResolutionDownBy: 2 }]);

  t.alex.setVideo(face);
  await settle();
  assert.equal(t.b.media.at(-1)?.video?.stream, both.extraCamera?.stream);
  assert.equal(t.b.media.at(-1)?.extraCamera, undefined);
  assert.equal(from.slots[3].track, null);
  assert.deepEqual(from.slots[2].replaced, [face.track], 'camera stayed live throughout');
  await look(t.a, 3_000_000);
  assert.deepEqual(cameraOf(t.a), LARGE);

  t.alex.setVideo(display, face);
  await settle();
  t.alex.setVideo(display);
  await settle();
  assert.equal(t.b.media.at(-1)?.video?.stream, both.video?.stream);
  assert.equal(t.b.media.at(-1)?.extraCamera, undefined);
  assert.equal(from.slots[2].track, null);
  assert.deepEqual(from.slots[3].replaced, [display.track, null, display.track]);
  assert.equal(from.offers, 1);
  assert.equal(t.b.media.at(-1)?.voice, both.voice);
  await t.close();
});

test('both captures already on at the answerer: screen alone until the channel says otherwise', async () => {
  const t = pair();
  const face = { kind: 'camera' as const, track: camera() };
  const display = { kind: 'screen' as const, track: track('video') };
  t.sam.setVideo(display, face);
  await t.connect((peer) => {
    assert.deepEqual(peer.slots[2].replaced, []);
    assert.equal(peer.slots[3].track, display.track);
  });
  const from = t.b.peers.at(-1)!;
  await settle();
  assert.equal(from.slots[2].track, face.track);
  assert.equal(t.a.media.at(-1)?.video?.kind, 'screen');
  assert.equal(t.a.media.at(-1)?.extraCamera?.kind, 'camera');
  t.sam.setVideo(null);
  await settle();
  assert.deepEqual(from.slots.slice(2).map((slot) => slot.track), [null, null]);
  assert.equal(t.a.media.at(-1)?.video, undefined);
  assert.equal(t.a.media.at(-1)?.extraCamera, undefined);
  await t.close();
});

test('the camera goes out in 720p while it goes to one device alone that takes it, small again with a second one; a screen stays as it is', async () => {
  const t = pair({ sam: true });
  await t.connect();
  await settle();
  t.a.peers.at(-1)!.line = t.b.peers.at(-1)!.line = 3_000_000;
  t.alex.setVideo({ kind: 'camera', track: camera() });
  await settle();
  assert.deepEqual(cameraOf(t.a), SMALL, 'nobody said that Sam is the only one');
  t.alex.setAlone(true);
  await settle();
  assert.deepEqual(cameraOf(t.a), LARGE);
  t.alex.setAlone(false);
  await settle();
  assert.deepEqual(cameraOf(t.a), SMALL, 'a second one came');
  t.alex.setAlone(true);
  t.alex.setVideo({ kind: 'screen', track: track('video', { width: 2560, height: 1440 }) });
  await settle();
  assert.deepEqual(t.a.peers.at(-1)!.getTransceivers()[3].parameters.encodings, [{ maxBitrate: 1_500_000, maxFramerate: 8, scaleResolutionDownBy: 2 }]);

  // Alex did not say that he takes it (a phone, an older app): Sam's camera stays small for him
  t.sam.setAlone(true);
  t.sam.setVideo({ kind: 'camera', track: camera() });
  await settle();
  assert.deepEqual(cameraOf(t.b), SMALL);
  assert.equal(t.b.looks.length, 0, 'and nobody looks at that line');
  await t.close();
});

test('the camera follows its line: small on a thin one, large once it carries that, small again when it no longer does', async () => {
  const t = pair({ sam: true });
  await t.connect();
  await settle();
  t.a.peers.at(-1)!.line = 1_100_000;
  t.alex.setAlone(true);
  t.alex.setVideo({ kind: 'camera', track: camera() });
  await settle();
  assert.deepEqual(cameraOf(t.a), SMALL, 'a line of 1 Mbit/s: the sound would come later');
  await look(t.a, 1_150_000);
  assert.deepEqual(cameraOf(t.a), SMALL);
  await look(t.a, 1_400_000);
  assert.deepEqual(cameraOf(t.a), LARGE, 'the line got better');
  await look(t.a, 3_000_000);
  assert.deepEqual(cameraOf(t.a), LARGE);
  for (const line of [900_000, 900_000]) { await look(t.a, line); assert.deepEqual(cameraOf(t.a), LARGE, 'a dip'); }
  await look(t.a, 900_000);
  assert.deepEqual(cameraOf(t.a), SMALL, 'the line got worse');

  t.alex.setVideo(null);
  await look(t.a, 3_000_000);
  assert.equal(t.a.looks.length, 0, 'without a camera nobody looks at the line');
  await t.close();
});

test('a camera that goes back to small loses what the browser had cut from the large one', async () => {
  const t = pair({ sam: true });
  await t.connect();
  await settle();
  // Chromium drops its cuts (a smaller size, fewer pictures) only when the preference changes to or from 'balanced'
  const preference = () => t.a.peers.at(-1)!.getTransceivers()[2].parameters.degradationPreference;
  t.a.peers.at(-1)!.line = 3_000_000;
  t.alex.setAlone(true);
  t.alex.setVideo({ kind: 'camera', track: camera() });
  await settle();
  assert.deepEqual([cameraOf(t.a), preference()], [LARGE, 'maintain-framerate']);
  for (let i = 0; i < 3; i++) await look(t.a, 300_000);
  assert.deepEqual([cameraOf(t.a), preference()], [SMALL, 'balanced']);
  await t.close();
});

for (const why of ['the camera was off', 'a second one was there'] as const) {
  test('a large camera has to show again that its line carries it once ' + why + ' for less than a look', async () => {
    const t = pair({ sam: true });
    await t.connect();
    await settle();
    t.a.peers.at(-1)!.line = 3_000_000;
    t.alex.setAlone(true);
    t.alex.setVideo({ kind: 'camera', track: camera() });
    await settle();
    await look(t.a, 3_000_000);
    assert.deepEqual(cameraOf(t.a), LARGE, 'the line held');
    if (why === 'the camera was off') { t.alex.setVideo(null); t.alex.setVideo({ kind: 'camera', track: camera() }); }
    else { t.alex.setAlone(false); t.alex.setAlone(true); }
    await settle();
    await look(t.a, 300_000);
    assert.deepEqual(cameraOf(t.a), SMALL, 'the line got thin meanwhile');
    await look(t.a, 3_000_000);
    assert.deepEqual(cameraOf(t.a), LARGE, 'that was no failed try: no pause before the next');
    await t.close();
  });
}

test('a browser that does not estimate its line sends the small camera', async () => {
  const t = pair({ sam: true });
  await t.connect();
  t.alex.setAlone(true);
  t.alex.setVideo({ kind: 'camera', track: camera() });
  await settle();
  await look(t.a, undefined);
  assert.deepEqual(cameraOf(t.a), SMALL);
  await t.close();
});

test('Sam says that he takes 720p after Alex knew they are two: the camera grows then', async () => {
  const t = pair({ sam: true });
  t.alex.setAlone(true);
  t.alex.setVideo({ kind: 'camera', track: camera() });
  await t.connect();
  await settle();
  await look(t.a, 3_000_000);
  assert.deepEqual(cameraOf(t.a), LARGE);
  await t.close();
});

test('callsOfTwo: one device at the other end, guests counted with the members, each call for itself; one that cannot be reached does not count', () => {
  const link = (state: 'connecting' | 'connected' | 'failed') => ({ state });
  const of = (...links: Array<[string, ReturnType<typeof link>]>) => [...callsOfTwo(links)];
  assert.deepEqual(of(), []);
  assert.deepEqual(of(['call_1 pc_b/device:pc', link('connecting')]), ['call_1']);
  assert.deepEqual(of(['call_1 pc_b/device:pc', link('connected')], ['call_1 guest_1', link('connecting')]), []);
  assert.deepEqual(of(['call_1 pc_b/device:pc', link('connected')], ['call_1 guest_1', link('failed')]), ['call_1']);
  assert.deepEqual(of(['call_1 pc_b/device:pc', link('connected')], ['call_2 pc_c/device:pc', link('connected')]), ['call_1', 'call_2']);
});

test('handheld: a phone or tablet by its name or by touch as its first pointer, not a PC', () => {
  assert.equal(handheld('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/158.0 Safari/537.36', false), false);
  assert.equal(handheld('Mozilla/5.0 (Linux; Android 16) Chrome/158.0 Mobile Safari/537.36', false), true);
  assert.equal(handheld('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/20.0 Safari/605.1.15', true), true, 'an iPad calls itself a Mac');
});

test('scaleDown fits a camera into 640×360 and a screen into 1280 wide, never up', () => {
  assert.equal(scaleDown('camera', { width: 1920, height: 1080 }), 3);
  assert.equal(scaleDown('camera', { width: 720, height: 1280 }), 2, 'a phone held upright: 360×640');
  assert.equal(scaleDown('camera', { width: 320, height: 240 }), 1);
  assert.equal(scaleDown('screen', { width: 1280, height: 2000 }), 1);
  assert.equal(scaleDown('screen', {}), 1);
});

test('peopleSpeaking: set above speech level, held briefly through a gap, then cleared – also when the peer is gone', () => {
  const seen = new PeopleSeen();
  const level = { alex: 0 };
  seen.hear('call_1 a', 'leg:Alex', () => level.alex);
  seen.listen(1_000);
  assert.deepEqual([...peopleSpeaking.value], []);
  level.alex = 0.5;
  seen.listen(1_050);
  assert.deepEqual([...peopleSpeaking.value], ['leg:Alex']);
  level.alex = 0;
  seen.listen(1_050 + SPEAKING_HOLD_MS);
  assert.deepEqual([...peopleSpeaking.value], ['leg:Alex']);
  seen.listen(1_051 + SPEAKING_HOLD_MS);
  assert.deepEqual([...peopleSpeaking.value], []);
  level.alex = 0.5;
  seen.listen(2_000);
  seen.hear('call_1 a', 'leg:Alex', null);
  assert.deepEqual([...peopleSpeaking.value], []);
});

test('peopleUnlinked: whom this window has no connection to; one device of theirs that stands is enough', () => {
  const seen = new PeopleSeen();
  const now = () => Object.fromEntries(peopleUnlinked.value);
  seen.link('call_1 a', 'leg:Alex', 'connecting');
  seen.link('call_1 b', 'leg:Sam', 'failed');
  assert.deepEqual(now(), { 'leg:Alex': 'connecting', 'leg:Sam': 'failed' });
  seen.link('call_1 b2', 'leg:Sam', 'connecting');
  assert.deepEqual(now(), { 'leg:Alex': 'connecting', 'leg:Sam': 'connecting' }, 'a try that runs counts more than one that failed');
  seen.link('call_1 b2', 'leg:Sam', 'connected');
  assert.deepEqual(now(), { 'leg:Alex': 'connecting' });
  seen.link('call_1 a', 'leg:Alex', null);
  seen.link('call_1 b', 'leg:Sam', null);
  seen.link('call_1 b2', 'leg:Sam', null);
  assert.deepEqual(now(), {});
});

test('tileKey names a roster member as the call\'s state and the two signals do, on the holder\'s PC and on a joiner\'s', () => {
  const record = { id: 'call_1', participant: 'device:pc', name: 'office', person: 'Alex', pc: 'pc_a', startedAt: 1, lines: [], joined: [{ participant: 'device:pc', name: 'laptop', person: 'Sam', pc: 'pc_b' }] } as unknown as CallRecord;
  for (const [me, other] of [['Alex', 'Sam'], ['Sam', 'Alex']]) {
    const roster = callRoster(record, [], () => '', me);
    const keys = roster.map((one) => tileKey(one, me));
    assert.deepEqual([keys[roster.findIndex((one) => one.name === me)], keys[roster.findIndex((one) => one.name === other)]], ['human', `leg:${other}`]);
    assert.deepEqual([...keys].sort(), callPeople(record, me, { name: me }).map((person) => person.id).sort(), 'the ids the live state uses');
    // the other person's picture and level arrive under that key (people-call.ts: LEG_PERSON + the peer's name)
    assert.ok(keys.includes(`leg:${other}`));
  }
  assert.equal(tileKey({ kind: 'agent', id: 'ag_ava', name: 'Ava' }, 'Alex'), 'ag_ava');
});

test('a colleague whose PC has no profile name is nobody\'s "You": the roster names them by the device, as the sound that plays does', () => {
  const legs = (proven: boolean) => ({
    id: 'call_1', participant: 'device:pc', name: 'office', person: 'Alex', pc: 'pc_a', ...(proven ? { personId: 'user:1' } : {}), startedAt: 1, lines: [],
    joined: [{ participant: 'device:pc', name: 'laptop', pc: 'pc_b', ...(proven ? { personId: 'user:2' } : {}) }],
  }) as unknown as CallRecord;
  for (const proven of [true, false]) { // false: a row of an older app
    const onA = { pc: 'pc_a', ...(proven ? { personId: 'user:1' } : {}) };
    const onB = { pc: 'pc_b', ...(proven ? { personId: 'user:2' } : {}) };
    assert.deepEqual(callRoster(legs(proven), [], () => '', 'Alex', onA).map((one) => tileKey(one, 'Alex')), ['human', 'leg:laptop'], 'Alex sees who it is');
    assert.deepEqual(callRoster(legs(proven), [], () => '', 'You', onB).map((one) => tileKey(one, 'You')), ['leg:Alex', 'human'], 'on their own PC it is "You"');
    assert.deepEqual(callPeople(legs(proven), 'Alex', { ...onA, name: 'Alex' }).map(({ id, name }) => [id, name]), [['human', 'Alex'], ['leg:laptop', 'laptop']], 'and the live state says the same');
  }
});

test('peopleHeard: everybody whose sound plays in this window, silent or not, until it ends', () => {
  const seen = new PeopleSeen();
  const cleo = { callId: 'call_1', conversationId: CHAT, personId: 'leg:Cleo', name: 'Cleo' };
  const guest = { callId: 'call_1', conversationId: CHAT, personId: 'guest:7', name: 'Kim', guest: true as const };
  seen.plays('call_1 a', cleo);
  seen.plays('call_1 7', guest);
  assert.deepEqual(peopleHeard.value, [cleo, guest]);
  const before = peopleHeard.value;
  seen.plays('call_1 a', { ...cleo });
  seen.plays('call_1 nobody', null);
  assert.equal(peopleHeard.value, before, 'nothing new: the screen is not drawn again');
  seen.plays('call_1 a', null);
  assert.deepEqual(peopleHeard.value, [guest]);
  seen.plays('call_1 7', null);
  assert.deepEqual(peopleHeard.value, []);
});

test('peerKey: another device of the own person is their own tile, everybody else leg:<name> – also somebody with the same name and the seat in an outside meeting', () => {
  assert.equal(peerKey({ name: 'Alex', own: true }), 'human', 'their phone or a second PC of theirs');
  assert.equal(peerKey({ name: 'Galaxy S9', own: true }), 'human', 'a person without a name goes by the device');
  assert.equal(peerKey({ name: 'Sam' }), 'leg:Sam');
  assert.equal(peerKey({ name: 'You' }), 'leg:You', 'a name alone makes nobody the owner');
  assert.equal(peerKey({ name: 'Google Meet' }), 'leg:Google Meet', 'what the others say there is never metered as the owner');
});

test('the voice this device plays is one track, tapped per remote voice; a new session or close ends it', () => {
  const context = () => {
    const sent = track('audio');
    const gains: Array<{ gain: { value: number } }> = [];
    const node = () => ({ connect: () => undefined, disconnect: () => undefined });
    return {
      sent, gains,
      audio: {
        createMediaStreamDestination: () => ({ stream: { getAudioTracks: () => [sent] } }),
        createMediaStreamSource: node,
        createGain: () => { const gain = { ...node(), gain: { value: 1 } }; gains.push(gain); return gain; },
      } as unknown as AudioContext,
    };
  };
  const first = context();
  const out = openVoiceOut(CHAT, first.audio)!;
  assert.equal(voiceOut.value?.track, first.sent);
  const tap = out.tap({} as MediaStream)!;
  tap.mute(true);
  assert.equal(first.gains[0].gain.value, 0);
  const second = context();
  const next = openVoiceOut('ch_two', second.audio)!;
  assert.equal((first.sent as unknown as { stopped: boolean }).stopped, true);
  out.close();
  assert.equal(voiceOut.value?.conversationId, 'ch_two', 'an old close leaves the new one');
  next.close();
  assert.equal(voiceOut.value, null);
  const told: string[] = [];
  assert.equal(openVoiceOut(CHAT, null, (state) => told.push(state)), null);
  const broken = { createMediaStreamDestination: () => { throw new Error('not here'); } } as unknown as AudioContext;
  assert.equal(openVoiceOut(CHAT, broken, (state) => told.push(state)), null);
  assert.equal(openVoiceOut(CHAT, { createMediaStreamDestination: () => ({ stream: { getAudioTracks: () => [] } }) } as unknown as AudioContext, (state) => told.push(state)), null);
  assert.deepEqual(told, ['no-context', 'no-mix', 'no-mix'], 'a voice that does not go on to the others says so');
});

test('a suspended context never silences the voice for the others: it is woken, and until it runs the voice itself goes out', async () => {
  const sent = track('audio');
  const node = () => ({ connect: () => undefined, disconnect: () => undefined });
  const copy = track('audio');
  const remote = { getAudioTracks: () => [{ clone: () => copy }] } as unknown as MediaStream;
  const listeners = new Set<() => void>();
  let allowed = false;
  let asked = 0;
  const context = {
    state: 'suspended',
    resume: async () => { asked++; if (!allowed) throw new Error('not allowed'); context.state = 'running'; for (const tell of listeners) tell(); },
    addEventListener: (_type: string, tell: () => void) => { listeners.add(tell); },
    removeEventListener: (_type: string, tell: () => void) => { listeners.delete(tell); },
    createMediaStreamDestination: () => ({ stream: { getAudioTracks: () => [sent] } }),
    createMediaStreamSource: node,
    createGain: () => ({ ...node(), gain: { value: 1 } }),
  };
  const told: string[] = [];
  const out = openVoiceOut(CHAT, context as unknown as AudioContext, (state) => told.push(state))!;
  assert.deepEqual(told, ['suspended'], 'the state at the start');
  const tap = out.tap(remote)!;
  await settle();
  assert.ok(asked > 0, 'it is asked to run');
  assert.equal(voiceOut.value?.track, copy, 'the voice itself goes out');
  tap.mute(true);
  assert.equal(copy.enabled, false, 'a stop silences it there too');
  tap.mute(false);
  allowed = true;
  for (const tell of [...listeners]) tell();
  await settle();
  assert.equal(voiceOut.value?.track, sent, 'the running mix takes over');
  context.state = 'suspended'; // the phone suspends it during the call
  allowed = false;
  for (const tell of [...listeners]) tell();
  assert.equal(voiceOut.value?.track, copy);
  assert.deepEqual(told, ['suspended', 'running', 'suspended'], 'each change once');
  tap.off();
  assert.equal(voiceOut.value?.track, sent, 'a gone voice goes out no longer');
  assert.equal((copy as unknown as { stopped: boolean }).stopped, true);
  out.close();
  assert.equal(listeners.size, 0);
  assert.equal(voiceOut.value, null);
});

test('media control starts off, ignores invalid data and clears on close without another offer', async () => {
  const h = pair();
  await h.connect();
  const receiver = h.b.peers.at(-1)!;
  const sender = h.a.peers.at(-1)!;
  const channel = sender.channel!;
  assert.equal(h.b.media.at(-1)?.video, undefined);
  h.alex.setVideo({ kind: 'camera', track: track('video') });
  await settle();
  assert.equal(h.b.media.at(-1)?.video?.kind, 'camera');
  channel.send('{"kind":"screen","id":"other"}');
  assert.equal(h.b.media.at(-1)?.video?.kind, 'camera');
  h.alex.setVideo(null);
  await settle();
  assert.equal(h.b.media.at(-1)?.video, undefined);
  h.alex.setVideo({ kind: 'screen', track: track('video') });
  await settle();
  assert.equal(h.b.media.at(-1)?.video?.kind, 'screen');
  channel.other!.close();
  assert.equal(h.b.media.at(-1)?.video, undefined);
  assert.equal(sender.offers, 1);
  assert.equal(receiver.offers, 0);
  await h.close();
});

test('an already-open answerer channel publishes its current video state without waiting for open', async () => {
  const h = pair();
  h.sam.setVideo({ kind: 'screen', track: track('video') });
  await h.connect();
  assert.equal(h.a.media.at(-1)?.video?.kind, 'screen');
  await h.close();
});

test('a message on the channel of a connection that a hello replaced changes nothing', async () => {
  const h = pair();
  h.alex.setVideo({ kind: 'screen', track: track('video') });
  await h.connect();
  assert.equal(h.b.media.at(-1)?.video?.kind, 'screen');
  const old = h.a.peers.at(-1)!.channel!;
  const offered = h.a.peers.length;
  h.alex.receive(B, { op: 'hello' });
  await settle();
  assert.equal(h.a.peers.length, offered + 1, 'a hello makes A offer anew');
  const seen = h.b.media.length;
  const before = h.b.media.at(-1);
  old.send('1:camera');
  old.send('0:off');
  assert.equal(h.b.media.length, seen);
  assert.equal(h.b.media.at(-1), before);
  await h.close();
});

test('the agents\' voice that is on before the connection opens shows as voiced once the channel opens', async () => {
  const h = pair();
  h.alex.setVoice(track('audio'));
  await h.connect();
  await settle();
  assert.equal(h.b.media.at(-1)?.voiced, true);
  await h.close();
});

test('a connection that failed or closed stops showing what its peer sent', async () => {
  const h = pair();
  h.alex.setVideo({ kind: 'camera', track: track('video') });
  h.alex.setVoice(track('audio'));
  await h.connect();
  await settle();
  assert.equal(h.b.media.at(-1)?.video?.kind, 'camera');
  assert.equal(h.b.media.at(-1)?.voiced, true);
  const receiver = h.b.peers.at(-1)!;
  receiver.connectionState = 'failed';
  receiver.onconnectionstatechange?.();
  assert.equal(h.b.media.at(-1)?.video, undefined);
  assert.equal(h.b.media.at(-1)?.voiced, false);
  await h.close();
});

test('a slot knows its role only by place and kind: a fifth m-line and a wrong kind belong to no role', () => {
  const peer = new FakePeer();
  const kinds = ['audio', 'audio', 'video', 'video', 'video'] as const;
  const slots = kinds.map((kind) => { const slot = peer.addTransceiver(kind, { direction: 'sendrecv' }); slot.mid = String(peer.slots.length - 1); return slot; });
  const media = new PeerSlots(peer);
  assert.deepEqual(slots.map((slot, at) => media.role(slot, kinds[at])), ['mic', 'voice', 'camera', 'screen', null]);
  assert.equal(media.role(slots[1], 'video'), null);
  assert.equal(media.role(slots[2], 'audio'), null);
  assert.equal(media.role(undefined, undefined), 'mic');
});

test('who sees a video goes to that peer alone over the media channel, once per change, and ends with the connection', async () => {
  const h = pair();
  const names = () => peopleWatching.value.get(CHAT);
  h.alex.setSeen((id) => (id === B ? ['Ava'] : [])); // chosen before the connection stands
  await h.connect();
  assert.deepEqual(h.b.media.at(-1)?.seenBy, ['Ava']);
  assert.deepEqual(names(), ['Ava']);
  const heard = h.b.media.length;
  h.alex.setSeen(() => ['Ava']);
  assert.equal(h.b.media.length, heard, 'nothing new, nothing sent');
  h.alex.setSeen(() => []);
  assert.equal(h.b.media.at(-1)?.seenBy, undefined);
  assert.equal(names(), undefined);
  const channel = h.a.peers.at(-1)!.channel!;
  channel.send('seen:["  Ben\\n ",7,""]');
  assert.deepEqual(names(), ['Ben'], 'only names, on one line');
  for (const odd of ['seen:{"a":1}', 'seen:[', `seen:["${'x'.repeat(1_000)}"]`]) channel.send(odd);
  assert.deepEqual(names(), ['Ben'], 'what is no list of names changes nothing');
  channel.other!.close();
  assert.equal(names(), undefined);
  await h.close();
});
