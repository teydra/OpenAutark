// The guest's side of a meeting (ui/meeting/guest-room.ts) over a local relay, with the host's end of the link
// (guest-link.ts) and fake devices and connections: nothing goes out before Let in, what a refused microphone leaves, one
// picture at a time, an older host, whose voice is played, and that leaving releases everything.
// Owns: these assertions. Never: real media (test/e2e/meeting-guest.test.mjs), who is let in (guest-link.test.ts).

import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { CallSignal } from '../../../src/shared/model/call.ts';
import { hostGuests, joinAsGuest, type HostedGuest } from '../../../src/ui/meeting/guest-link.ts';
import { GuestRoom, type GuestMedia } from '../../../src/ui/meeting/guest-room.ts';
import { FakeChannel, FakePeer, SDP } from '../../helpers/fake-rtc.ts';
import { guestLink as oldGuestLink } from '../../helpers/guest-link-v1.ts';
import { startRelay } from '../rendezvous/rig.ts';

const FULL = `${SDP}\r\nx-slots:audio,audio,video,video`;
const HOST = { id: 'zzzzzzzzzzzz', name: 'Kim', media: true as const };

async function until(what: string, holds: () => boolean): Promise<void> {
  const end = Date.now() + 6_000;
  while (!holds()) {
    if (Date.now() > end) assert.fail(`never: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

class FakeTrack extends EventTarget {
  enabled = true;
  stopped = false;
  readonly kind: string;
  constructor(kind: string) { super(); this.kind = kind; }
  stop() { this.stopped = true; }
}
class FakeStream {
  readonly tracks: FakeTrack[];
  constructor(tracks: FakeTrack[]) { this.tracks = tracks; }
  getTracks() { return this.tracks; }
  getAudioTracks() { return this.tracks.filter((track) => track.kind === 'audio'); }
  getVideoTracks() { return this.tracks.filter((track) => track.kind === 'video'); }
}

async function rig(t: TestContext) {
  const before = globalThis.MediaStream;
  globalThis.MediaStream = FakeStream as unknown as typeof MediaStream;
  const relay = await startRelay();
  const closers: Array<() => void> = [];
  t.after(async () => { for (const close of closers) close(); globalThis.MediaStream = before; await relay.close(); });

  const voice = new FakeStream([new FakeTrack('audio')]);
  const seen = { peers: [] as FakePeer[], mics: 0, closed: 0, refuse: false, pictures: [] as FakeTrack[], played: new Map<string, unknown>() };
  const picture = async () => { const track = new FakeTrack('video'); seen.pictures.push(track); return new FakeStream([track]) as unknown as MediaStream; };
  const media: GuestMedia = {
    voice: () => voice as unknown as MediaStream,
    async openMic() { seen.mics++; if (seen.refuse) throw new Error('denied'); },
    openCamera: picture, openScreen: picture,
    peer: () => { const peer = new FakePeer(true); seen.peers.push(peer); return peer; },
    videoCodecs: () => [],
    play: (key, stream) => { if (stream) seen.played.set(key, stream); else seen.played.delete(key); },
    meter: () => null,
    close: () => { seen.closed++; },
  };
  const room = new GuestRoom(media, () => undefined, relay.url);
  closers.push(() => room.leave());
  return { relay, closers, seen, voice, room };
}

async function hosted(net: Awaited<ReturnType<typeof rig>>) {
  const link = Promise.withResolvers<string>();
  const seen = { guests: [] as readonly HostedGuest[], signals: [] as Array<{ from: string; signal: CallSignal }> };
  const host = await hostGuests({
    ready: link.resolve, guests: (guests) => { seen.guests = guests; }, line: () => undefined, ended: () => undefined,
    signal: (from, _to, signal) => { seen.signals.push({ from, signal }); },
  }, net.relay.url);
  net.closers.push(() => host.close());
  const fragment = new URL(await link.promise).hash.slice(1);
  host.people([HOST]);
  const letIn = async (name: string) => {
    await until(`${name} asks`, () => seen.guests.some((guest) => guest.name === name));
    const { id } = seen.guests.find((guest) => guest.name === name)!;
    host.admit(id);
    return id;
  };
  return { host, seen, fragment, letIn };
}

test('waiting: no connection, no signal, nobody on the screen; let in: voice and camera go out at once', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { seen, fragment, letIn } = await hosted(net);
  await net.room.toggle('camera');
  void net.room.join(fragment, 'Jo');
  await until('waiting', () => net.room.state.phase === 'waiting');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual([net.seen.peers.length, seen.signals.length, net.room.state.people.length, net.seen.played.size], [0, 0, 0, 0]);
  assert.deepEqual(net.room.scene().tiles.map((tile) => tile.name), ['You']);

  await letIn('Jo');
  await until('an offer', () => seen.signals.some(({ signal }) => signal.op === 'offer'));
  assert.equal(net.room.state.phase, 'in');
  assert.equal(net.seen.peers.length, 1);
  const out = net.seen.peers[0].slots.map((slot) => slot.track);
  assert.ok(out.includes(net.voice.tracks[0] as unknown as MediaStreamTrack), 'the voice goes out');
  await until('the camera goes out', () => net.seen.peers[0].slots.some((slot) => slot.track === net.seen.pictures[0] as unknown as MediaStreamTrack));
  assert.deepEqual(net.room.scene().tiles.map((tile) => tile.name), ['You', 'Kim']);
});

test('a refused microphone leaves the guest muted in the meeting; allowed later it needs no new connection', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { seen, fragment, letIn } = await hosted(net);
  net.seen.refuse = true;
  void net.room.join(fragment, 'Jo');
  await letIn('Jo');
  await until('an offer', () => seen.signals.some(({ signal }) => signal.op === 'offer'));
  assert.equal(net.room.state.muted, true);
  assert.match(net.room.state.problem!, /microphone/);
  assert.equal(net.voice.tracks[0].enabled, false);

  net.seen.refuse = false;
  await net.room.toggleMute();
  await until('the track is on', () => net.voice.tracks[0].enabled);
  assert.deepEqual([net.room.state.muted, net.room.state.problem, net.seen.mics, net.seen.peers.length], [false, undefined, 2, 1]);
});

test('joined muted, the microphone is not asked for before Unmute', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { fragment, letIn } = await hosted(net);
  await net.room.toggleMute();
  void net.room.join(fragment, 'Jo');
  await letIn('Jo');
  await until('in', () => net.room.state.phase === 'in');
  assert.equal(net.seen.mics, 0);
  await net.room.toggleMute();
  assert.deepEqual([net.seen.mics, net.room.state.muted], [1, false]);
});

test('one picture at a time: the screen takes the camera\'s place, and a share ended by the browser ends here', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  await net.room.toggle('camera');
  await net.room.toggle('screen');
  const [camera, screen] = net.seen.pictures;
  assert.deepEqual([camera.stopped, screen.stopped, net.room.state.picture?.kind], [true, false, 'screen']);
  screen.dispatchEvent(new Event('ended'));
  assert.equal(net.room.state.picture, undefined);
});

test('only the host\'s side brings the agents\' voice: what another guest sends as one is not played', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, seen, fragment, letIn } = await hosted(net);
  // the other guest claims an agents' voice on its media channel
  const other = await joinAsGuest({
    waiting: () => undefined, inside: () => undefined, people: () => undefined, line: () => undefined, ended: () => undefined,
    signal: (from, signal) => {
      if (signal.op === 'hello') other.signal(from, { op: 'offer', sdp: FULL });
      if (signal.op === 'offer') other.signal(from, { op: 'answer', sdp: FULL });
    },
  }, { fragment, name: 'Mia' }, net.relay.url);
  net.closers.push(() => other.close());
  const mia = await letIn('Mia');
  void net.room.join(fragment, 'Jo');
  const jo = await letIn('Jo');
  await until('the host is offered', () => seen.signals.some(({ from, signal }) => from === jo && signal.op === 'offer'));
  host.signal(HOST.id, jo, { op: 'answer', sdp: FULL });
  await until('both are heard', () => net.seen.played.has(mia) && net.seen.played.has(HOST.id));
  for (const peer of net.seen.peers) {
    let channel = peer.channel;
    if (!channel) { channel = new FakeChannel('autark-media-state-v1'); peer.ondatachannel?.({ channel }); }
    channel.onmessage?.({ data: '1:camera' });
    channel.onmessage?.({ data: 'mute:1' });
  }
  assert.deepEqual([...net.seen.played.keys()].sort(), [mia, HOST.id, `${HOST.id} voice`].sort());
  const tiles = net.room.scene().tiles.filter((tile) => !tile.self);
  assert.deepEqual(tiles.map(({ name, guest, muted, stream }) => [name, !!guest, muted, !!stream]).sort(), [['Kim', false, true, true], ['Mia', true, true, true]]);
});

test('a host with the app of 0.3.68: the chat works, camera and microphone are let go', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const link = Promise.withResolvers<string | undefined>();
  const heard: string[] = [];
  const old = await oldGuestLink({ ready: link.resolve, ended() {}, count() {}, line: (line) => { heard.push(line.text); } }, undefined, net.relay.url);
  net.closers.push(() => old.close());
  await net.room.toggle('camera');
  await net.room.join(new URL((await link.promise)!).hash.slice(1), 'Jo');
  await until('in', () => net.room.state.phase === 'in');
  assert.deepEqual([net.room.state.legacy, net.seen.pictures[0].stopped, net.seen.closed, net.seen.peers.length], [true, true, 1, 0]);
  assert.ok(net.room.say('Hello'));
  await until('heard', () => heard.includes('Hello'));
});

test('leaving, and the host ending it, release microphone, camera and connections', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, fragment, letIn } = await hosted(net);
  await net.room.toggle('camera');
  void net.room.join(fragment, 'Jo');
  await letIn('Jo');
  await until('connected', () => net.seen.peers.length === 1);
  net.room.leave();
  assert.deepEqual([net.room.state.phase, net.room.state.gone, net.seen.peers[0].closed, net.seen.pictures[0].stopped, net.seen.closed], ['over', undefined, true, true, 1]);

  void net.room.join(fragment, 'Jo again');
  await letIn('Jo again');
  await until('connected again', () => net.seen.peers.length === 2);
  host.close('ended');
  await until('over', () => net.room.state.phase === 'over');
  assert.deepEqual([net.room.state.gone, net.seen.peers[1].closed, net.room.state.people.length], ['ended', true, 0]);
});
