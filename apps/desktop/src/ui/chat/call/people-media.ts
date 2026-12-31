// Four fixed transceivers: microphone, agent voice (or a guest’s tab), camera and screen.
// Owns: the four send/receive slots of a peer connection and their track swaps. Never: negotiates (people-audio.ts) or decides what goes on a slot (people-call.ts).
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

/** What this window sends beside its microphone, on one connection. */
export interface Outgoing {
  voice: MediaStreamTrack | null;
  /** A guest has no agent voice. Only toward an opted-in receiver, this slot can accompany its screen instead. */
  tabSound?: boolean;
  /** `size`, `cap`: of a track that does not know its size, or that needs other caps than its kind's (an agent's picture). */
  video: { kind: CallShareKind; track: MediaStreamTrack; size?: { width: number; height: number }; cap?: VideoCap } | null;
  /** Only alongside a screen, on links that support both pictures. */
  extraCamera?: Outgoing['video'];
}

/** What one peer sends beside its microphone. `voiced`: it carries the agents' live voice now. */
export interface PeerMedia {
  voice?: MediaStream;
  tabSound?: MediaStream;
  voiced: boolean;
  video?: { kind: CallShareKind; stream: MediaStream };
  extraCamera?: PeerMedia['video'];
  /** Their microphone is muted (an older app does not say). */
  muted?: true;
  /** The agents that see this window's video on their side, by name. */
  seenBy?: string[];
}

/** The most each person is sent: the picture's size (it is scaled down to fit), its rate and bits per second. */
export interface VideoCap { width: number; height: number; fps: number; bitrate: number }
export const VIDEO_CAPS: Record<CallShareKind, VideoCap> = {
  camera: { width: 640, height: 360, fps: 15, bitrate: 600_000 },
  screen: { width: 1280, height: Infinity, fps: 8, bitrate: 1_500_000 },
};
/** A camera's caps while it goes to one other person alone, whose window takes it (people-audio.ts LARGE). */
export const CAMERA_LARGE: VideoCap = { width: 1280, height: 720, fps: 30, bitrate: 1_700_000 };

/** Keep the screen readable; the camera alongside it is a thumbnail. */
const COMPANION: VideoCap = { width: 320, height: 180, fps: 10, bitrate: 250_000 };

/** A phone or tablet, in the app or a browser: it neither sends nor takes the large picture, what that costs it is not measured. */
export function handheld(userAgent = globalThis.navigator?.userAgent ?? '', touch = globalThis.matchMedia?.('(pointer: coarse)').matches === true): boolean {
  return touch || /Android|iPhone|iPad|iPod/i.test(userAgent);
}

/** VP8 alone (with its retransmission): the SDP stays small enough for a signal. */
export const vp8Codecs = (): unknown[] => RTCRtpReceiver.getCapabilities?.('video')?.codecs.filter((codec) => /\/(vp8|rtx)$/i.test(codec.mimeType)) ?? [];

/** How far a `kind` picture of this size is scaled down before it is sent (1: as it is). A phone's upright camera gets the same cap, turned. */
export function scaleDown(kind: CallShareKind, size: { width?: number; height?: number }, cap = VIDEO_CAPS[kind]): number {
  const { width = 0, height = 0 } = size;
  const upright = kind === 'camera' && height > width;
  return Math.max(1, (upright ? height : width) / cap.width, (upright ? width : height) / cap.height);
}

/** Ask for the preceding Opus packet too, on the microphone alone. Leave every fallback
 *  available to peers without RED. The browser owns payload numbers and their association. */
function preferRed(mic: SlotLike | undefined): void {
  if (!mic?.setCodecPreferences) return;
  try {
    const codecs = globalThis.RTCRtpReceiver?.getCapabilities?.('audio')?.codecs ?? [];
    const red = codecs.find((codec) => codec.mimeType.toLowerCase() === 'audio/red');
    if (red && codecs.some((codec) => codec.mimeType.toLowerCase() === 'audio/opus')) {
      mic.setCodecPreferences([red, ...codecs.filter((codec) => codec !== red)]);
    }
  } catch { /* browser defaults */ }
}

export class PeerSlots {
  private readonly pc: SlotPeer;
  private readonly codecs: () => unknown[];
  private readonly sendOnly: boolean;
  private voice?: SlotLike;
  private camera?: SlotLike;
  private screen?: SlotLike;
  private sent: { voice: MediaStreamTrack | null; camera: MediaStreamTrack | null; screen: MediaStreamTrack | null } = { voice: null, camera: null, screen: null };
  private out: Outgoing = { voice: null, video: null };
  private queue: Promise<void> = Promise.resolve();
  private voiceOn = false;
  private tabOn = false;
  private large = false;
  private cameraCap: VideoCap | undefined; // undefined: this track has not taken its size yet
  private closed = false;
  private retry?: ReturnType<typeof setTimeout>;
  private selected: 'camera' | 'screen' | 'both' | 'off' = 'off';
  private heard: { voice?: MediaStream; camera?: MediaStream; screen?: MediaStream } = {};

