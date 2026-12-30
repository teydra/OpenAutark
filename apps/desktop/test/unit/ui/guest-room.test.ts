// The guest's side of a meeting (ui/meeting/guest-room.ts) over helpers/guest-net.ts, with the host's end of the link
// (guest-link.ts) and fake devices and connections: nothing goes out before Let in, what a refused microphone leaves,
// camera and screen together, an older host, whose voice is played, who wrote a line, that the microphone button tells the truth and
// that leaving or failing releases everything, also what the browser was still asking for.
// Owns: these assertions. Never: real media (test/e2e/meeting-guest.test.mjs), who is let in (guest-link.test.ts).

import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { CallSignal } from '../../../src/shared/model/call.ts';
import { hostGuests, joinAsGuest, type HostEvents, type HostedGuest } from '../../../src/ui/meeting/guest-link.ts';
import { browserMedia } from '../../../src/ui/meeting/guest-browser.ts';
import { GuestRoom, type GuestMedia } from '../../../src/ui/meeting/guest-room.ts';
import { GuestReadingPlayer } from '../../../src/ui/meeting/guest-reading-player.ts';
import { FakeChannel, FakePeer, SDP } from '../../helpers/fake-rtc.ts';
import { guestNet } from '../../helpers/guest-net.ts';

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

async function rig(t: TestContext, large = true) {
  const before = globalThis.MediaStream;
  globalThis.MediaStream = FakeStream as unknown as typeof MediaStream;
  const { closers, pc, page } = guestNet(t);
  t.after(() => { globalThis.MediaStream = before; });

  const voice = new FakeStream([new FakeTrack('audio')]);
  // `prompt`: the browser still asks the person; `lost`: the microphone went away by itself
  const seen = { peers: [] as FakePeer[], relays: [] as string[], mics: 0, closed: 0, refuse: false, broken: false, prompt: undefined as Promise<void> | undefined, lost: undefined as (() => void) | undefined, pictures: [] as FakeTrack[], played: new Map<string, unknown>() };
  const picture = async () => { await seen.prompt; const track = new FakeTrack('video'); seen.pictures.push(track); return new FakeStream([track]) as unknown as MediaStream; };
  const media: GuestMedia = {
    voice: () => voice as unknown as MediaStream,
    async openMic(lost) { seen.mics++; seen.lost = lost; await seen.prompt; if (seen.refuse) throw new Error('denied'); },
    openCamera: picture, openScreen: picture,
    peer: (relays) => { seen.relays.push(relays.map((one) => one.username).join()); const peer = new FakePeer(true); seen.peers.push(peer); return peer; },
    videoCodecs: () => [], large,
    adjustable: true, setVolume: () => undefined,
    play: (key, stream) => { if (stream) seen.played.set(key, stream); else seen.played.delete(key); },
    meter: () => null,
    close: () => { seen.closed++; },
  };
  const room = new GuestRoom(media, () => undefined, () => { if (seen.broken) throw new Error('no way to look'); return page(); });
  closers.push(() => room.leave());
  return { pc, page, closers, seen, voice, room, media };
}

async function hosted(net: Awaited<ReturnType<typeof rig>>, relays?: HostEvents['relays']) {
  const link = Promise.withResolvers<string>();
  const seen = { guests: [] as readonly HostedGuest[], signals: [] as Array<{ from: string; signal: CallSignal }>, logins: 0 };
  const host = await hostGuests({
    ready: link.resolve, guests: (guests) => { seen.guests = guests; }, line: () => undefined, ended: () => undefined, relay: () => { seen.logins++; },
    signal: (from, _to, signal) => { seen.signals.push({ from, signal }); },
    ...(relays ? { relays } : {}),
  }, net.pc().rpc, { door: 'meeting', make: true });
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

test('the camera goes out in 720p while the host is the only one, small again when a second person comes', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, seen, fragment, letIn } = await hosted(net);
  await net.room.toggle('camera');
  void net.room.join(fragment, 'Jo');
  await letIn('Jo');
  await until('an offer', () => seen.signals.some(({ signal }) => signal.op === 'offer'));
  const peer = net.seen.peers[0];
  const rate = () => (peer.getTransceivers()[2].parameters.encodings as Array<{ maxBitrate?: number }>)[0].maxBitrate;
  await until('the small one first', () => rate() === 600_000);
  peer.line = 3_000_000;
  peer.channel!.readyState = 'open';
  peer.channel!.onmessage?.({ data: 'takes:720' });
  await until('the large one', () => rate() === 1_700_000);
  host.people([HOST, { ...HOST, id: 'yyyyyyyyyyyy', name: 'Ada' }]);
  await until('small again', () => rate() === 600_000);
});

