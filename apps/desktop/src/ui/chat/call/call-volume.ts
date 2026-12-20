// 8-1.18 (batch 8 #41–#46, "bisschen leiser"): how loud a call sounds on this device – the agents' voice (realtime buffers,
// media and mouth legs) and the people heard in it. One level 0…1, kept on this device (localStorage), set by the in-call
// slider (InCall.tsx CallVolume) or by the person's own call line that says only "leiser" / "lauter" (volumeWord).
// Owns: the level and where it applies. Never: the ring's volume (ring-tone.ts, settings) or the microphone.

import { effect, signal } from '@preact/signals';

const KEY = 'autark.callVolume';
/** One "leiser" / "lauter" moves the level by this. */
export const VOLUME_STEP = 0.2;
/** "leiser" never makes the call silent: the lowest a word sets. */
const WORD_FLOOR = 0.1;

const clamp = (value: number) => (Number.isFinite(value) ? Math.min(1, Math.max(0, Math.round(value * 100) / 100)) : 1);

function stored(): number {
  try { const raw = globalThis.localStorage?.getItem(KEY); return raw === null || raw === undefined ? 1 : clamp(Number(raw)); } catch { return 1; }
}

/** The call's output level on this device. */
export const callVolume = signal(stored());

export function setCallVolume(value: number): void {
  const next = clamp(value);
  callVolume.value = next;
  try { globalThis.localStorage?.setItem(KEY, String(next)); } catch { /* the level holds for this session */ }
}

// "(bitte) (etwas|ein bisschen|noch) leiser (bitte)", "lauter", "quieter", "louder", "turn it down/up" – the whole line, nothing else.
const FILL = String.raw`(?:bitte|mal|etwas|ein\s+bisschen|bisschen|ein\s+wenig|noch|viel|mach(?:\s+es)?|sprich|rede|please|a\s+bit|a\s+little|bit|much|be|speak|talk|it|du|kannst\s+du|could\s+you|can\s+you)`;
const WORD = new RegExp(String.raw`^(?:${FILL}\s+)*(leiser|lauter|quieter|louder|softer|turn\s+(?:it\s+)?down|turn\s+(?:it\s+)?up)(?:\s+${FILL})*(?:\s+(?:sein|sprechen|reden|machen|stellen))?(?:\s+bitte|\s+please)?[\s.!?,]*$`, 'i');

/** A call line that only asks for the sound: -1 quieter, +1 louder; anything else 0. */
export function volumeWord(line: string): -1 | 0 | 1 {
  const match = WORD.exec(line.trim().replace(/\s+/g, ' '));
  if (!match) return 0;
  return /^(leiser|quieter|softer|turn\s+(it\s+)?down)$/i.test(match[1]!) ? -1 : 1;
}

/** Moves the level by one word's step; "leiser" stops at WORD_FLOOR. */
export function stepCallVolume(direction: -1 | 1): number {
  const now = callVolume.peek();
  setCallVolume(direction < 0 ? Math.max(WORD_FLOOR, now - VOLUME_STEP) : now + VOLUME_STEP);
  return callVolume.peek();
}

/** A line that came: once per message and words (a line that grows in place comes again with new words). */
const heard = new Map<string, string>();
interface CallLine { id: string; body: string; authorKind: string; meta?: { call?: unknown } | undefined }
export function hearVolumeWord(message: CallLine): boolean {
  if (message.authorKind !== 'human' || !message.meta?.call || heard.get(message.id) === message.body) return false;
  heard.set(message.id, message.body);
  if (heard.size > 50) heard.delete(heard.keys().next().value!);
  const direction = volumeWord(message.body);
  if (direction) stepCallVolume(direction);
  return direction !== 0;
}

/** Players of a call's sound (audio elements): each follows the level while it lives. */
const players = new Set<WeakRef<{ volume: number }>>();
let following = false;
export function followCallVolume(element: object): void {
  const player = element as { volume: number }; // an HTMLAudioElement (LegAudio names only what the legs use)
  try { player.volume = callVolume.peek(); } catch { return; } // a fake or a closed element
  if (typeof WeakRef === 'undefined') return;
  players.add(new WeakRef(player));
  if (following) return;
  following = true;
  effect(() => {
    const level = callVolume.value;
    for (const ref of players) { const live = ref.deref(); if (!live) players.delete(ref); else try { live.volume = level; } catch { players.delete(ref); } }
  });
}

/** The node a context's call sound goes into: a gain at the level, on to the speakers (the context itself if it has no gain). */
const gains = new WeakMap<BaseAudioContext, GainNode>();
export function callOutput(context: BaseAudioContext): AudioNode {
  const had = gains.get(context);
  if (had) return had;
  if (typeof context.createGain !== 'function') return context.destination;
  const gain = context.createGain();
  gain.gain.value = callVolume.peek();
  gain.connect(context.destination);
  gains.set(context, gain);
  const off = effect(() => { gain.gain.value = callVolume.value; });
  const closed = () => { if (context.state === 'closed') { off(); context.removeEventListener?.('statechange', closed); } };
  context.addEventListener?.('statechange', closed);
  return gain;
}
