// C38: the sound of the people in this window's calls as it arrives, for the one that needs the streams themselves and not a
// loudspeaker (meeting/recorder.ts records the meeting). people-call.ts, where every stream comes in, reports each here.
// The microphone a call has open stands here too, for the same listener (meeting/own-microphone.ts), which takes a copy of it,
// and whether it stays silent although it was opened again (call-microphone.ts), for the word on the screens (call-phase.ts).
// Owns: these lists. Never: plays, sends or keeps sound. What this PC plays of its own agents is voice-out.ts.

import { computed, signal } from '@preact/signals';
import { callVolume } from './call-volume.ts';

/** One stream of a call: a person's microphone (`person`: as tileKey names them) or, without one, the agents' voice another PC sends. */
export interface CallSound { callId: string; person?: string; stream: MediaStream }

const arrived = signal<ReadonlyMap<string, CallSound>>(new Map());
/** The connections (`<callId> <peerId>`) whose sound comes through an outside meeting already (CallPeer.away): it arrives here too, for who speaks, and is neither played nor recorded. */
export const awaySounds = signal<ReadonlySet<string>>(new Set());

/** The peers of a call that are away now; none of them: an empty list. */
export function soundsAway(callId: string, peerIds: readonly string[]): void {
  const last = awaySounds.peek();
  const next = new Set([...[...last].filter((key) => !key.startsWith(`${callId} `)), ...peerIds.map((id) => `${callId} ${id}`)]);
  if (next.size !== last.size || [...next].some((key) => !last.has(key))) awaySounds.value = next;
}

/** By connection, without those that are away; a stream that is replaced keeps its key. */
export const callSounds = computed<ReadonlyMap<string, CallSound>>(() => {
  const away = awaySounds.value;
  return away.size ? new Map([...arrived.value].filter(([key]) => !away.has(key.replace(/ voice$/, '')))) : arrived.value;
});

/** A stream came, changed or (null) went. */
export function soundArrived(key: string, sound: CallSound | null): void {
  const all = arrived.peek();
  const last = all.get(key);
  if (last?.stream === sound?.stream && last?.person === sound?.person) return;
  const next = new Map(all);
  if (sound) next.set(key, sound); else next.delete(key);
  arrived.value = next;
}

// A tab can reach any microphone on this page via the speaker. Never label it as a person's or an agent's voice.
const tabs = new Set<object>();
const tabAttached = signal(false);
export const tabSoundPlaying = computed(() => tabAttached.value && callVolume.value > 0);
export function tabPlaying(stream: object, on: boolean): void {
  if (on) tabs.add(stream); else tabs.delete(stream);
  tabAttached.value = tabs.size > 0;
}

const microphones = new Set<MediaStream>();
/** The microphone this window's call has open (the last one opened), or null. */
export const callMicrophone = signal<MediaStream | null>(null);

/** A call opened this microphone (`open`) or lets it go. */
export function microphoneIn(stream: MediaStream | null | undefined, open: boolean): void {
  if (!stream) return;
  if (open) microphones.add(stream); else microphones.delete(stream);
  callMicrophone.value = [...microphones].at(-1) ?? null;
}

/** Counts up when another microphone takes the place of the one in use (before it is heard) or the one in use closes. */
export const microphoneChanges = signal(0);
export function microphoneChanged(): void { microphoneChanges.value = microphoneChanges.peek() + 1; }

const silent = new Set<object>();
/** A microphone of this window's call gives no sound, also after it was opened again (7.1.33). */
export const microphoneSilent = signal(false);

/** Whether `owner`'s microphone gives sound; each takes back only its own word, so a call that ends says nothing about the next. */
export function microphoneGives(owner: object, sound: boolean): void {
  if (sound) silent.delete(owner); else silent.add(owner);
  microphoneSilent.value = silent.size > 0;
}
