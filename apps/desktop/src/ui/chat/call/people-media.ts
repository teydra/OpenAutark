// Meetings v2 (10.12.2026, owner: "du hörst die Audio von den anderen … und die KI hat auch ihr Audio da drin … siehst die
// Leute, wenn die ihr Bild anschalten"): what a people-audio connection carries beside the microphone – two more slots
// (transceivers), made with the first offer, in this order after the microphone's: the agents' voice (audio) and one video
// (camera or screen). What goes on a slot is swapped with replaceTrack, so turning either on or off never negotiates again
// and the microphone's sound never stops. The receiver cannot tell from a track whether it is on, or a camera from a
// screen: that is said with the signal {op: 'media'}. The slots carry no stream id, so an older app, which plays only a
// track that has one, goes on hearing the microphone alone. Video is capped per sender (VIDEO_CAPS; VP8 alone keeps the
// SDP well inside MAX_CALL_SDP) – every other person gets their own copy.
// Owns: the two slots of one connection: which is which, what is sent on them, their caps and what the far side says it
// sends. Never: negotiation (people-audio.ts), capturing (call-view.ts, voice-out.ts) or what the page shows (people-call.ts).

import type { CallShareKind } from '../../../shared/model/call-share.ts';

export interface SenderParameters { encodings?: Array<Record<string, unknown>>; degradationPreference?: string }
export interface SenderLike {
  replaceTrack?(track: MediaStreamTrack | null): Promise<void>;
  getParameters?(): SenderParameters;
  setParameters?(parameters: SenderParameters): Promise<void>;
}
export interface SlotLike {
  readonly mid: string | null;
  direction: string;
  readonly sender: SenderLike;
  setCodecPreferences?(codecs: unknown[]): void;
}
/** The part of RTCPeerConnection the slots use. */
export interface SlotPeer {
  addTransceiver(kind: 'audio' | 'video', init: { direction: 'recvonly' | 'sendrecv' }): unknown;
  getTransceivers(): readonly SlotLike[];
}

/** What this window sends beside its microphone, the same to every peer. */
export interface Outgoing {
  voice: MediaStreamTrack | null;
  video: { kind: CallShareKind; track: MediaStreamTrack } | null;
}

/** What one peer sends beside its microphone. `voiced`: it carries the agents' live voice now. */
export interface PeerMedia {
  voice?: MediaStream;
  voiced: boolean;
  video?: { kind: CallShareKind; stream: MediaStream };
}

/** The most each person is sent: the picture's size (it is scaled down to fit), its rate and bits per second. */
export const VIDEO_CAPS: Record<CallShareKind, { width: number; height: number; fps: number; bitrate: number }> = {
  camera: { width: 640, height: 360, fps: 15, bitrate: 600_000 },
  screen: { width: 1280, height: Infinity, fps: 8, bitrate: 1_500_000 },
};

/** How far a `kind` picture of this size is scaled down before it is sent (1: as it is). */
export function scaleDown(kind: CallShareKind, size: { width?: number; height?: number }): number {
  const cap = VIDEO_CAPS[kind];
  return Math.max(1, (size.width ?? 0) / cap.width, (size.height ?? 0) / cap.height);
}

export class PeerSlots {
  private readonly pc: SlotPeer;
  private readonly codecs: () => unknown[];
  private voice?: SlotLike;
  private video?: SlotLike;
  private sent: { voice: MediaStreamTrack | null; video: MediaStreamTrack | null } = { voice: null, video: null };
  private out: Outgoing = { voice: null, video: null };
  private queue: Promise<void> = Promise.resolve();
  private heard: { voice?: MediaStream; video?: MediaStream } = {};
  private said: { voice: boolean; video: CallShareKind | null } = { voice: false, video: null };

  constructor(pc: SlotPeer, codecs: () => unknown[] = () => []) {
    this.pc = pc;
    this.codecs = codecs;
  }

  /** The offerer's side: makes the two slots, after the microphone's, before the offer. */
  make(): void {
    this.pc.addTransceiver('audio', { direction: 'sendrecv' });
    this.pc.addTransceiver('video', { direction: 'sendrecv' });
    this.take();
  }

  /** Finds the two slots (the answerer: once the offer is set) and says they send too; an older app's offer has none. */
  take(): void {
    const all = this.pc.getTransceivers();
    // before the first description the offerer's slots have no mid yet: they are the last two made
    const negotiated = all.filter((slot) => slot.mid !== null);
    [this.voice, this.video] = negotiated.length ? [negotiated[1], negotiated[2]] : [all.at(-2), all.at(-1)];
    for (const slot of [this.voice, this.video]) if (slot) slot.direction = 'sendrecv';
    const codecs = this.codecs();
    if (codecs.length) try { this.video?.setCodecPreferences?.(codecs); } catch { /* not these: all of them */ }
  }

  /** Which of the connection's tracks this is. */
  role(slot: SlotLike | undefined): 'mic' | 'voice' | 'video' {
    const at = slot ? this.pc.getTransceivers().filter((other) => other.mid !== null).indexOf(slot) : 0;
    return at === 1 ? 'voice' : at === 2 ? 'video' : 'mic';
  }

  /** Puts `out` on the slots (null: that slot sends nothing); resolves once it is there. */
  send(out: Outgoing): Promise<void> {
    this.out = out;
    this.queue = this.queue.then(async () => {
      const voice = this.out.voice;
      const video = this.out.video?.track ?? null;
      if (this.sent.voice !== voice && this.voice) { await this.voice.sender.replaceTrack?.(voice); this.sent.voice = voice; }
      if (this.sent.video !== video && this.video) { await this.video.sender.replaceTrack?.(video); this.sent.video = video; }
      await this.cap();
    }).catch(() => undefined); // a connection closed meanwhile
    return this.queue;
  }

  /** The video's caps; again once the descriptions are set (a sender takes them only then). */
  tune(): Promise<void> {
    this.queue = this.queue.then(() => this.cap()).catch(() => undefined);
    return this.queue;
  }

  private async cap(): Promise<void> {
    const video = this.out.video;
    const sender = this.video?.sender;
    const parameters = video ? sender?.getParameters?.() : undefined;
    if (!video || !parameters?.encodings?.length || !sender?.setParameters) return;
    const cap = VIDEO_CAPS[video.kind];
    const scaleResolutionDownBy = scaleDown(video.kind, video.track.getSettings?.() ?? {});
    await sender.setParameters({
      ...parameters,
      degradationPreference: video.kind === 'screen' ? 'maintain-resolution' : 'balanced',
      encodings: parameters.encodings.map((encoding) => ({ ...encoding, maxBitrate: cap.bitrate, maxFramerate: cap.fps, scaleResolutionDownBy })),
    });
  }

  /** A slot's remote track, as a stream of its own. */
  got(role: 'voice' | 'video', stream: MediaStream): void { this.heard[role] = stream; }

  /** The far side says what it sends. */
  say(voice: boolean, video: CallShareKind | null): void { this.said = { voice, video }; }

  /** What the far side sends beside its microphone. */
  media(): PeerMedia {
    const { voice, video } = this.heard;
    const kind = this.said.video;
    return {
      ...(voice ? { voice } : {}),
      voiced: !!voice && this.said.voice,
      ...(video && kind ? { video: { kind, stream: video } } : {}),
    };
  }
}