test('a guest on a phone sends the small camera as before and never says it takes 720p', { timeout: 20_000 }, async (t) => {
  const net = await rig(t, false);
  const { seen, fragment, letIn } = await hosted(net);
  await net.room.toggle('camera');
  void net.room.join(fragment, 'Jo');
  await letIn('Jo');
  await until('an offer', () => seen.signals.some(({ signal }) => signal.op === 'offer'));
  const peer = net.seen.peers[0];
  const rate = () => (peer.getTransceivers()[2].parameters.encodings as Array<{ maxBitrate?: number }>)[0].maxBitrate;
  await until('the small one', () => rate() === 600_000);
  peer.line = 3_000_000;
  const said: string[] = [];
  const channel = peer.channel!;
  channel.send = (data) => { said.push(data); };
  channel.readyState = 'open';
  channel.onopen?.();
  channel.onmessage?.({ data: 'takes:720' });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(said.length > 0, 'the channel did open');
  assert.ok(!said.includes('takes:720'));
  assert.equal(rate(), 600_000);
});

const LOGIN = [{ urls: ['turn:203.0.113.7:49152?transport=udp'], username: 'login', credential: 'word' }];
const pcLogins = (guests: readonly string[]) => ({ own: { servers: LOGIN, ttl: 3600 }, guests: new Map(guests.map((id) => [id, LOGIN])) });

test('the first connection already knows the relay; the tile says how it stands until it is there', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { seen, fragment, letIn } = await hosted(net, async (guests) => pcLogins(guests));
  void net.room.join(fragment, 'Jo');
  await until('the host has the login', () => seen.logins === 1);
  await letIn('Jo');
  await until('an offer', () => seen.signals.some(({ signal }) => signal.op === 'offer'));
  const kim = () => net.room.scene().tiles.find((tile) => tile.name === 'Kim')?.link;
  assert.deepEqual([net.seen.relays, kim()], [['login'], 'connecting']);
  const peer = net.seen.peers[0];
  for (const [stands, says] of [['connected', undefined], ['failed', 'failed'], ['connected', undefined]] as const) {
    peer.connectionState = stands;
    peer.onconnectionstatechange?.();
    assert.equal(kim(), says, stands);
  }
});

