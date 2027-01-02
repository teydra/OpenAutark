// Sound and picture of a whole call's seat in an outside meeting (19.12.2026, runtime/calls/outside/bridge.ts): the page of main's
// hidden bridge window (main/bridge-window.ts). It is one more leg of the Autark call, like a member's window: connected with
// every other leg and, through the windows that host a guest link, with their web guests (guest-host.ts, the other side of the
// side line here). The meeting service's page is at the other end of one connection inside this PC.
// Two mixes that never meet, so nobody hears themselves: everyone in the call and ONE window's agents' voice go to the
// service's page; what that page hears goes to the call as this leg's microphone. A limiter holds each under full scale
// (mix-limit.ts), so two voices at once do not clip.
// The pictures go the same two ways (28.12.2026): cameras, screens and agents' pictures of the call as one picture with their names
// (shared/media/picture-mix.ts), who is seen in the meeting as this leg's screen. Each end says over the line when it shows somebody.
// Owns: those two mixes, the leg's connections and which guests it met. Never: a real microphone, a speaker (the window is
// muted), the guest link itself, or the service's page – that one gets the two mixes and the names, never a connection to a member.

import { MIX_MS, pictureMix } from '../../shared/media/picture-mix.ts';
import type { BridgePage, BridgeTold } from '../../shared/model/outside-meeting.ts';
import { PeopleAudio, type PeerLike, type PeopleAudioDeps } from '../chat/call/people-audio.ts';
import { vp8Codecs, type Outgoing, type PeerMedia } from '../chat/call/people-media.ts';
import { MemberGuests } from './member-guests.ts';
import { limitedMix } from './mix-limit.ts';

const GATHER_MS = 2_000;
/** Between the two windows nothing leaves this PC: room enough that this way takes nothing from picture or sound. */
const INSIDE_PC = { picture: 4_000_000, sound: 128_000 };
const clear = (sdp: string): string => sdp.replace(/^(a=fmtp:\d+ .*useinbandfec=1.*)$/m, `$1;maxaveragebitrate=${INSIDE_PC.sound}`);
const ctx = new AudioContext();
const inside = limitedMix(ctx); // the call, for the meeting
const outside = limitedMix(ctx); // the meeting, for the call
const playing = new Map<string, { stream: MediaStream; stop(): void }>();

/** Puts a received stream into one of the mixes (null: takes it out). */
function play(key: string, stream: MediaStream | null, into: AudioNode): void {
  const last = playing.get(key);
  if (last?.stream === stream) return;
  last?.stop();
  playing.delete(key);
  if (!stream?.getAudioTracks().length) return;
  const element = new Audio(); // a received track reaches Web Audio only while an element plays it
  element.srcObject = stream;
  element.volume = 0;
  void element.play().catch(() => undefined);
  const source = ctx.createMediaStreamSource(stream);
  source.connect(into);
  playing.set(key, { stream, stop: () => { source.disconnect(); element.srcObject = null; } });
}

let servers: RTCIceServer[] = [];
let sends: BridgeTold['sends'] = [];
const voices = new Map<string, MediaStream>();
const seen = pictureMix<MediaStreamTrack>()(); // who is seen in the call, for the meeting
const labels = new Map<string, string>(); // each tile's name
let peerNames: ReadonlyMap<string, string> = new Map();
let shown: Outgoing['video'] = null; // who is seen in the meeting, for the call

/** The screen and the camera of one leg, or that it shows none. */
function look(key: string, name: string | undefined, media: PeerMedia | null): void {
  for (const [slot, video] of [['video', media?.video], ['camera', media?.extraCamera]] as const) {
    const tile = `${key} ${slot}`;
    const track = video?.stream.getVideoTracks()[0];
    if (!track) { seen.remove(tile); labels.delete(tile); continue; }
    if (name) labels.set(tile, name); else labels.delete(tile);
    // What somebody switches off leaves `media`; a slide that stands still sends nothing new and stays.
    seen.put(tile, { track, about: { name, large: video!.kind === 'screen', shown: () => true } });
  }
}

