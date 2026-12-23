// The people in a call hear each other live, like a phone call app: compact, good quality, as fast as the link allows. Each PC window in the call holds one WebRTC peer connection (Chromium's: Opus, echo cancellation, noise
// suppression and auto gain on the microphone, congestion control picks the bitrate) to every other person's PC window
// the runtime names (calls.peers – in a call never another device of this person; in a meeting room every joined leg,
// with audio on one device per person). Direct between the PCs over UDP, or through the meeting server's relay where no
// direct way exists (media-relay.ts names it); the SDP goes through the runtimes' mesh link (calls.signal → runtime/calls/call-peer.ts → the event calls.signal there).
// Who offers: the smaller id (callHolder form) of a pair; the larger says hello when it sees the other, and a hello
// makes the smaller offer anew – so a signal that arrived before the other side knew the call heals by itself. An answer names
// the offer it is for: a hello and an offer that cross make two offers, and the first one's answer must not land on the second. No
// trickle: an SDP goes out with its candidates (≤ GATHER_MS of gathering, with a relay ≤ RELAY_GATHER_MS more until its candidate is there). The SDP that goes out asks the other side to
// send Opus mono with in-band FEC and DTX at ≤ AUDIO_MAX_BPS (people-sdp.ts); the sender caps itself the same way. No
// buffering of our own: the remote track plays as it comes (Chromium's jitter buffer only). A failed connection is offered
// again by the offerer for as long as the peer is in the call, and a signal that did not go out is sent again, up to RETRIES times,
// both on the one waiting rule (shared/flow/again.ts); a peer that never answered is greeted again every CONNECT_MS, and
// `state` says all along how each link stands, so nobody sits before a silent tile. Once this window's own link is back, every peer it is not connected to is greeted anew. Mute (mute.ts) disables the microphone track; leaving closes every
// connection and the microphone.
// Audio and video. The same connection also carries the agents' live voice this window plays and
// its camera or screen (people-media.ts: three slots made with the first offer, swapped without negotiating again;
// camera and screen each have their own slot). Mute stays the microphone's alone; that it is on is said on the media channel
// ("mute:1", which an older app ignores), so everybody sees who is muted; so is which agents see the peer's video
// ('seen:["Ava"]'), to that peer alone. A second channel (SIDE_CHANNEL, only where the
// caller asks for it) carries what the meeting's guests need between two members' windows (meeting/guest-people.ts).
// Owns: the peer connections of this window's call and their negotiation. Never: who is in the call (the runtime), what
// goes on the slots (people-call.ts hands it in) or the voice a live engine hears (media-leg.ts: its own microphone only).

import { PACE, againIn } from '../../../shared/flow/again.ts';
import type { CallPeer, CallSignal } from '../../../shared/model/call.ts';
import { PeerSlots, type Outgoing, type PeerMedia, type SlotLike, type SlotPeer } from './people-media.ts';
import { AUDIO_MAX_BPS, answerTo, iceName, offerOf, tunedOpus } from './people-sdp.ts';

/** How long an SDP waits for its candidates before it goes out with those it has. */
export const GATHER_MS = 1_500;
/** How much longer it waits for a relay's candidate: without it a pair with no direct way could not meet. */
export const RELAY_GATHER_MS = 3_500;
/** How long a link may take before its peer's tile says that there is none. */
export const CONNECT_MS = 15_000;
/** How long the answerer waits for the far side's first word on a channel before it speaks itself (arrived()). */
export const ARRIVED_MS = 300;
/** Tries of a signal in a row, on the one waiting rule (againIn(try, PACE.link): 1, 2, 4, 8, 16 s) – about as long as a PC keeps a dropped device in the call. */
export const RETRIES = 5;

interface MediaChannel { readonly label: string; readonly readyState: string; onopen: (() => void) | null; onclose: (() => void) | null; onmessage: ((event: { data: unknown }) => void) | null; send(data: string): void; close(): void }
const MEDIA_CHANNEL = 'autark-media-state-v1';
const SIDE_CHANNEL = 'autark-guests-v1';
/** Said once on the media channel: this window takes a camera in 720p. An older app leaves the word alone and says none. */
const LARGE = 'takes:720';
type VideoState = NonNullable<Outgoing['video']>['kind'] | 'off';
type MediaState = `${'0' | '1'}:${VideoState}`;