test('a relay that comes late: who is not connected yet is offered again with it', { timeout: 20_000 }, async (t) => {
  const login = Promise.withResolvers<void>();
  const net = await rig(t);
  const { seen, fragment, letIn } = await hosted(net, async (guests) => { await login.promise; return pcLogins(guests); });
  void net.room.join(fragment, 'Jo');
  await letIn('Jo');
  await until('an offer without it', () => seen.signals.some(({ signal }) => signal.op === 'offer'));
  login.resolve();
  await until('another with it', () => net.seen.relays.length === 2 && seen.signals.filter(({ signal }) => signal.op === 'offer').length === 2);
  assert.deepEqual(net.seen.relays, ['', 'login']);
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

test('while the browser still asks for the microphone the page can say so, and nobody has knocked yet', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { seen, fragment, letIn } = await hosted(net);
  const answer = Promise.withResolvers<void>();
  net.seen.prompt = answer.promise;
  void net.room.join(fragment, 'Jo');
  assert.ok(!net.room.state.asksMic, 'not at once: an allowed microphone opens sooner');
  await until('the page knows the question is open', () => net.room.state.asksMic === true);
  assert.deepEqual([net.room.state.phase, seen.guests.length], ['joining', 0]);
  answer.resolve();
  await until('waiting', () => net.room.state.phase === 'waiting');
  assert.equal(net.room.state.asksMic, false);
  await letIn('Jo');
  await until('in', () => net.room.state.phase === 'in');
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

test('camera and screen finish opening in either order; only the exact stream that ended disappears', async (t) => {
  const { room, seen } = await rig(t);
  const prompt = Promise.withResolvers<void>();
  seen.prompt = prompt.promise;
  const opening = room.toggle('camera');
  seen.prompt = undefined;
  await room.toggle('screen');
  prompt.resolve();
  await opening;
  const [screen, camera] = seen.pictures;
  const scene = room.scene();
  assert.equal(scene.count, 1);
  assert.equal(scene.tiles[0].stream?.getVideoTracks()[0], camera);
  assert.equal(scene.stage?.stream?.getVideoTracks()[0], screen);
  assert.deepEqual([screen.stopped, camera.stopped], [false, false]);

  await room.toggle('camera');
  assert.deepEqual([screen.stopped, camera.stopped, room.scene().tiles[0].stream], [false, true, undefined]);
  await room.toggle('camera');
  camera.dispatchEvent(new Event('ended'));
  assert.equal(room.scene().tiles[0].stream?.getVideoTracks()[0], seen.pictures[2]);
  assert.equal(room.scene().stage?.stream?.getVideoTracks()[0], screen);
  screen.dispatchEvent(new Event('ended'));
  assert.equal(room.scene().stage, undefined);
  assert.equal(room.scene().tiles[0].stream?.getVideoTracks()[0], seen.pictures[2]);
});

test('a late permission cannot restart a stopped camera, a closed picker leaves the camera alone', async (t) => {
  const { room, seen } = await rig(t);
  const prompt = Promise.withResolvers<void>();
  seen.prompt = prompt.promise;
  const older = room.toggle('camera');
  seen.prompt = undefined;
  await room.toggle('camera');
  seen.prompt = Promise.reject(new Error('cancelled'));
  await room.toggle('screen');
  assert.equal(room.state.camera?.getVideoTracks()[0], seen.pictures[0]);
  assert.equal(room.state.problem, undefined);
  await room.toggle('camera');
  prompt.resolve();
  await older;
  assert.equal(room.state.camera, undefined);
  assert.deepEqual(seen.pictures.map((track) => track.stopped), [true, true]);
});

async function tabMeeting(t: TestContext) {
  const net = await rig(t);
  const { room, media } = net;
  const { host, seen, fragment, letIn } = await hosted(net);
  media.tabCapture = true;
  let surface = 'browser';
  const asked: boolean[] = [];
  const screens: FakeTrack[] = [];
  const sounds: FakeTrack[] = [];
  media.openScreen = async (withSound) => {
    asked.push(!!withSound);
    const video = Object.assign(new FakeTrack('video'), { getSettings: () => ({ displaySurface: surface }) });
    const sound = Object.assign(new FakeTrack('audio'), { readyState: 'live' });
    screens.push(video);
    sounds.push(sound);
    return new FakeStream([video, sound]) as unknown as MediaStream;
  };
  void room.join(fragment, 'Jo');
  const jo = await letIn('Jo');
  await until('an offer', () => seen.signals.some(({ signal }) => signal.op === 'offer'));
  host.signal(HOST.id, jo, { op: 'answer', sdp: FULL });
  const peer = net.seen.peers[0];
  await until('remote tracks', () => !!peer.remoteTracks[3]);
  const channel = peer.channel!;
  const said: string[] = [];
  channel.send = (data) => { said.push(data); };
  channel.readyState = 'open';
  channel.onopen?.();
  assert.equal(room.canShareTabSound, false);
  channel.onmessage?.({ data: 'takes:tab' });
  assert.equal(room.canShareTabSound, true);
  return { net, room, host, jo, screens, sounds, asked, peer, channel, said, select: (kind: string) => { surface = kind; } };
}

test('another presenter takes the stage: our tab falls silent and stays silent', async (t) => {
  const { room, channel, screens, sounds, peer, said } = await tabMeeting(t);
  await room.toggle('screen', true);
  await until('tab sound', () => said.includes('tab:screen'));
  channel.onmessage?.({ data: '0:screen' });
  assert.ok(sounds[0].stopped && !screens[0].stopped);
  channel.onmessage?.({ data: '0:off' });
  await until('tab detached', () => peer.slots[1].track === null);
  assert.equal(room.state.tabSound, false);
});

test('if nobody can take the screen or the sound, the browser does not keep capturing sound', { timeout: 20_000 }, async (t) => {
  const { room, peer, sounds, screens } = await tabMeeting(t);
  for (const index of [1, 3]) {
    const sender = peer.slots[index].sender;
    const replace = sender.replaceTrack;
    sender.replaceTrack = async () => { throw new Error('refused'); };
    await room.toggle('screen', true);
    await until('audio released', () => sounds.at(-1)!.stopped);
    assert.ok(!room.state.tabSound && room.state.screen);
    assert.match(room.state.problem ?? '', /sound stopped/);
    assert.ok(!screens.at(-1)!.stopped);
    assert.equal(peer.slots[1].track, null);
    sender.replaceTrack = replace;
    await room.toggle('screen');
    await until('screen slot empty', () => peer.slots[3].track === null);
    assert.equal(room.state.problem, undefined);
  }
  assert.deepEqual(peer.slots[1].replaced, [], 'no audio-only attachment even if only the screen fails');
});

test('removing a presenting guest stops capture of both the tab and its sound', { timeout: 20_000 }, async (t) => {
  const { room, host, jo, screens, sounds, said } = await tabMeeting(t);
  await room.toggle('screen', true);
  await until('sharing with sound', () => said.includes('tab:screen'));
  host.remove(jo);
  await until('removed', () => room.state.gone === 'removed');
  assert.ok(screens[0].stopped && sounds[0].stopped);
  assert.ok(!room.state.tabSound && !room.state.screen);
});

test('tab sound needs a listening link, an explicit choice and an actual browser tab; it never replaces the mic', { timeout: 20_000 }, async (t) => {
  const { net, room, screens, sounds, asked, peer, channel, said, select } = await tabMeeting(t);
  await room.toggle('screen');
  assert.equal(sounds[0].stopped, true, 'unexpected extra track on an ordinary share');
  await room.toggle('screen');
  select('window');
  await room.toggle('screen', true);
  assert.equal(sounds[1].stopped, true);
  assert.equal(peer.slots[1].replaced.length, 0);
  await room.toggle('screen');
  select('browser');
  await room.toggle('screen', true);
  assert.deepEqual(asked, [false, true, true]);
  await until('tab sound', () => said.includes('tab:screen'));
  assert.equal(peer.slots[1].track, sounds[2]);
  assert.equal(room.state.tabSound, true);
  await room.toggleMute();
  assert.equal(net.voice.tracks[0].enabled, false);
  assert.equal(sounds[2].enabled, true);
  sounds[2].dispatchEvent(new Event('ended'));
  await until('sound ended', () => peer.slots[1].track === null);
  assert.ok(peer.slots[3].track);
  assert.ok(!room.state.tabSound);
  await room.toggle('screen');
  await room.toggle('screen', true);
  await until('next share', () => peer.slots[1].track === sounds[3] as unknown as MediaStreamTrack);
  screens[3].dispatchEvent(new Event('ended'));
  assert.ok(sounds[3].stopped, 'the browser itself stopped the share');
  assert.equal(room.state.screen, undefined);
  await room.toggle('screen', true);
  await until('sharing again', () => peer.slots[1].track === sounds[4] as unknown as MediaStreamTrack);
  channel.close();
  await until('no more listeners', () => sounds[4].stopped);
  assert.equal(room.canShareTabSound, false);
  assert.ok(!room.state.tabSound);
});

test('one connection carries both pictures each way, with screen alone for an older app', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { room } = net;
  const { host, seen, fragment, letIn } = await hosted(net);
  await room.toggle('camera');
  void room.join(fragment, 'Jo');
  const jo = await letIn('Jo');
  await until('an offer', () => seen.signals.some(({ signal }) => signal.op === 'offer'));
  host.signal(HOST.id, jo, { op: 'answer', sdp: FULL });
  const peer = net.seen.peers[0];
  await until('both incoming tracks', () => !!peer.remoteTracks[3]);
  const channel = peer.channel!;
  const said: string[] = [];
  channel.send = (data) => { said.push(data); };
  channel.readyState = 'open';
  channel.onopen?.();
  assert.ok(said.includes('takes:both'));
  await room.toggle('screen');
  const [camera, screen] = net.seen.pictures;
  await until('screen only', () => said.includes('0:screen'));
  assert.equal(peer.slots[2].track, null);
  assert.equal(peer.slots[3].track, screen);
  assert.equal(camera.stopped, false);
  channel.onmessage?.({ data: 'takes:both' });
  await until('both go out', () => said.includes('0:both'));
  assert.equal(peer.slots[0].track, net.voice.tracks[0]);
  assert.equal(peer.slots[2].track, camera);
  assert.equal(peer.slots[3].track, screen);
  channel.onmessage?.({ data: 'seen:["Ava"]' });
  assert.deepEqual(room.seenBy(), ['Ava']);
  await room.toggle('screen');
  await until('camera remains', () => peer.slots[3].track === null);
  assert.equal(peer.slots[2].track, camera);
  assert.equal(screen.stopped, true);
  assert.equal(peer.offers, 1);

  channel.onmessage?.({ data: '0:both' });
  const scene = room.scene();
  assert.equal(scene.count, 2);
  assert.equal(scene.stage?.id, HOST.id);
  assert.equal(scene.stage?.stream?.getVideoTracks()[0], peer.remoteTracks[3]);
  assert.equal(scene.tiles.find((tile) => tile.id === HOST.id)?.stream?.getVideoTracks()[0], peer.remoteTracks[2]);
  channel.onmessage?.({ data: '0:screen' });
  assert.equal(room.scene().tiles.find((tile) => tile.id === HOST.id)?.stream, undefined);
  assert.equal(room.scene().stage?.id, HOST.id);
  await room.toggle('camera');
  assert.deepEqual(room.seenBy(), []);
});

test('only the host\'s side brings the agents\' voice: what another guest sends as one is not played', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, seen, fragment, letIn } = await hosted(net);
  // the other guest claims an agents' voice on its media channel
  const other = await joinAsGuest({
    waiting: () => undefined, inside: () => undefined, people: () => undefined, recording: () => undefined, line: () => undefined, ended: () => undefined, relay: () => undefined, trouble: () => undefined,
    signal: (from, signal) => {
      if (signal.op === 'hello') other.signal(from, { op: 'offer', sdp: FULL });
      if (signal.op === 'offer') other.signal(from, { op: 'answer', sdp: FULL });
    },
  }, { fragment, name: 'Mia' }, net.page());
  net.closers.push(() => other.close());
  const mia = await letIn('Mia');
  void net.room.join(fragment, 'Jo');
  const jo = await letIn('Jo');
  await until('the host is offered', () => seen.signals.some(({ from, signal }) => from === jo && signal.op === 'offer'));
  host.signal(HOST.id, jo, { op: 'answer', sdp: FULL });
  await until('both are heard', () => net.seen.played.has(mia) && net.seen.played.has(HOST.id));
  const channels: Array<{ onmessage: ((event: { data: unknown }) => void) | null }> = [];
  for (const peer of net.seen.peers) {
    let channel = peer.channel;
    if (!channel) { channel = new FakeChannel('autark-media-state-v1'); peer.ondatachannel?.({ channel }); }
    channels.push(channel);
    channel.onmessage?.({ data: '1:camera' });
    channel.onmessage?.({ data: 'mute:1' });
  }
  assert.deepEqual([...net.seen.played.keys()].sort(), [mia, HOST.id, `${HOST.id} voice`].sort());
  const tiles = net.room.scene().tiles.filter((tile) => !tile.self);
  assert.deepEqual(tiles.map(({ name, guest, muted, stream }) => [name, !!guest, muted, !!stream]).sort(), [['Kim', false, true, true], ['Mia', true, true, true]]);
  for (const channel of channels) channel.onmessage?.({ data: 'tab:camera' });
  assert.ok(!net.seen.played.has(`${mia} tab`));
  for (const channel of channels) channel.onmessage?.({ data: 'tab:screen' });
  assert.deepEqual([...net.seen.played.keys()].sort(), [mia, HOST.id, `${HOST.id} voice`, `${mia} tab`].sort());
  for (const channel of channels) channel.onmessage?.({ data: '0:off' });
  assert.deepEqual([...net.seen.played.keys()].sort(), [mia, HOST.id].sort());
});

