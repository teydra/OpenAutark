// The connection a hung-up call leaves behind for a few seconds: the voice still writes down the last words, and may get a
// silent last turn (LAST_TURN; runtime/calls/voice/last-turn.ts) in which it can hand work over. For the person the call is over:
// the microphone is let go, so its sign and the phone's call mode go with it, and nothing of the voice plays. The model only
// goes on while sound reaches it, so a track of pure silence, made here, takes the microphone's place – and no microphone comes
// onto this line again: one that was picked just before the hang-up and opens after it is closed at once.
// Owns: that silent track, the swap, and how long the connection stays. Never: the connection itself, the microphone and the
// playback (media-leg.ts), or whether there is a last turn (the runtime says so).

import { LAST_TURN, LAST_WORDS_MS } from '../../../shared/model/call-voice-keys.ts';
import type { LegPeer } from './leg-peer.ts';

interface Sender { track: MediaStreamTrack | null; replaceTrack(track: MediaStreamTrack | null): Promise<void> }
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
  /** The silence is on the line: the microphone goes. */
  swapped(): void;
  /** Nobody needs the connection any more. */
  over(): void;
}

/** How a LAST_TURN event reads: its `ms`, or undefined when the event is another one. */
export function lastTurnMs(event: unknown): number | undefined {
  const one = event as { type?: unknown; ms?: unknown } | null;
  return one && typeof one === 'object' && one.type === LAST_TURN && typeof one.ms === 'number' ? Math.max(0, one.ms) : undefined;
}

/** Takes the microphone's place on the line for the silence alone: whoever else still puts a track there (media-leg.ts setInput, waiting for a microphone to open) has it closed. */
function sealed(peer: LegPeer | null): ((track: MediaStreamTrack) => Promise<void>) | null {
  const senders = (peer as unknown as { getSenders?(): Sender[] } | null)?.getSenders?.() ?? [];
  const sender = senders.find((one) => one.track?.kind === 'audio');
  if (!sender) return null;
  const put = sender.replaceTrack.bind(sender);
  sender.replaceTrack = async (late) => { late?.stop(); };
  return put;
}

/** Keeps a hung-up leg's connection for its last words, and for the last turn once the runtime says there may be one (`ms`: it said so already). */
export class QuietLine {
  private readonly deps: QuietLineDeps;
  private readonly hooks: Hooks;
  private readonly off: () => void;
  /** Puts a track on the line; null: this connection has no way to. */
  private readonly put: ((track: MediaStreamTrack) => Promise<void>) | null;
  private silence: SilentTrack | null = null;
  private kept = false;
  private words = true;
  private done = false;

  constructor(callId: string, deps: QuietLineDeps, hooks: Hooks, ms?: number) {
    this.deps = deps;
    this.hooks = hooks;
    this.put = sealed(hooks.peer());
    this.off = deps.on('calls.voiceControl', (data) => {
      const next = data.callId === callId ? lastTurnMs(data.event) : undefined;
      if (next !== undefined) void this.turn(next);
    });
    void deps.wait(LAST_WORDS_MS).catch(() => undefined).then(() => { this.words = false; if (!this.kept) this.over(); });
    if (ms) void this.turn(ms);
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

  private async turn(ms: number): Promise<void> {
    if (!ms) { this.over(); return; }
    if (this.kept || this.done) return;
    this.kept = true;
    void this.deps.wait(ms + LOST_MS).catch(() => undefined).then(() => this.over());
    if (await this.swap()) return;
    this.kept = false; // no silence to send: as long as the last words take, no longer
    if (!this.words) this.over();
  }

  /** The silence takes the microphone's place on the line. */
  private async swap(): Promise<boolean> {
    const silence = this.put ? this.deps.silent?.() ?? null : null;
    if (!this.put || !silence) return false;
    this.silence = silence;
    try { await this.put(silence.track); } catch { silence.stop(); this.silence = null; return false; }
    if (this.done) { silence.stop(); return true; }
    this.hooks.swapped();
    return true;
  }
}