/** What carries the microphone on a connection (the browser's RTCRtpSender). */
interface MicSender { setParameters?(parameters: unknown): Promise<void>; getParameters?(): { encodings?: Array<Record<string, unknown>> }; replaceTrack?(track: MediaStreamTrack): Promise<void> }

/** The part of RTCPeerConnection this file uses (the browser's, or a test's fake). */
export interface PeerLike extends SlotPeer {
  readonly localDescription: { sdp: string } | null;
  readonly iceGatheringState: string;
  readonly connectionState: string;
  readonly signalingState: string;
  onicegatheringstatechange: (() => void) | null;
  onconnectionstatechange: (() => void) | null;
  createDataChannel?(label: string, init?: { ordered: boolean }): MediaChannel;
  ondatachannel?: ((event: { channel: MediaChannel }) => void) | null;
  ontrack: ((event: { streams: readonly MediaStream[]; track?: MediaStreamTrack; transceiver?: SlotLike }) => void) | null;
  addTrack(track: MediaStreamTrack, stream: MediaStream): MicSender;
  createOffer(): Promise<{ type: string; sdp?: string }>;
  createAnswer(): Promise<{ type: string; sdp?: string }>;
  setLocalDescription(description: { type: string; sdp?: string }): Promise<void>;
  setRemoteDescription(description: { type: 'offer' | 'answer'; sdp: string }): Promise<void>;
  close(): void;
}

/** How the link to a peer stands. `failed` holds until it is connected, also while the next try runs. */
export type LinkState = 'connecting' | 'connected' | 'failed';

export interface PeopleAudioDeps {
  peer(): PeerLike;
  /** `peer()` has a relay among its servers, so an SDP waits for that candidate. */
  relayed?(): boolean;
  /** How the link to a peer stands, on every change (null: it left). */
  state?(peerId: string, state: LinkState | null): void;
  /** The microphone (opened once, with echo cancellation, noise suppression, auto gain; another one comes by setMic); a rejection: receive only. */
  mic(): Promise<MediaStream>;
  /** This side only sends: nobody's sound or picture comes here, so nobody encodes one for it (an agent's picture). */
  sendOnly?: boolean;
  /** Plays a peer's audio (null: stops it). */
  play(peerId: string, stream: MediaStream | null): void;
  /** What a peer sends beside its microphone, on every change (null: its connection is gone). */
  media?(peerId: string, media: PeerMedia | null): void;
  /** A stream of one track (the browser's MediaStream, or a test's). */
  stream?(track: MediaStreamTrack): MediaStream;
  /** This window takes a camera in 720p and tells every peer so (not a phone, nor a window that shows nobody). */
  large?: boolean;
  /** The video codecs offered (none given: the browser's own list). */
  videoCodecs?(): unknown[];
  /** A text line of its own to each peer whose app knows it too: `send` once it is open, null when it is gone. */
  side?: { open(peerId: string, send: ((text: string) => boolean) | null): void; message(peerId: string, text: string): void };
  send(to: string, data: CallSignal): Promise<boolean>;
  wait?(ms: number): Promise<void>;
}

interface Link { pc: PeerLike; offerer: boolean; tries: number; slots: PeerSlots; /** Carries the microphone (null: this side had none; undefined: not there yet). */ mic?: MicSender | null; channel?: MediaChannel; published?: MediaState; saidMuted: boolean; farMuted: boolean; farLarge?: true; saidSeen: string; farSeen: string[]; side?: MediaChannel }

const SEEN = 'seen:';
/** The agents' names in a "seen:" message, fit to show; undefined: it is none. */
function seenNames(data: unknown): string[] | undefined {
  if (typeof data !== 'string' || !data.startsWith(SEEN) || data.length > 1_000) return undefined;
  try {
    const names: unknown = JSON.parse(data.slice(SEEN.length));
    if (!Array.isArray(names)) return undefined;
    return names.filter((name) => typeof name === 'string').map((name) => name.replace(/\s+/g, ' ').trim().slice(0, 60)).filter(Boolean).slice(0, 8);
  } catch { return undefined; }
}