test('noncanonical long links never open the microphone', async (t) => {
  const net = await rig(t);
  await net.room.join(['a'.repeat(64), 'b'.repeat(43), 'c'.repeat(43)].join('.'), 'Jo');
  assert.equal(net.room.state.phase, 'join');
  assert.ok(net.room.state.problem);
  assert.equal(net.seen.mics, 0);
});

test('leaving, and the host ending it, release microphone, camera and connections', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, fragment, letIn } = await hosted(net);
  await net.room.toggle('camera');
  void net.room.join(fragment, 'Jo');
  await letIn('Jo');
  await until('connected', () => net.seen.peers.length === 1);
  await net.room.toggle('screen');
  net.room.leave();
  assert.equal(net.seen.pictures[1].stopped, true);
  assert.deepEqual([net.room.state.phase, net.room.state.gone, net.seen.peers[0].closed, net.seen.pictures[0].stopped, net.seen.closed], ['over', undefined, true, true, 1]);

  void net.room.join(fragment, 'Jo again');
  await letIn('Jo again');
  await until('connected again', () => net.seen.peers.length === 2);
  host.callEnded();
  await until('over', () => net.room.state.phase === 'over');
  assert.deepEqual([net.room.state.gone, net.seen.peers[1].closed, net.room.state.people.length], ['ended', true, 0]);
});

