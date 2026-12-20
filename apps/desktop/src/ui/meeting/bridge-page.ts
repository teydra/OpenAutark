// The sound of a whole call's seat in an outside meeting (19.12.2026, runtime/calls/outside/bridge.ts): the page of main's
// hidden bridge window (main/bridge-window.ts). It is one more leg of the Autark call, like a member's window: connected with
// every other leg and, through the windows that host a guest link, with their web guests (guest-host.ts, the other side of the
// side line here). The meeting service's page is at the other end of one connection inside this PC.
// Two mixes that never meet, so nobody hears themselves: everyone in the call and ONE window's agents' voice go to the
// service's page; what that page hears goes to the call as this leg's microphone. A limiter holds each under full scale
// (mix-limit.ts), so two voices at once do not clip.
// Owns: those two mixes, the leg's connections and which guests it met. Never: a real microphone, a speaker (the window is
// muted), the guest link itself, or the service's page – that one gets mixed sound and names, nothing else.

import { callSignal, type CallSignal } from '../../shared/model/call.ts';
import type { BridgePage, BridgeTold } from '../../shared/model/outside-meeting.ts';
import { PeopleAudio, type PeerLike, type PeopleAudioDeps } from '../chat/call/people-audio.ts';
import { guestPeople } from './guest-link.ts';
import { limitedMix } from './mix-limit.ts';

const GATHER_MS = 2_000;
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
const lines = new Map<string, (text: string) => boolean>();
/** The guests of a member's link. */
const circles = new Map<string, { audio: PeopleAudio; names: string[] }>();

const circle = (part: Pick<PeopleAudioDeps, 'play' | 'send' | 'media' | 'side'>): PeopleAudio => new PeopleAudio({
  peer: () => new RTCPeerConnection({ iceServers: servers, bundlePolicy: 'max-bundle' }) as unknown as PeerLike,
  mic: async () => outside.stream.clone(), // a circle stops its own when it closes
  videoCodecs: () => RTCRtpReceiver.getCapabilities('video')?.codecs.filter((codec) => /\/(vp8|rtx)$/i.test(codec.mimeType)) ?? [],
  ...part,
});

const members = circle({
  play: (id, stream) => play(id, stream, inside.input),
  send: async (to, data) => { sends.push({ to, data }); return true; },
  media: (id, media) => {
    if (media?.voice) voices.set(id, media.voice); else voices.delete(id);
    play('agents', [...voices.values()][0] ?? null, inside.input); // every window that plays the agents sends the same voice
  },
  side: {
    open: (id, send) => { if (send) lines.set(id, send); else { lines.delete(id); without(id); } },
    message: (id, text) => fromHost(id, text),
  },
});

function without(host: string): void { circles.get(host)?.audio.close(); circles.delete(host); }

/** A frame of a member's window that has a guest link: who its guests are, and their signals for this leg. */
function fromHost(host: string, text: string): void {
  let frame: Record<string, unknown> | null;
  try { frame = JSON.parse(text) as Record<string, unknown> | null; } catch { return; }
  if (!frame || typeof frame !== 'object') return;
  if (frame.end === true) return without(host);
  const signal: CallSignal | undefined = frame.signal === undefined ? undefined : callSignal(frame.signal);
  if (signal && typeof frame.from === 'string') return circles.get(host)?.audio.receive(frame.from, signal);
  if (frame.people === undefined) return;
  const you = typeof frame.you === 'string' && /^[\w-]{6,40}$/.test(frame.you) ? frame.you : '';
  const guests = guestPeople(frame.people).filter((person) => person.guest);
  let theirs = circles.get(host);
  if (!theirs) circles.set(host, theirs = { names: [], audio: circle({
    play: (id, stream) => play(`${host} ${id}`, stream, inside.input), // a guest's microphone; nothing else of theirs counts
    send: async (to, data) => lines.get(host)?.(JSON.stringify({ signal: data, to })) ?? false,
  }) });
  theirs.names = guests.map(({ name }) => name);
  theirs.audio.update(you, you ? guests.filter((guest) => guest.media) : []);
}

let leg: RTCPeerConnection | undefined;
const page: BridgePage = {
  exchange({ me, peers, ice, signals }) {
    servers = ice.length ? [{ urls: [...ice] }] : [];
    members.update(me, peers);
    for (const { from, data } of signals) members.receive(from, data);
    const told = { sends, guests: [...circles.values()].flatMap(({ names }) => names) };
    sends = [];
    return told;
  },
  async answer(sdp) {
    await ctx.resume();
    leg?.close();
    const pc = leg = new RTCPeerConnection();
    pc.ontrack = ({ track }) => play('meeting', new MediaStream([track]), outside.input);
    pc.addTrack(inside.stream.getAudioTracks()[0], inside.stream);
    await pc.setRemoteDescription({ type: 'offer', sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    if (pc.iceGatheringState !== 'complete') await new Promise<void>((done) => {
      setTimeout(done, GATHER_MS);
      pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') done(); });
    });
    return pc.localDescription!.sdp;
  },
};
Object.assign(window, { autarkBridge: page });