/**
 * A channel the far side made. Chromium calls it open while `datachannel` fires, a moment before it can send, and a word
 * said in that moment is lost without an error: the video came, and nobody was told to show it. So it counts as open once
 * the far side is heard on it (who made it speaks first), or after `quiet`.
 */
function arrived(channel: MediaChannel, quiet: Promise<void>): MediaChannel {
  let sure = false;
  const line: MediaChannel = {
    label: channel.label,
    get readyState() { return sure || channel.readyState !== 'open' ? channel.readyState : 'connecting'; },
    onopen: null, onclose: null, onmessage: null,
    send: (data) => channel.send(data),
    close: () => channel.close(),
  };
  const open = () => {
    if (sure || channel.readyState !== 'open') return;
    sure = true;
    line.onopen?.();
  };
  channel.onmessage = (event) => { open(); line.onmessage?.(event); };
  channel.onclose = () => line.onclose?.();
  void quiet.then(() => { channel.onopen = open; open(); });
  return line;
}

export class PeopleAudio {
  private readonly deps: PeopleAudioDeps;
  private me = '';
  private peers = new Set<string>();
  private readonly links = new Map<string, Link>();
  private readonly stands = new Map<string, { state: LinkState }>();
  private stream?: Promise<MediaStream | undefined>;
  private muted = false;
  private alone = false;
  private sending: Outgoing = { voice: null, video: null };
  private seen: (peerId: string) => readonly string[] = () => [];
  private closed = false;

  constructor(deps: PeopleAudioDeps) { this.deps = deps; }

  /** Who this window is and whom it hears now: new peers are greeted, gone ones closed. `relinked`: its link to its PC was down, signals may be lost – whoever is not connected is greeted too. */
  update(me: string, peers: readonly CallPeer[], relinked = false): void {
    if (this.closed) return;
    this.me = me;
    const next = new Set(peers.map((peer) => peer.id).filter((id) => id !== me));
    for (const id of [...this.links.keys()]) if (!next.has(id)) { void this.deps.send(id, { op: 'bye' }).catch(() => false); this.drop(id); }
    for (const id of [...this.stands.keys()]) if (!next.has(id)) this.stand(id, null);
    const added = [...next].filter((id) => !this.peers.has(id) || (relinked && this.links.get(id)?.pc.connectionState !== 'connected'));
    this.peers = next;
    for (const id of added) this.greet(id);
  }

  /** A signal from a peer (the event calls.signal); one from a window that is no peer now is left alone (its hello heals it). */
  receive(from: string, data: CallSignal): void {
    if (this.closed || !this.peers.has(from)) return;
    if (data.op === 'hello') { if (this.offers(from)) void this.offer(from).catch(() => undefined); }
    else if (data.op === 'offer') void this.answer(from, data.sdp).catch(() => undefined);
    else if (data.op === 'answer') void this.answered(from, data.sdp);
    else if (data.op === 'bye') { this.drop(from); this.stand(from, null); }
  }

  setMuted(on: boolean): void {
    this.muted = on;
    void this.stream?.then((stream) => { for (const track of stream?.getAudioTracks() ?? []) track.enabled = !on; });
    for (const link of this.links.values()) this.publish(link);
  }

  /** Another microphone from now on, on every connection as it stands; the old one stays its maker's to close. */
  async setMic(stream: MediaStream): Promise<void> {
    const track = stream.getAudioTracks()[0];
    if (this.closed || !track) return;
    for (const one of stream.getAudioTracks()) one.enabled = !this.muted;
    this.stream = Promise.resolve(stream);
    await Promise.all([...this.links].map(async ([id, link]) => {
      if (link.mic === undefined) return; // still opening: it takes the new one (open())
      const swapped = await link.mic?.replaceTrack?.(track).then(() => true, () => false) ?? false;
      if (!swapped && this.links.get(id) === link) this.greet(id); // it had no microphone: only a new connection carries one
    }));
  }

  /** The agents' voice this window plays, for every peer (null: none). The track stays its maker's. */
  setVoice(track: MediaStreamTrack | null): void {
    if (this.sending.voice !== track) this.change({ ...this.sending, voice: track });
  }