test('joined muted and unmuted while waiting: the microphone is asked for then, and let in the voice goes out', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { seen, fragment, letIn } = await hosted(net);
  await net.room.toggleMute();
  void net.room.join(fragment, 'Jo');
  await until('waiting', () => net.room.state.phase === 'waiting');
  await net.room.toggleMute();
  assert.deepEqual([net.seen.mics, net.room.state.muted], [1, false]);
  await letIn('Jo');
  await until('an offer', () => seen.signals.some(({ signal }) => signal.op === 'offer'));
  assert.deepEqual([net.seen.mics, net.room.state.muted, net.voice.tracks[0].enabled], [1, false, true]);
});

test('the button says live only once the microphone is open, asked for once however often Unmute is pressed', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { seen, fragment, letIn } = await hosted(net);
  await net.room.toggleMute();
  void net.room.join(fragment, 'Jo');
  await until('waiting', () => net.room.state.phase === 'waiting');
  const prompt = Promise.withResolvers<void>();
  net.seen.prompt = prompt.promise;
  const asked = [net.room.toggleMute(), net.room.toggleMute()];
  // let in while the browser still asks
  await letIn('Jo');
  await until('an offer', () => seen.signals.some(({ signal }) => signal.op === 'offer'));
  assert.deepEqual([net.seen.mics, net.room.state.muted, net.voice.tracks[0].enabled], [1, true, false]);
  prompt.resolve();
  await Promise.all(asked);
  assert.deepEqual([net.seen.mics, net.room.state.muted, net.voice.tracks[0].enabled], [1, false, true]);
});

