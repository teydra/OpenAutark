// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.9, package P4; NOTES-P4.md §3 – instead of DESIGN's hidden renderer):
// the media leg of a WebRTC engine (codex-live, gpt-live) when the call's audio comes from the Audio Port – a werift peer
// in the runtime itself. It offers one audio line in G.711 μ-law (PCMU, 8 kHz; werift has no Opus encoder, GPT-Live
// accepts PCMU – tested 07.12.2026) and the 'oai-events' data channel Live expects. The port's PCM16 24 kHz goes out
// in real time, one packet per 20 ms (a piped file arrives at once; silence fills the gaps so the voice hears the end of a
// turn); the answer's RTP comes back as PCM16 24 kHz. The packets due are counted from the clock, not from timer ticks: a
// 20 ms interval fires late (about every 35 ms on Windows, measured 08.12.2026), which sent the audio at 57 % speed.
// Owns: that peer, its pacing and its codec steps. Never: a credential (the engine creates the call), the port's socket.

import type { RTCPeerConnection } from 'werift';
import { MuLaw8ToPcm24, Pcm24ToMuLaw8 } from './g711.ts';

const PACKET = 160; // 20 ms of 8 kHz μ-law
const PACKET_MS = 20;
/** After a stall at most this many packets go out at once (500 ms); time further back is not made up. */
const MAX_BURST = 25;
const SILENCE = 0xff; // μ-law zero
/** At most this much queued input (5 min at 8 kHz); older audio is dropped first. */
const MAX_QUEUED = 8_000 * 300;
const GATHER_MS = 1_500;

export interface RuntimeLegOptions {
  /** Answer audio, PCM16 LE mono 24 kHz, in arrival order (raw: μ-law 8 kHz as it came in the RTP). */
  onAudio(pcm: Uint8Array): void;
  /**
   * 3.1.161 phone calls: bytes in and out are μ-law 8 kHz already (a phone network's PCMU) – no 24 kHz round trip, and a
   * short queue of `maxQueuedMs` (a phone line plays live; old caller audio is dropped first). Same pacing and RTP.
   */
  raw?: { maxQueuedMs: number };
  /** The peer failed or closed. */
  onClosed?(why: string): void;
  /** Tests: the timer that paces packets, and the clock (ms, monotonic) that counts how many are due. */
  every?: (ms: number, run: () => void) => { stop(): void };
  now?: () => number;
}

/** secp384r1's TLS code. */
const SECP384R1 = 24;

/**
 * OpenAI's media servers sign DTLS with an ECDSA P-384 certificate (seen 07.12.2026). In DTLS 1.2 a server may only use
 * an ECDSA certificate on a curve the client lists in supported_groups (RFC 8422 §5.1), and werift lists only X25519 and
 * P-256 – so the server ends the handshake at the ClientHello (alert 40). Listing P-384 last lets it use its certificate;
 * the key exchange itself stays on X25519 or P-256, which the server prefers and werift supports.
 */
function allowP384Certificates(werift: typeof import('werift')): void {
  const list = (werift as unknown as { NamedCurveAlgorithmList?: number[] }).NamedCurveAlgorithmList;
  if (Array.isArray(list) && !list.includes(SECP384R1)) list.push(SECP384R1);
}

const realEvery =(ms: number, run: () => void) => { const timer = setInterval(run, ms); timer.unref?.(); return { stop: () => clearInterval(timer) }; };

export class RuntimeLeg {
  private pc: RTCPeerConnection | null = null;
  private track: { writeRtp(packet: unknown): void } | null = null;
  private readonly options: RuntimeLegOptions;
  private readonly down = new Pcm24ToMuLaw8();
  private readonly up = new MuLaw8ToPcm24();
  private queue: Uint8Array[] = [];
  private queued = 0;
  private muted = false;
  private outputCut = false;
  private pacing: { stop(): void } | null = null;
  private seq = Math.floor(Math.random() * 65_535);
  private stamp = Math.floor(Math.random() * 2 ** 31);
  private closed = false;
  private RtpPacket: (typeof import('werift'))['RtpPacket'] | null = null;
  private RtpHeader: (typeof import('werift'))['RtpHeader'] | null = null;

  constructor(options: RuntimeLegOptions) { this.options = options; }