  /** This window's camera or screen, for every peer (null: none). The track stays its maker's. */
  setVideo(video: Outgoing['video']): void {
    if (this.sending.video?.track !== video?.track || this.sending.video?.kind !== video?.kind) this.change({ ...this.sending, video });
  }

  /** Whether this window's camera goes to one device alone, whoever else it is connected to counted: that one gets it large, if it takes it. */
  setAlone(on: boolean): void {
    this.alone = on;
    for (const link of this.links.values()) link.slots.enlarge(on && !!link.farLarge);
  }

  /** Which agents see a peer's video here now, by name: each peer hears it of its own. */
  setSeen(seen: (peerId: string) => readonly string[]): void {
    this.seen = seen;
    for (const [id, link] of this.links) this.publishSeen(id, link);
  }

  /** This window leaves the call: every connection and the microphone close. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const id of [...this.links.keys()]) { void this.deps.send(id, { op: 'bye' }).catch(() => false); this.drop(id); }
    for (const id of [...this.stands.keys()]) this.stand(id, null);
    void this.stream?.then((stream) => { for (const track of stream?.getTracks() ?? []) track.stop(); });
  }

  /** The peer connection to `id` while it stands (tests read its state). */
  link(id: string): PeerLike | undefined { return this.links.get(id)?.pc; }

  private offers(id: string): boolean { return this.me < id; }

  private change(next: Outgoing): void {
    this.sending = next;
    if (this.closed) return;
    for (const link of this.links.values()) {
      void link.slots.send(next).then(() => { if (this.sending === next) this.publish(link); });
    }
  }

  /** Says how the link to `id` stands and, until it is connected, watches over it. */
  private stand(id: string, state: LinkState | null): void {
    const now = this.stands.get(id);
    if (!this.deps.state || state === (now?.state ?? null) || (state === 'connecting' && now?.state === 'failed')) return;
    if (state === null) this.stands.delete(id);
    else if (state === 'failed' && now) now.state = state;
    else { const next = { state }; this.stands.set(id, next); if (state !== 'connected') void this.watch(id, next); }
    this.deps.state(id, state);
  }

  private async watch(id: string, waiting: { state: LinkState }): Promise<void> {
    for (;;) {
      await this.wait(CONNECT_MS);
      if (this.closed || this.stands.get(id) !== waiting) return;
      this.stand(id, 'failed');
      if ((this.links.get(id)?.pc.connectionState ?? 'new') === 'new') this.greet(id); // nobody answered yet
    }
  }

  private greet(id: string): void {
    this.stand(id, 'connecting');
    if (this.offers(id)) void this.offer(id).catch(() => undefined);
    else void this.say(id, { op: 'hello' });
  }

  /** Sends a signal, again while it does not go out – only as long as the link to `id` is the one it was for. */
  private async say(id: string, data: CallSignal): Promise<void> {
    const link = this.links.get(id);
    for (let tries = 1; !this.closed && this.peers.has(id) && this.links.get(id) === link; tries++) {
      if (await this.deps.send(id, data).catch(() => false) || tries > RETRIES) return;
      await this.wait(againIn(tries, PACE.link));
    }
  }

  private microphone(): Promise<MediaStream | undefined> {
    this.stream ??= this.deps.mic().then((stream) => { for (const track of stream.getAudioTracks()) track.enabled = !this.muted; return stream; }, () => undefined);
    return this.stream;
  }