test('a microphone that goes away by itself leaves the guest muted; Unmute asks again', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { seen, fragment, letIn } = await hosted(net);
  void net.room.join(fragment, 'Jo');
  await letIn('Jo');
  await until('an offer', () => seen.signals.some(({ signal }) => signal.op === 'offer'));
  net.seen.lost?.();
  assert.equal(net.room.state.muted, true);
  assert.match(net.room.state.problem!, /microphone/);
  await until('nothing goes out', () => !net.voice.tracks[0].enabled);
  await net.room.toggleMute();
  assert.deepEqual([net.seen.mics, net.room.state.muted, net.voice.tracks[0].enabled], [2, false, true]);
});

test('a link that is not complete: no device is asked for', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  await net.room.join('not.a.link', 'Jo');
  assert.deepEqual([net.seen.mics, net.room.state.phase], [0, 'join']);
  assert.match(net.room.state.problem!, /link/);
});

test('a join that fails after the microphone opened lets everything go, and can be tried again', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { fragment } = await hosted(net);
  net.seen.broken = true;
  await net.room.toggle('camera');
  await net.room.join(fragment, 'Jo');
  assert.deepEqual([net.room.state.phase, net.room.state.gone, net.seen.mics, net.seen.closed, net.seen.pictures[0].stopped], ['over', 'refused', 1, 1, true]);
  net.seen.broken = false;
  void net.room.join(fragment, 'Jo');
  await until('waiting', () => net.room.state.phase === 'waiting');
  assert.equal(net.seen.mics, 2);
});

test('a camera or screen still asked for when the guest leaves stays off, also after joining again', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { fragment } = await hosted(net);
  void net.room.join(fragment, 'Jo');
  await until('waiting', () => net.room.state.phase === 'waiting');
  const prompt = Promise.withResolvers<void>();
  net.seen.prompt = prompt.promise;
  const asked = [net.room.toggle('camera'), net.room.toggle('screen')];
  net.room.leave();
  net.seen.prompt = undefined;
  void net.room.join(fragment, 'Jo again');
  await until('waiting again', () => net.room.state.phase === 'waiting');
  prompt.resolve();
  await Promise.all(asked);
  assert.deepEqual([net.seen.pictures.map((track) => track.stopped), net.room.state.camera, net.room.state.screen], [[true, true], undefined, undefined]);
});

test('lines keep who wrote them: a guest with a member\'s name is a guest', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, fragment, letIn } = await hosted(net);
  void net.room.join(fragment, 'Kim');
  const kim = await letIn('Kim');
  await until('in', () => net.room.state.phase === 'in');
  host.say(HOST.id, 'Kim', 'I am the host');
  await until('one line', () => net.room.state.lines.length === 1);
  net.room.say('And I am the guest');
  await until('both lines', () => net.room.state.lines.length === 2);
  assert.deepEqual(net.room.state.lines.map(({ from, name, guest, own }) => ({ from, name, guest, own })),
    [{ from: HOST.id, name: 'Kim', guest: undefined, own: false }, { from: kim, name: 'Kim', guest: true, own: true }]);
});

// ------------------------------------------------------------------ the browser's own devices (browserMedia)

/** The browser a guest has: every microphone and sound output opened in it, and the prompts it shows. */
function browser(t: TestContext) {
  const seen = { mics: [] as FakeTrack[], prompts: [] as Array<PromiseWithResolvers<void>>, outputs: [] as Array<{ closed: boolean }>, broken: false, unplugged: false, asked: [] as Array<string | undefined> };
  class Output {
    closed = false;
    constructor() { seen.outputs.push(this); }
    async resume() { /* it plays */ }
    async close() { this.closed = true; }
    createMediaStreamDestination() { return { stream: new FakeStream([new FakeTrack('audio')]) }; }
    createMediaStreamSource() { if (seen.broken) throw new Error('another sample rate'); return { connect() { /* heard */ }, disconnect() { /* gone */ } }; }
    createAnalyser() { return { fftSize: 0, getFloatTimeDomainData() { /* silence */ } }; }
  }
  const mediaDevices = {
    async getUserMedia(constraints?: { audio?: { deviceId?: { exact: string } } }) {
      const id = constraints?.audio?.deviceId?.exact;
      seen.asked.push(id);
      if (id && seen.unplugged) throw Object.assign(new Error('not there'), { name: 'OverconstrainedError' });
      const prompt = Promise.withResolvers<void>();
      seen.prompts.push(prompt);
      await prompt.promise;
      const track = new FakeTrack('audio');
      seen.mics.push(track);
      return new FakeStream([track]);
    },
  };
  for (const [name, value] of [['navigator', { mediaDevices }], ['AudioContext', Output]] as const) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => { if (before) Object.defineProperty(globalThis, name, before); else Reflect.deleteProperty(globalThis, name); });
  }
  const open = () => ({ mics: seen.mics.filter((track) => !track.stopped).length, outputs: seen.outputs.filter((output) => !output.closed).length });
  return { seen, open };
}