  /** The SDP offer (all candidates in it) for the engine's call creation. */
  async offer(): Promise<string> {
    const werift = await import('werift');
    this.RtpPacket = werift.RtpPacket;
    this.RtpHeader = werift.RtpHeader;
    allowP384Certificates(werift);
    const pc = new werift.RTCPeerConnection({
      iceServers: [], iceUseDefaultStunServer: false, bundlePolicy: 'max-bundle', // one transport: the answer bundles audio and the data channel
      codecs: { audio: [new werift.RTCRtpCodecParameters({ mimeType: 'audio/PCMU', clockRate: 8000, channels: 1, payloadType: 0 })], video: [] },
    } as ConstructorParameters<typeof werift.RTCPeerConnection>[0]);
    this.pc = pc;
    const track = new werift.MediaStreamTrack({ kind: 'audio' });
    this.track = track;
    const transceiver = pc.addTransceiver(track, { direction: 'sendrecv' });
    transceiver.onTrack.subscribe((remote) => { remote.onReceiveRtp.subscribe((rtp) => { if (!this.closed && !this.outputCut && rtp.header.payloadType === 0) this.options.onAudio(this.options.raw ? new Uint8Array(rtp.payload) : this.up.push(rtp.payload)); }); });
    pc.createDataChannel('oai-events', { ordered: true });
    pc.connectionStateChange.subscribe((state) => { if ((state === 'failed' || state === 'closed') && !this.closed) { this.close(); this.options.onClosed?.(`media ${state}`); } });
    await pc.setLocalDescription(await pc.createOffer());
    const started = Date.now();
    while (pc.iceGatheringState !== 'complete' && Date.now() - started < GATHER_MS) await new Promise((resolve) => setTimeout(resolve, 50));
    const sdp = pc.localDescription?.sdp ?? '';
    if (!sdp) throw new Error('The audio leg made no offer.');
    return sdp;
  }

  /** The provider's answer: media starts, paced from now on. */
  async answer(sdp: string): Promise<void> {
    if (!this.pc || this.closed) return;
    await this.pc.setRemoteDescription({ type: 'answer', sdp });
    const now = this.options.now ?? (() => performance.now());
    const start = now();
    let slot = 0; // 20 ms slots since start that are dealt with
    this.pacing = (this.options.every ?? realEvery)(PACKET_MS, () => {
      const due = Math.floor((now() - start) / PACKET_MS);
      for (slot = Math.max(slot, due - MAX_BURST); slot < due; slot++) this.tick();
    });
  }

  /** The port's audio, PCM16 LE mono 24 kHz, any length. */
  send(pcm: Uint8Array): void {
    if (this.closed) return;
    const ulaw = this.options.raw ? pcm.slice() : this.down.push(pcm);
    if (!ulaw.byteLength) return;
    this.queue.push(ulaw);
    this.queued += ulaw.byteLength;
    const max = this.options.raw ? Math.max(PACKET, this.options.raw.maxQueuedMs * 8) : MAX_QUEUED;
    while (this.queued > max && this.queue.length > 1) this.queued -= this.queue.shift()!.byteLength;
  }

  setMuted(on: boolean): void { this.muted = on; }

  /** A stop: the voice's audio is dropped (not queued) until it is lifted. */
  setOutputCut(on: boolean): void { this.outputCut = on; }

  /** How much input still waits, in ms. */
  get pendingMs(): number { return Math.round(this.queued / 8); }

  /** One 20 ms packet: queued audio, else silence (muted: silence, the queue keeps). */
  private tick(): void {
    if (this.closed || !this.track || !this.RtpPacket || !this.RtpHeader) return;
    const payload = Buffer.alloc(PACKET, SILENCE);
    if (!this.muted) {
      let filled = 0;
      while (filled < PACKET && this.queue.length) {
        const head = this.queue[0];
        const take = Math.min(PACKET - filled, head.byteLength);
        payload.set(head.subarray(0, take), filled);
        filled += take;
        this.queued -= take;
        if (take === head.byteLength) this.queue.shift(); else this.queue[0] = head.subarray(take);
      }
    }
    this.seq = (this.seq + 1) & 0xffff;
    this.stamp = (this.stamp + PACKET) >>> 0;
    const header = new this.RtpHeader({ payloadType: 0, sequenceNumber: this.seq, timestamp: this.stamp, marker: false });
    try { this.track.writeRtp(new this.RtpPacket(header, payload)); } catch { /* the peer is going away */ }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.pacing?.stop();
    this.pacing = null;
    const pc = this.pc;
    this.pc = null;
    void pc?.close().catch(() => undefined);
  }
}