  /** A fresh connection to `id` (the old one closes) with this window's microphone on it. */
  private async open(id: string, offerer: boolean, tries = 0): Promise<Link | undefined> {
    this.drop(id);
    const pc = this.deps.peer();
    const link: Link = { pc, offerer, tries, slots: new PeerSlots(pc, () => this.deps.videoCodecs?.() ?? [], this.deps.sendOnly), saidMuted: false, farMuted: false, saidSeen: '[]', farSeen: [] };
    this.links.set(id, link);
    this.stand(id, 'connecting');
    const bind = (channel: MediaChannel) => {
      if (channel.label === SIDE_CHANNEL && this.deps.side && !link.side && this.links.get(id) === link) { this.bindSide(id, link, channel); return; }
      if (this.links.get(id) !== link || channel.label !== MEDIA_CHANNEL || link.channel) { channel.close(); return; }
      link.channel = channel;
      channel.onopen = () => {
        if (this.links.get(id) !== link) return;
        this.publish(link);
        this.publishSeen(id, link);
        if (this.deps.large) try { channel.send(LARGE); } catch { /* closing */ }
      };
      channel.onmessage = (event) => {
        if (this.links.get(id) !== link || link.channel !== channel) return;
        if (event.data === 'mute:1' || event.data === 'mute:0') { link.farMuted = event.data === 'mute:1'; this.report(id, link); return; }
        if (event.data === LARGE) { link.farLarge = true; link.slots.enlarge(this.alone); return; }
        const seen = seenNames(event.data);
        if (seen) { link.farSeen = seen; this.report(id, link); return; }
        const state = typeof event.data === 'string' ? /^([01]):(off|camera|screen)$/.exec(event.data) : null;
        if (!state) return;
        link.slots.select(state[2] as VideoState, state[1] === '1');
        this.report(id, link);
      };
      channel.onclose = () => {
        if (this.links.get(id) !== link || link.channel !== channel) return;
        link.slots.select('off', false);
        link.farSeen = [];
        this.report(id, link);
      };
    };
    if (offerer && pc.createDataChannel) {
      bind(pc.createDataChannel(MEDIA_CHANNEL, { ordered: true }));
      if (this.deps.side) bind(pc.createDataChannel(SIDE_CHANNEL, { ordered: true }));
    }
    if (!offerer) pc.ondatachannel = (event) => bind(arrived(event.channel, this.wait(ARRIVED_MS)));
    pc.ontrack = (event) => {
      if (this.links.get(id) !== link) return;
      const role = link.slots.role(event.transceiver, event.track?.kind);
      if (!role) return;
      if (role === 'mic') { if (event.streams[0]) this.deps.play(id, event.streams[0]); return; }
      if (!event.track) return;
      link.slots.got(role, this.deps.stream?.(event.track) ?? new MediaStream([event.track]));
      this.report(id, link);
    };
    pc.onconnectionstatechange = () => {
      if (this.links.get(id) !== link) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        link.slots.select('off', false);
        this.report(id, link);
      }
      if (pc.connectionState === 'connected') link.tries = 0;
      if (pc.connectionState === 'connected' || pc.connectionState === 'failed') this.stand(id, pc.connectionState);
      if (pc.connectionState === 'disconnected') this.stand(id, 'connecting');
      if (pc.connectionState === 'failed') void this.again(id, link).catch(() => undefined);
    };
    let asked = this.microphone();
    let stream = await asked;
    while (asked !== this.stream) { asked = this.microphone(); stream = await asked; } // another one was chosen meanwhile
    if (this.links.get(id) !== link) return undefined;
    const track = stream?.getAudioTracks()[0];
    if (!track || !stream) {
      link.mic = null;
      // The incoming offer already creates the answerer's receive-only mic slot. Adding another leaves an unnegotiated one.
      if (offerer) pc.addTransceiver('audio', { direction: 'recvonly' });
    } else {
      const sender = pc.addTrack(track, stream);
      link.mic = sender;
      const parameters = sender.getParameters?.();
      if (parameters && sender.setParameters) {
        const encodings = parameters.encodings?.length ? parameters.encodings : [{}];
        void sender.setParameters({ ...parameters, encodings: encodings.map((encoding) => ({ ...encoding, maxBitrate: AUDIO_MAX_BPS, priority: 'high', networkPriority: 'high' })) }).catch(() => undefined);
      }
    }
    // the answerer takes the three slots from the offer once it is set (answer())
    if (offerer) { link.slots.make(); await link.slots.send(this.sending); }
    return this.links.get(id) === link ? link : undefined;
  }

  private async offer(id: string, tries = 0): Promise<void> {
    const link = await this.open(id, true, tries);
    if (!link) return;
    await link.pc.setLocalDescription(await link.pc.createOffer());
    await this.out(id, link, 'offer');
  }

  private async answer(id: string, sdp: string): Promise<void> {
    const link = await this.open(id, false);
    if (!link) return;
    await link.pc.setRemoteDescription({ type: 'offer', sdp });
    link.slots.take();
    await link.slots.send(this.sending);
    await link.pc.setLocalDescription(await link.pc.createAnswer());
    await this.out(id, link, 'answer', iceName(sdp));
    await link.slots.tune();
  }

  private async answered(id: string, sdp: string): Promise<void> {
    const link = this.links.get(id);
    if (!link?.offerer || link.pc.signalingState !== 'have-local-offer') return;
    const offer = offerOf(sdp);
    if (offer && offer !== iceName(link.pc.localDescription?.sdp)) return; // to an offer before this one; ours is still being answered
    await link.pc.setRemoteDescription({ type: 'answer', sdp }).catch(() => undefined);
    await link.slots.tune();
  }

  /** The description goes out once its candidates are there (or GATHER_MS passed and, with a relay, the relay's own). */
  private async out(id: string, link: Link, op: 'offer' | 'answer', offer?: string): Promise<void> {
    const { pc } = link;
    if (pc.iceGatheringState !== 'complete') {
      await Promise.race([
        new Promise<void>((resolve) => { pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') resolve(); }; }),
        this.wait(GATHER_MS),
      ]);
      const step = 250;
      for (let left = this.deps.relayed?.() ? RELAY_GATHER_MS : 0; left > 0 && pc.iceGatheringState !== 'complete' && !pc.localDescription?.sdp.includes(' typ relay '); left -= step) await this.wait(step);
    }
    const sdp = pc.localDescription?.sdp;
    if (!sdp || this.links.get(id) !== link) return;
    await this.say(id, { op, sdp: tunedOpus(offer ? answerTo(offer, sdp) : sdp) });
  }

  private async again(id: string, link: Link): Promise<void> {
    if (!link.offerer) return;
    await this.wait(againIn(link.tries + 1, PACE.link));
    if (this.links.get(id) === link && !this.closed) await this.offer(id, link.tries + 1);
  }

  private report(id: string, link: Link): void {
    this.deps.media?.(id, { ...link.slots.media(), ...(link.farMuted ? { muted: true as const } : {}), ...(link.farSeen.length ? { seenBy: link.farSeen } : {}) });
  }

  private bindSide(id: string, link: Link, channel: MediaChannel): void {
    const side = this.deps.side!;
    link.side = channel;
    let told = false;
    const open = () => {
      if (told || this.links.get(id) !== link || channel.readyState !== 'open') return;
      told = true;
      side.open(id, (text) => {
        if (channel.readyState !== 'open') return false;
        try { channel.send(text); return true; } catch { return false; } // closing
      });
    };
    channel.onopen = open;
    channel.onmessage = (event) => {
      if (this.links.get(id) !== link || typeof event.data !== 'string') return;
      open();
      side.message(id, event.data);
    };
    channel.onclose = () => { if (this.links.get(id) === link && told) { told = false; side.open(id, null); } };
  }

  private publish(link: Link): void {
    if (this.muted !== link.saidMuted && link.channel?.readyState === 'open') {
      try { link.channel.send(this.muted ? 'mute:1' : 'mute:0'); link.saidMuted = this.muted; } catch { /* closing */ }
    }
    const state: MediaState = `${this.sending.voice ? '1' : '0'}:${this.sending.video?.kind ?? 'off'}`;
    if (state === link.published || link.channel?.readyState !== 'open') return;
    try {
      link.channel.send(state);
      link.published = state;
    } catch { /* closing */ }
  }

  private publishSeen(id: string, link: Link): void {
    const names = JSON.stringify(this.seen(id).slice(0, 8).map((name) => name.slice(0, 60)));
    if (names === link.saidSeen || link.channel?.readyState !== 'open') return;
    try { link.channel.send(`${SEEN}${names}`); link.saidSeen = names; } catch { /* closing */ }
  }

  private drop(id: string): void {
    const link = this.links.get(id);
    if (!link) return;
    this.links.delete(id);
    link.channel?.close();
    if (link.side) { link.side.close(); this.deps.side?.open(id, null); }
    try { link.pc.close(); } catch { /* closed already */ }
    this.deps.play(id, null);
    this.deps.media?.(id, null);
  }

  private wait(ms: number): Promise<void> {
    return this.deps.wait?.(ms) ?? new Promise((resolve) => setTimeout(resolve, ms));
  }
}