  constructor(pc: SlotPeer, codecs: () => unknown[] = () => [], sendOnly = false) {
    this.pc = pc;
    this.codecs = codecs;
    this.sendOnly = sendOnly;
  }

  /** The offerer's side: makes the three slots, after the microphone's, before the offer. */
  make(): void {
    this.pc.addTransceiver('audio', { direction: 'sendrecv' });
    this.pc.addTransceiver('video', { direction: 'sendrecv' });
    this.pc.addTransceiver('video', { direction: 'sendrecv' });
    this.take();
  }

  /** Finds the three slots (the answerer: once the offer is set) and says they send too; an older app's offer has none. */
  take(): void {
    const all = this.pc.getTransceivers();
    // before the first description the offerer's slots have no mid yet: they are the last three made
    const negotiated = all.filter((slot) => slot.mid !== null);
    [this.voice, this.camera, this.screen] = negotiated.length ? [negotiated[1], negotiated[2], negotiated[3]] : [all.at(-3), all.at(-2), all.at(-1)];
    if (this.sendOnly) for (const slot of all) slot.direction = 'sendonly'; // the microphone's too
    else for (const slot of [this.voice, this.camera, this.screen]) if (slot) slot.direction = 'sendrecv';
    preferRed(negotiated.length ? negotiated[0] : all.at(-4));
    const codecs = this.codecs();
    if (codecs.length) for (const slot of [this.camera, this.screen]) try { slot?.setCodecPreferences?.(codecs); } catch { /* use browser defaults */ }
  }

  /** Which of the connection's tracks this is (a `kind` track of that slot); null: a fifth m-line or a kind that does not fit the slot. */
  role(slot: SlotLike | undefined, kind: string | undefined): 'mic' | 'voice' | 'camera' | 'screen' | null {
    if (!slot) return 'mic';
    const at = this.pc.getTransceivers().filter((other) => other.mid !== null).indexOf(slot);
    if (at === 0) return 'mic';
    const role = at === 1 ? 'voice' : at === 2 ? 'camera' : at === 3 ? 'screen' : null;
    return role && (kind === 'audio') === (role === 'voice') && (kind === 'audio' || kind === 'video') ? role : null;
  }

  private get outgoingCamera(): Outgoing['video'] {
    const { video, extraCamera } = this.out;
    if (video?.kind === 'camera') return video;
    return video?.kind === 'screen' && extraCamera?.kind === 'camera' ? extraCamera : null;
  }

  /** Advertise only tracks actually installed. A live, unwanted track means this link must be closed. */
  get installed() {
    const { voice, video } = this.out;
    const screen = video?.kind === 'screen' ? video.track : null;
    const camera = this.outgoingCamera?.track ?? null;
    const unwanted = (track: MediaStreamTrack | null, wanted: MediaStreamTrack | null) =>
      !!track && track !== wanted && track.readyState !== 'ended';
    return {
      voice: !this.out.tabSound && !!voice && voice === this.sent.voice,
      tabSound: !!this.out.tabSound && !!voice && voice === this.sent.voice && !!screen && screen === this.sent.screen,
      screen: !!screen && screen === this.sent.screen,
      camera: !!camera && camera === this.sent.camera,
      unwanted: unwanted(this.sent.camera, camera) || unwanted(this.sent.screen, screen) || unwanted(this.sent.voice, voice),
    };
  }

  /** Puts `out` on the slots (null: that slot sends nothing); a refused change stays pending for the next send. */
  send(out: Outgoing): Promise<void> {
    this.out = out;
    this.queue = this.queue.then(async () => {
      const { voice, video } = this.out;
      const tracks = { voice, camera: this.outgoingCamera?.track ?? null, screen: video?.kind === 'screen' ? video.track : null };
      // Only attach a tab's sound after its screen is on this very link.
      const tab = this.out.tabSound;
      for (const kind of (tab ? ['screen', 'voice', 'camera'] as const : ['voice', 'camera', 'screen'] as const)) {
        const track = tab && kind === 'voice' && (!tracks.screen || this.sent.screen !== tracks.screen || this.out.voice !== voice) ? null : tracks[kind];
        const slot = this[kind];
        if (this.sent[kind] === track || !slot?.sender.replaceTrack) continue;
        // A refused swap must not skip a stop on another slot.
        try { await slot.sender.replaceTrack(track); }
        catch {
          // A still picture, or a stop on a legacy link while the same camera stays live elsewhere,
          // may be the last change we get. Retry once, only while this peer should send that track.
          const wanted = kind === 'voice' ? this.out.voice : kind === 'camera' ? this.outgoingCamera?.track ?? null
            : this.out.video?.kind === 'screen' ? this.out.video.track : null;
          if (this.closed || wanted !== track || track?.readyState === 'ended') continue;
          try { await slot.sender.replaceTrack(track); } catch { continue; }
        }
        this.sent[kind] = track;
        if (kind === 'camera') this.cameraCap = undefined; // even the same cap may need a different scale
      }
      await this.cap();
    }).catch(() => undefined); // a connection closed meanwhile
    return this.queue;
  }

