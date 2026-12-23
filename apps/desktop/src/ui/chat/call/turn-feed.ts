// What this call's microphone hears, turn by turn, for the PC: GPT-Live cannot say which of several people at one microphone
// spoke, so the PC asks a hearing model (runtime/calls/live/turn-speakers.ts). A copy of the call's own microphone is cut
// into turns here; each goes to the PC once it is over, a long one only with its first and last seconds: beside a call on
// mobile data the call's sound comes first. The PC says when it needs no more (then the copy closes) or not for a while
// (one voice alone: only the newest turns wait here). A muted microphone gives nothing.
// Owns: that copy, the turns not yet sent. Never: the call's own track or a second microphone, whose turn it is, a file.

import { effect } from '@preact/signals';
import { TurnCutter, type TurnPart } from '../../../shared/voice/turns.ts';
import { toBase64 } from '../../lib/files.ts';
import { openMicrophone, type SampleListener } from '../../lib/microphone.ts';
import { Pcm16Encoder, PCM_RATE } from '../../lib/pcm.ts';
import type { rpc } from '../../lib/rpc.ts';
import { callMicrophone } from './call-sound.ts';
import { callMuted } from './mute.ts';

const BYTES_PER_MS = (PCM_RATE * 2) / 1_000;
/** A longer turn goes as its first and its last seconds: when both are one voice, all of it is (voices.ts says so to the model). */
const FIRST_MS = 3_000;
const LAST_MS = 2_000;
const BETWEEN_MS = 200;
/** Turns waiting to be sent; the oldest goes first when there are more. */
const WAITING = 4;
/** So many sends in a row that failed: an older PC, or none. */
const FAILURES = 3;
const BLOCK_MS = 100;

export interface TurnFeedDeps {
  call: typeof rpc.call;
  /** Reads an open stream's samples. */
  listen(stream: MediaStream, onSamples: SampleListener): Promise<{ close(): void }>;
  now(): number;
  /** Runs `fn` once after `ms`; returns the off switch. */
  later(ms: number, fn: () => void): () => void;
}

export const browserTurnFeed = (call: typeof rpc.call): TurnFeedDeps => ({
  call,
  listen: (stream, onSamples) => openMicrophone(onSamples, { stream, sampleRate: PCM_RATE, blockMs: BLOCK_MS, sinkless: true }),
  now: () => performance.now(),
  later: (ms, fn) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
});

function joined(blocks: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(blocks.reduce((sum, block) => sum + block.byteLength, 0));
  let at = 0;
  for (const block of blocks) { out.set(block, at); at += block.byteLength; }
  return out;
}

interface Turn { at: number; end: number; pcm: Uint8Array; whole: boolean }

/** The turn as it is sent: all of a short one, a long one's first and last seconds. */
export function shortTurn(pcm: Uint8Array): { pcm: Uint8Array; whole: boolean } {
  if (pcm.byteLength <= (FIRST_MS + LAST_MS) * BYTES_PER_MS) return { pcm, whole: true };
  return { pcm: joined([pcm.subarray(0, FIRST_MS * BYTES_PER_MS), new Uint8Array(BETWEEN_MS * BYTES_PER_MS), pcm.subarray(pcm.byteLength - LAST_MS * BYTES_PER_MS)]), whole: false };
}

/** Sends the turns of this call's microphone to the PC until it wants no more. Returns its end. */
export function feedTurns(callId: string, deps: TurnFeedDeps): () => void {
  let cutter = new TurnCutter(() => 1);
  let open: { at: number; pcm: Uint8Array[] } | undefined;
  let waiting: Turn[] = [];
  let sending = false;
  let holding: (() => void) | undefined;
  let failures = 0;
  let closed = false;

  const send = async (): Promise<void> => {
    if (sending || holding) return;
    sending = true;
    for (let turn = waiting.shift(); turn; turn = holding ? undefined : waiting.shift()) {
      const now = deps.now();
      try {
        const { more, holdMs } = await deps.call('calls.micTurn', { callId, beganMs: Math.round(now - turn.at), endedMs: Math.max(0, Math.round(now - turn.end)), whole: turn.whole, dataBase64: toBase64(turn.pcm) });
        failures = 0;
        if (!more) { waiting = []; close(); }
        else if (holdMs && !closed) holding = deps.later(holdMs, () => { holding = undefined; void send(); });
      } catch { if (++failures >= FAILURES) { waiting = []; close(); } }
    }
    sending = false;
  };

  const part = (next: TurnPart | null): void => {
    if (!next) return;
    open ??= { at: next.at, pcm: [] };
    open.pcm.push(...next.pcm);
    if (!next.done) return;
    const pcm = joined(open.pcm);
    waiting = [...waiting, { at: open.at, end: open.at + pcm.byteLength / BYTES_PER_MS, ...shortTurn(pcm) }].slice(-WAITING);
    open = undefined;
    void send();
  };
  /** The microphone pauses, changes or goes: what was said until now is a turn. */
  const cut = (): void => { part(cutter.flush()); cutter = new TurnCutter(() => 1); };

  let mic: { from: MediaStream; close(): void } | undefined;
  let round = 0;
  /** The block that comes first after mute was partly heard while it was still on. */
  let stale = callMuted.peek();
  const take = async (from: MediaStream): Promise<void> => {
    const mine = ++round;
    const copies = from.getAudioTracks().map((track) => track.clone());
    for (const copy of copies) copy.enabled = true; // the copy may come from a muted call; mute is looked at below
    const letGo = () => { for (const copy of copies) copy.stop(); };
    let encoder: Pcm16Encoder | undefined;
    try {
      const listening = await deps.listen(new MediaStream(copies), (samples, rate) => {
        if (callMuted.peek()) { stale = true; return; }
        if (mic?.from !== from) return;
        if (stale) { stale = false; return; }
        encoder ??= new Pcm16Encoder(rate, PCM_RATE, { lowPass: true });
        const pcm = encoder.push(samples);
        part(cutter.push(pcm, deps.now() - pcm.byteLength / BYTES_PER_MS, true)); // at one microphone anybody may be next: cut at the short gap
      });
      if (closed || mine !== round) { listening.close(); letGo(); return; }
      mic?.close();
      cut();
      mic = { from, close: () => { listening.close(); letGo(); } };
    } catch { // the call goes on without it, and the microphone it left is let go too
      letGo();
      if (closed || mine !== round) return;
      mic?.close();
      mic = undefined;
      cut();
    }
  };

  const offs = [
    effect(() => { if (callMuted.value) { stale = true; cut(); } }),
    effect(() => {
      const from = callMicrophone.value;
      if (from && from === mic?.from) round += 1; // back to the one that runs: another still opening is dropped
      else if (from) void take(from);
    }),
  ];
  function close(): void {
    if (closed) return;
    closed = true;
    for (const off of offs) off();
    mic?.close();
    mic = undefined;
    holding?.();
    holding = undefined;
  }
  return () => { if (closed) return; cut(); close(); void send(); };
}