for (const granted of [true, false]) {
  test(`left while the browser still asks for the microphone, then ${granted ? 'allowed' : 'refused'}: nothing stays open, the next join asks afresh`, { timeout: 20_000 }, async (t) => {
    const net = await rig(t);
    const { fragment } = await hosted(net);
    const { seen, open } = browser(t);
    const room = new GuestRoom(browserMedia(), () => undefined, net.page);
    net.closers.push(() => room.leave());
    const first = room.join(fragment, 'Jo');
    await until('the browser asks', () => seen.prompts.length === 1);
    room.leave();
    if (granted) seen.prompts[0].resolve(); else seen.prompts[0].reject(new Error('denied'));
    await first;
    assert.deepEqual([open(), room.state.phase, room.state.muted, room.state.problem], [{ mics: 0, outputs: 0 }, 'over', false, undefined]);

    void room.join(fragment, 'Jo');
    await until('the browser asks again', () => seen.prompts.length === 2);
    seen.prompts[1].resolve();
    await until('waiting', () => room.state.phase === 'waiting');
    assert.deepEqual([open(), room.state.muted], [{ mics: 1, outputs: 1 }, false]);
    room.leave();
    assert.deepEqual(open(), { mics: 0, outputs: 0 });
  });
}

test('a microphone the sound output does not take is closed again', async (t) => {
  const { seen, open } = browser(t);
  seen.broken = true;
  const media = browserMedia();
  const asked = media.openMic(() => undefined);
  await until('the browser asks', () => seen.prompts.length === 1);
  seen.prompts[0].resolve();
  await assert.rejects(asked);
  assert.equal(open().mics, 0);
  media.close();
});

test('a picked microphone that is pulled out during the call gives way to the standard one, without a word', async (t) => {
  const { seen, open } = browser(t);
  const media = browserMedia();
  let lost = 0;
  await media.pick!('input', 'usb');
  const first = media.openMic(() => { lost++; });
  await until('the browser asks', () => seen.prompts.length === 1);
  seen.prompts[0].resolve();
  await first;
  seen.unplugged = true;
  seen.mics[0].dispatchEvent(new Event('ended'));
  await until('the browser asks for the standard one', () => seen.prompts.length === 2);
  seen.prompts[1].resolve();
  await until('it took over', () => seen.mics[0].stopped);
  assert.deepEqual([seen.asked, open().mics, lost], [['usb', 'usb', undefined], 1, 0]);
  media.close();
});

function localSpeech(t: TestContext) {
  const local = { localService: true, lang: 'de-DE' };
  const remote = { localService: false, lang: 'en-US', default: true };
  const out = { voices: [remote, local], spoken: [] as SpeechSynthesisUtterance[], cancelled: 0 };
  const synth = Object.assign(new EventTarget(), {
    getVoices: () => out.voices,
    speak: (line: SpeechSynthesisUtterance) => { if (line.text) out.spoken.push(line); },
    cancel: () => { out.cancelled++; },
  });
  class Line { text: string; constructor(text: string) { this.text = text; } }
  for (const [key, value] of Object.entries({ speechSynthesis: synth, SpeechSynthesisUtterance: Line })) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => { if (before) Object.defineProperty(globalThis, key, before); else Reflect.deleteProperty(globalThis, key); });
  }
  return { out, local, remote, synth };
}

const start = (key: string, text = key) => JSON.stringify({ read: 'start', token: key.repeat(64), text });
const stop = (key: string) => JSON.stringify({ read: 'stop', token: key.repeat(64) });