/** Who is seen in the meeting, to every leg and guest of the call – as a screen: many small faces need its size. */
function show(track: MediaStreamTrack | null): void {
  shown = track && { kind: 'screen', track, size: { width: 1280, height: 720 }, cap: { width: 1280, height: 720, fps: 15, bitrate: 2_000_000 } };
  for (const one of [members, ...guests.all()]) one.setVideo(shown);
}

const circle = (part: Pick<PeopleAudioDeps, 'play' | 'send' | 'media' | 'side'>): PeopleAudio => new PeopleAudio({
  peer: () => new RTCPeerConnection({ iceServers: servers, bundlePolicy: 'max-bundle' }) as unknown as PeerLike,
  mic: async () => outside.stream.clone(), // a circle stops its own when it closes
  videoCodecs: vp8Codecs,
  large: true, // one person alone with the meeting: their camera in 720p, if their line carries it
  both: true,
  ...part,
});

/** The guests of the members' links: they hear and see the meeting like a member. */
const guests: MemberGuests = new MemberGuests((host, send) => {
  const one = circle({
    play: (id, stream) => play(`${host} ${id}`, stream, inside.input),
    send: async (to, data) => send(to, data),
    media: (id, media) => look(`${host} ${id}`, guests.name(host, id), media),
  });
  one.setVideo(shown);
  return one;
});

const members: PeopleAudio = circle({
  play: (id, stream) => play(id, stream, inside.input),
  send: async (to, data) => { sends.push({ to, data }); return true; },
  media: (id, media) => {
    if (media?.voice) voices.set(id, media.voice); else voices.delete(id);
    play('agents', [...voices.values()][0] ?? null, inside.input); // every window that plays the agents sends the same voice
    look(id, peerNames.get(id), media);
  },
  side: guests,
});

let leg: RTCPeerConnection | undefined;
let line: RTCDataChannel | undefined;
let told = '';
setInterval(() => {
  seen.tick();
  const now = seen.live() ? 'seen' : 'off';
  if (now !== told && line?.readyState === 'open') { line.send(now); told = now; }
}, MIX_MS);

const page: BridgePage = {
  exchange({ me, peers, ice, signals, names }) {
    peerNames = new Map(peers.map(({ id, name }) => [id, name]));
    servers = ice.length ? [{ urls: [...ice] }] : [];
    members.update(me, peers);
    for (const { from, data } of signals) members.receive(from, data);
    const pictured = new Set(labels.values());
    seen.say([...names, ...guests.names()].filter((name) => !pictured.has(name)).join('  ·  ')); // who is there without a picture
    const news = { sends, guests: guests.names() };
    sends = [];
    return news;
  },
  async answer(sdp) {
    await ctx.resume();
    leg?.close();
    const pc = leg = new RTCPeerConnection();
    show(null); // until the new connection says that somebody is seen
    let theirs: MediaStreamTrack | null = null;
    pc.ontrack = ({ track }) => { if (track.kind === 'video') theirs = track; else play('meeting', new MediaStream([track]), outside.input); };
    pc.ondatachannel = ({ channel }) => {
      line = channel;
      told = '';
      channel.onmessage = ({ data }) => { if (leg === pc) show(data === 'seen' ? theirs : null); };
    };
    pc.addTrack(inside.stream.getAudioTracks()[0], inside.stream);
    await pc.setRemoteDescription({ type: 'offer', sdp: clear(sdp) });
    const picture = pc.getTransceivers().find(({ receiver }) => receiver.track.kind === 'video');
    if (picture) { picture.direction = 'sendrecv'; await picture.sender.replaceTrack(seen.track); }
    await pc.setLocalDescription(await pc.createAnswer());
    const sent = picture?.sender.getParameters();
    if (sent?.encodings?.[0]) { sent.encodings[0].maxBitrate = INSIDE_PC.picture; await picture!.sender.setParameters(sent).catch(() => undefined); }
    if (pc.iceGatheringState !== 'complete') await new Promise<void>((done) => {
      setTimeout(done, GATHER_MS);
      pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') done(); });
    });
    return clear(pc.localDescription!.sdp);
  },
};
Object.assign(window, { autarkBridge: page });