  /** The video's caps; again once the descriptions are set (a sender takes them only then). */
  tune(): Promise<void> {
    this.queue = this.queue.then(() => this.cap()).catch(() => undefined);
    return this.queue;
  }

  /** Whether a solo camera goes out in CAMERA_LARGE from now on. */
  enlarge(on: boolean): void {
    if (this.large === on) return;
    this.large = on;
    void this.tune();
  }

  /** No outstanding size change belongs to the next peer. */
  close(): void {
    this.closed = true;
    clearTimeout(this.retry);
  }

  private async cap(): Promise<void> {
    clearTimeout(this.retry);
    if (this.closed) return;
    const { video } = this.out;
    if (video?.kind === 'screen' && this.sent.screen === video.track) {
      await this.applyCap(video, video.cap ?? VIDEO_CAPS.screen).catch(() => undefined); // the camera still needs its own cap
    }
    const camera = this.outgoingCamera;
    if (!camera || this.sent.camera !== camera.track) return;
    const cap = this.out.video?.kind === 'screen' ? COMPANION : camera.cap ?? (this.large ? CAMERA_LARGE : VIDEO_CAPS.camera);
    try {
      await this.applyCap(camera, cap);
    } finally {
      // If the sender refused the new size, no later look or track change need come: a third device stops
      // the line watcher, and one that says large says so once. Try again on the same queue, with fresh parameters.
      if (!this.closed && !camera.cap && this.cameraCap !== cap) {
        this.retry = setTimeout(() => { void this.tune(); }, 1_000);
      }
    }
  }

  private async applyCap(video: NonNullable<Outgoing['video']>, cap: VideoCap): Promise<void> {
    const sender = this[video.kind]?.sender;
    const parameters = sender?.getParameters?.();
    if (!parameters?.encodings?.length || !sender?.setParameters) return;
    // What the browser cut from a picture that was too much for the line (down to 320x180, 10 a second) it keeps through a new
    // size, and drops when the preference changes into or out of balanced mode: so a large camera that has to go back starts afresh.
    const degradationPreference = video.kind === 'screen' && !video.cap ? 'maintain-resolution' : cap === CAMERA_LARGE ? 'maintain-framerate' : 'balanced';
    const scaleResolutionDownBy = scaleDown(video.kind, video.size ?? video.track.getSettings?.() ?? {}, cap);
    await sender.setParameters({
      ...parameters,
      degradationPreference,
      encodings: parameters.encodings.map((encoding) => ({ ...encoding, maxBitrate: cap.bitrate, maxFramerate: cap.fps, scaleResolutionDownBy })),
    });
    if (video.kind === 'camera') this.cameraCap = cap;
  }

  /** The stream of a remote slot; what shows is what the peer's media-state message says (select), nothing else. */
  got(role: 'voice' | 'camera' | 'screen', stream: MediaStream): void { this.heard[role] = stream; }

  select(value: 'camera' | 'screen' | 'both' | 'off', voiceOn: boolean, tabOn = false): void {
    this.tabOn = tabOn;
    this.selected = value;
    this.voiceOn = voiceOn;
  }

  media(): PeerMedia {
    const { camera, screen } = this.heard;
    const voice = this.voiceOn ? this.heard.voice : undefined;
    const kind = this.selected === 'both' ? 'screen' : this.selected === 'off' ? null : this.selected;
    const video = kind === 'screen' ? screen : camera;
    return {
      ...(voice ? { voice } : {}),
      voiced: !!voice,
      ...(this.tabOn && kind === 'screen' && this.heard.screen && this.heard.voice ? { tabSound: this.heard.voice } : {}),
      ...(video && kind ? { video: { kind, stream: video } } : {}),
      ...(this.selected === 'both' && camera ? { extraCamera: { kind: 'camera' as const, stream: camera } } : {}),
    };
  }
}