test('only an admitted member link can read; Live, losing the role, speaker off, disconnect and leave cut it off', { timeout: 20_000 }, async (t) => {
  const { out } = localSpeech(t);
  const net = await rig(t);
  const { host, seen, fragment, letIn } = await hosted(net);
  void net.room.join(fragment, 'Jo');
  await until('waiting', () => net.room.state.phase === 'waiting');
  assert.equal(net.seen.peers.length, 0);
  const jo = await letIn('Jo');
  await until('offer', () => seen.signals.some(({ signal }) => signal.op === 'offer'));
  host.signal(HOST.id, jo, { op: 'answer', sdp: FULL });
  await until('heard', () => net.seen.played.has(HOST.id));
  const peer = net.seen.peers[0];
  peer.connectionState = 'connected';
  peer.onconnectionstatechange?.();
  const side = peer.channels.find((one) => one.label === 'autark-guests-v1')!;
  side.send = () => assert.fail('guests never reply on this channel');
  side.readyState = 'open';
  side.onopen?.();
  const say = (key: string) => side.onmessage?.({ data: start(key) });
  say('a');
  assert.equal(out.spoken.length, 1);
  peer.channel!.onmessage?.({ data: '1:camera' });
  assert.equal(out.cancelled, 1);
  say('b');
  peer.channel!.onmessage?.({ data: '0:off' });
  say('b'); // already heard live
  say('c');
  for (const role of ['guest', 'agent'] as const) {
    host.people([{ ...HOST, [role]: true }]);
    await until(role, () => !!net.room.state.people.find((person) => person.id === HOST.id)?.[role]);
    say('d');
  }
  assert.equal(out.cancelled, 2);
  assert.equal(out.spoken.length, 2);
  host.people([HOST]);
  await until('member again', () => !net.room.state.people.find((person) => person.id === HOST.id)?.agent);
  net.room.setVolume(35);
  say('d');
  assert.equal(out.spoken.at(-1)?.volume, 0.35);
  net.room.toggleSpeaker();
  say('e');
  net.room.toggleSpeaker();
  say('e');
  say('f');
  peer.connectionState = 'disconnected';
  peer.onconnectionstatechange?.();
  assert.equal(out.cancelled, 4);
  peer.connectionState = 'connected';
  peer.onconnectionstatechange?.();
  say('1');
  side.close();
  assert.equal(out.cancelled, 5);
  say('2');
  net.room.leave();
  say('3');
  assert.deepEqual(out.spoken.map((line) => line.text), ['a', 'c', 'd', 'f', '1']);
  assert.deepEqual(net.room.state.lines, []);
});

test('one local reading per token, even across peers; only matching stops interrupt or remove pending lines', (t) => {
  const { out, local } = localSpeech(t);
  const player = new GuestReadingPlayer();
  player.update(new Set(['A', 'B']), false, 100);
  player.message('unknown', start('f'));
  for (const data of ['bad', 'null', '[]', start('g'), start('A'), start('f', '  '), start('a', 'x'.repeat(4097)),
    ' '.repeat(25000) + start('a'), JSON.stringify({ ...JSON.parse(start('a')), name: 'Kim' })]) player.message('A', data);
  player.message('A', start('a'));
  player.message('B', start('a'));
  player.message('A', start('b'));
  player.message('B', start('c'));
  player.message('B', stop('b'));
  player.message('B', stop('d'));
  player.message('A', start('d'));
  player.message('A', JSON.stringify({ ...JSON.parse(stop('a')), text: 'extra' }));
  assert.deepEqual(out.spoken.map((line) => line.text), ['a']);
  assert.equal(out.spoken[0].voice, local);
  assert.equal(out.cancelled, 0);
  player.message('B', stop('a'));
  assert.equal(out.cancelled, 1);
  player.message('A', start('e'));
  const ended = {} as SpeechSynthesisEvent;
  out.spoken[0].onend!(ended); // delayed end of a cancelled utterance
  assert.deepEqual(out.spoken.map((line) => line.text), ['a', 'c']);
  out.spoken[1].onend!(ended);
  player.message('A', start('c'));
  out.spoken[2].onend!(ended);
  assert.deepEqual(out.spoken.map((line) => line.text), ['a', 'c', 'e']);
  player.close();
  assert.equal(out.cancelled, 1);
});

test('no browser default or remote synthesis while waiting for device voices; leave clears pending and active lines', (t) => {
  const { out, local, remote, synth } = localSpeech(t);
  const player = new GuestReadingPlayer();
  out.voices = [remote];
  player.prepare();
  player.update(new Set(['A']), false, 100);
  player.message('A', start('a'));
  player.message('A', stop('a'));
  player.message('A', start('b'));
  assert.equal(out.spoken.length, 0);
  out.voices.push(local);
  synth.dispatchEvent(new Event('voiceschanged'));
  assert.equal(out.spoken[0].text, 'b');
  player.close();
  assert.equal(out.cancelled, 1);
  out.voices = [];
  player.update(new Set(['A']), false, 100);
  player.message('A', start('a'));
  player.close();
  out.voices.push(local);
  synth.dispatchEvent(new Event('voiceschanged'));
  assert.equal(out.spoken.length, 1);
});
