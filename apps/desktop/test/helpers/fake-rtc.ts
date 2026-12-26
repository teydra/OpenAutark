// A fake RTCPeerConnection for people audio (ui/chat/call/people-audio.ts, people-media.ts): transceivers as Chromium keeps
// them – mids with the first description, an offer's m-lines taken by the answerer in order (a track added before takes the
// first) – and, with `auto`, a track event per m-line when the other side's description is set. The SDP carries the m-line
// kinds in an extra line; nothing is sent anywhere.
// Owns: the fake. Never: media or a network.

import type { PeerLike } from '../../src/ui/chat/call/people-audio.ts';
import type { SenderParameters, SlotLike } from '../../src/ui/chat/call/people-media.ts';

export const SDP = ['v=0', 'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=rtpmap:111 opus/48000/2', 'a=fmtp:111 minptime=10;useinbandfec=1', 'a=candidate:1 1 udp 1 192.168.1.2 50000 typ host'].join('\r\n');

export class FakeSlot implements SlotLike {
  mid: string | null = null;
  readonly kind: 'audio' | 'video';
  direction: string;
  parameters: SenderParameters = { encodings: [{}] };
  codecs?: unknown[];
  track: MediaStreamTrack | null;
  readonly replaced: Array<MediaStreamTrack | null> = [];
  changed?: (track: MediaStreamTrack | null) => void;
  readonly sender = {
    replaceTrack: async (track: MediaStreamTrack | null) => { this.track = track; this.replaced.push(track); this.changed?.(track); },
    getParameters: () => ({ ...this.parameters, encodings: this.parameters.encodings?.map((encoding) => ({ ...encoding })) }),
    setParameters: async (parameters: unknown) => { this.parameters = parameters as SenderParameters; },
  };
  constructor(kind: 'audio' | 'video', direction: string, track: MediaStreamTrack | null = null) {
    this.kind = kind;
    this.direction = direction;
    this.track = track;
  }
  setCodecPreferences(codecs: unknown[]) { this.codecs = codecs; }
}

export class FakeChannel {
  readyState = 'connecting';
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  other?: FakeChannel;
  readonly label: string; constructor(label: string) { this.label = label; }
  send(data: string) { this.other?.onmessage?.({ data }); }
  close() { this.readyState = 'closed'; this.onclose?.(); }
}

export class FakePeer implements PeerLike {
  localDescription: { sdp: string } | null = null;
  iceGatheringState = 'complete';
  connectionState = 'new';
  signalingState = 'stable';
  readonly remote: Array<{ type: string; sdp: string }> = [];
  readonly slots: FakeSlot[] = [];
  tracks = 0;
  recvOnly = 0;
  offers = 0;
  closed = false;
  onicegatheringstatechange: (() => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  ontrack: PeerLike['ontrack'] = null;
  ondatachannel: PeerLike['ondatachannel'] = null;
  /** The media channel, the first one made; a side channel comes after it. */
  channel?: FakeChannel;
  readonly channels: FakeChannel[] = [];
  createDataChannel(label: string) { const made = new FakeChannel(label); this.channels.push(made); this.channel ??= made; return made; }
  /** What the browser estimates that the line carries, in bits per second (undefined: it does not say). */
  line?: number;
  private readonly auto: boolean;
  readonly remoteTracks: Array<EventTarget & { id: string; kind: string; muted: boolean; readyState: string }> = [];

  constructor(auto = false) { this.auto = auto; }

  /** The microphone sender's parameters (the first track added). */
  get bitrate(): SenderParameters | undefined { return this.slots[0]?.parameters; }

  addTrack(track: MediaStreamTrack) {
    this.tracks++;
    const slot = new FakeSlot('audio', 'sendrecv', track);
    this.slots.push(slot);
    return slot.sender;
  }

  addTransceiver(kind: 'audio' | 'video', init: { direction: 'recvonly' | 'sendrecv' }) {
    if (init.direction === 'recvonly') this.recvOnly++;
    const slot = new FakeSlot(kind, init.direction);
    this.slots.push(slot);
    return slot;
  }

  getTransceivers() { return this.slots; }

  async getStats() { return [{ type: 'candidate-pair', nominated: true, state: 'succeeded', ...(this.line === undefined ? {} : { availableOutgoingBitrate: this.line }) }]; }

  private described(): string {
    return `${SDP}\r\nx-slots:${this.slots.filter((slot) => slot.mid !== null).map((slot) => slot.kind).join(',')}`;
  }

  async createOffer() {
    this.offers++;
    return { type: 'offer', sdp: `${SDP}\r\nx-slots:${this.slots.map((slot) => slot.kind).join(',')}` };
  }

  async createAnswer() { return { type: 'answer', sdp: this.described() }; }

  async setLocalDescription(description: { type: string; sdp?: string }) {
    if (description.type === 'offer') this.slots.forEach((slot, at) => { slot.mid ??= String(at); });
    this.localDescription = { sdp: description.sdp ?? '' };
    this.signalingState = description.type === 'offer' ? 'have-local-offer' : 'stable';
  }

  async setRemoteDescription(description: { type: 'offer' | 'answer'; sdp: string }) {
    this.remote.push(description);
    this.signalingState = description.type === 'offer' ? 'have-remote-offer' : 'stable';
    const kinds = (/x-slots:([a-z,]+)/.exec(description.sdp)?.[1] ?? '').split(',').filter(Boolean) as Array<'audio' | 'video'>;
    if (description.type === 'offer') kinds.forEach((kind, at) => {
      const reused = at === 0 ? this.slots.find((slot) => slot.mid === null && slot.track && slot.kind === kind) : undefined;
      const slot = reused ?? new FakeSlot(kind, 'recvonly');
      slot.mid = String(at);
      if (!reused) this.slots.push(slot);
    });
    if (!this.auto) return;
    const negotiated = this.slots.filter((slot) => slot.mid !== null).sort((a, b) => Number(a.mid) - Number(b.mid));
    kinds.forEach((kind, at) => {
      const track = Object.assign(new EventTarget(), { kind, id: `remote-${at}`, muted: true, readyState: 'live' });
      this.remoteTracks[at] = track;
      this.ontrack?.({ streams: at === 0 ? [{ id: 'mic' } as unknown as MediaStream] : [], track: track as unknown as MediaStreamTrack, transceiver: negotiated[at] });
    });
  }

  close() { this.closed = true; }
}
