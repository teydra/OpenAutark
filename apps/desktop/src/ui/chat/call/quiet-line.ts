// The connection a hung-up call leaves behind for a few seconds: the voice still writes down the last words, and may get a
// silent last turn (LAST_TURN; runtime/calls/voice/last-turn.ts) in which it can hand work over. For the person the call is over:
// the microphone is let go, so its sign and the phone's call mode go with it, and nothing of the voice plays. The model only
// goes on while sound reaches it, so a track of pure silence, made here, takes the microphone's place at once. Until it has, the
// microphone stays open and sends zeros – a stopped one would send nothing at all –, but never longer than the last words take.
// Owns: that silent track, the swap, and how long the connection stays. Never: the connection itself, the microphone and the
// playback (media-leg.ts), or whether there is a last turn (the runtime says so).

import { LAST_TURN, LAST_WORDS_MS } from '../../../shared/model/call-voice-keys.ts';
import type { LegPeer } from './leg-peer.ts';
import { audioSender } from './mic-line.ts';

/** A track that carries silence, and its end. */
export interface SilentTrack { track: MediaStreamTrack; stop(): void }

/** The runtime ends the last turn in time; this much later its word was lost on the way and the connection closes here. */
const LOST_MS = 1_000;

/** Silence without a loudspeaker or a microphone behind it; null where the page cannot make it. */
export function silentTrack(): SilentTrack | null {
  try {
    const context = new AudioContext({ sinkId: { type: 'none' } } as AudioContextOptions); // no output is opened for it
    const zero = context.createConstantSource(); // a destination with nothing connected gives no sound at all, not silence
    const out = context.createMediaStreamDestination();
    zero.offset.value = 0;
    zero.connect(out);
    zero.start();
    void context.resume().catch(() => undefined);
    const [track] = out.stream.getAudioTracks();
    return { track, stop: () => { track.stop(); void context.close().catch(() => undefined); } };
  } catch { return null; }
}

export interface QuietLineDeps {
  /** The runtime's words to this device (calls.voiceControl). */
  on(event: 'calls.voiceControl', fn: (data: { callId: string; event: unknown }) => void): () => void;
  wait(ms: number): Promise<void>;
  silent?(): SilentTrack | null;
}

interface Hooks {
  peer(): LegPeer | null;
  /** The microphone goes: the silence is on the line, or did not come there in time. May come twice. */
  letGo(): void;
  /** Nobody needs the connection any more. */
  over(): void;
}

/** How a LAST_TURN event reads: its `ms`, or undefined when the event is another one. */
export function lastTurnMs(event: unknown): number | undefined {
  const one = event as { type?: unknown; ms?: unknown } | null;
  return one && typeof one === 'object' && one.type === LAST_TURN && typeof one.ms === 'number' ? Math.max(0, one.ms) : undefined;
}

/** Keeps a hung-up leg's connection for its last words, and for the last turn once the runtime says there may be one (`ms`: it said so already). */
export class QuietLine {
  private readonly deps: QuietLineDeps;
  private readonly hooks: Hooks;
  private readonly off: () => void;
  private silence: SilentTrack | null = null;
  /** No silence can be sent here: the connection stays as long as the last words take, no longer. */
  private none = false;
  private kept = false;
  private words = true;
  private done = false;

  constructor(callId: string, deps: QuietLineDeps, hooks: Hooks, ms?: number) {
    this.deps = deps;
    this.hooks = hooks;
    this.off = deps.on('calls.voiceControl', (data) => {
      const next = data.callId === callId ? lastTurnMs(data.event) : undefined;
      if (next !== undefined) this.turn(next);
    });
    void deps.wait(LAST_WORDS_MS).catch(() => undefined).then(() => {
      this.words = false;
      if (!this.kept || this.none) this.over();
      else if (!this.done) this.hooks.letGo(); // the swap may hang
    });
    void this.swap();
    if (ms) this.turn(ms);
  }

  /** The leg is gone: nothing is left here. */
  close(): void {
    this.done = true;
    this.off();
    this.silence?.stop();
    this.silence = null;
  }

  private over(): void {
    if (this.done) return;
    this.close();
    this.hooks.over();
  }

  private turn(ms: number): void {
    if (!ms) { this.over(); return; }
    if (this.kept || this.done) return;
    this.kept = true;
    void this.deps.wait(ms + LOST_MS).catch(() => undefined).then(() => this.over());
  }

  /** The silence takes the microphone's place on the line. */
  private async swap(): Promise<void> {
    const sender = audioSender(this.hooks.peer());
    try {
      this.silence = sender ? this.deps.silent?.() ?? null : null;
      if (!sender || !this.silence) { this.none = true; return; }
      await sender.replaceTrack(this.silence.track);
      if (!this.done) this.hooks.letGo();
    } catch {
      this.none = true;
      this.silence?.stop();
      if (!this.words) this.over();
    }
  }
}
