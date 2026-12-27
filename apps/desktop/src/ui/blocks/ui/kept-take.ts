// A take from the running recorder to its stored copy (pwa/takes.ts), without the widget: which takes record now, the chunks
// that become one Blob, the save that outlives a widget that left, and the look for an unsent take. Split from recorder.ts
// (the hook) on 24.12.2026.
// Owns: `recordingLive`, stopRecordings, recordTake, leftMidTake, unsentTake, endUnsaved.
// Never: opens a microphone or camera, or discards a stored take on its own.

import { signal } from '@preact/signals';
import { pushToast } from '../../lib/toasts.ts';
import { loadTake, newTake, saveTake } from '../../pwa/takes.ts';
import type { StoredTake, TakeRef } from '../../pwa/takes.ts';

/** Owner 19.11.2026: the takes recording now – part of the page's "voice live" (boot/voice-live.ts), so a recording goes
 *  on while the app is in the background; the Android app's End (voice.stop) stops them like Stop (the take is kept). */
const takes = new Set<RecorderLike>();
export const recordingLive = signal(false);
function recording(recorder: RecorderLike, on: boolean): void {
  if (on) takes.add(recorder); else takes.delete(recorder);
  recordingLive.value = takes.size > 0;
}

/** Stops every take recording now, as its Stop does: each is kept (its onEnd runs). */
export function stopRecordings(): void {
  for (const recorder of [...takes]) if (recorder.state !== 'inactive') recorder.stop(); else recording(recorder, false);
}

/** The part of MediaRecorder a take uses (a fake in tests). */
export interface RecorderLike {
  readonly state: string;
  readonly mimeType: string;
  ondataavailable: ((event: BlobEvent) => void) | null;
  onstop: ((event: Event) => void) | null;
  onstart?: ((event: Event) => void) | null;
  stop(): void;
}

/**
 * One take on a started recorder: its chunks become a Blob on stop, stored under `key` before
 * `onEnd` runs – also when the widget already left (unmount stops the recorder), so the next
 * mount offers "Resume unsent recording". An empty take is not stored. The promise settles once
 * the take is stored or there was nothing to store (null), or could not be (why, in words). `onStart` runs once, when the recorder
 * really records (its 'start' event, or its first data where a browser fires none); the take's
 * seconds count from that 'start' event. Storage and playback get the very same take.
 */
export function recordTake(recorder: RecorderLike, options: {
  key?: string; replaces?: TakeRef; type: string; now?: () => number; onStart?(): void; onEnd(take: StoredTake): void;
}): Promise<string | null> {
  recording(recorder, true);
  const now = options.now ?? Date.now;
  let startedAt = now();
  let started = false;
  const begin = (at: number) => { if (started) return; started = true; startedAt = at; options.onStart?.(); };
  const chunks: Blob[] = [];
  recorder.onstart = () => begin(now());
  recorder.ondataavailable = (event) => { if (!event.data.size) return; chunks.push(event.data); begin(startedAt); };
  return new Promise<string | null>((stored) => {
    recorder.onstop = () => {
      recording(recorder, false);
      const mime = recorder.mimeType || options.type;
      const blob = new Blob(chunks, { type: mime });
      const at = now();
      const seconds = Math.max(0, (at - startedAt) / 1000);
      const take = newTake(blob, mime, seconds, at);
      void (blob.size && options.key ? saveTake(options.key, take, options.replaces) : Promise.resolve(null)).then(stored);
      options.onEnd(take);
    };
  });
}

/** Takes still being stored after their widget left mid-recording (by draft key); see unsentTake. */
const finishing = new Map<string, Promise<string | null>>();

/** A widget left while recording: `stored` (recordTake's promise) settles once the take is kept – or could not be: a toast says so. */
export function leftMidTake(key: string, stored: Promise<string | null>): void {
  finishing.set(key, stored);
  void stored.then((why) => {
    if (finishing.get(key) === stored) finishing.delete(key);
    if (why) pushToast({ title: 'Recording not saved', body: why, tone: 'error' }, 0);
  });
}

/** The unsent take for "Resume unsent recording"; a mount right after leaving mid-take waits (up to 10 s) for it to be stored. */
export async function unsentTake(key: string): Promise<StoredTake | undefined> {
  const pending = finishing.get(key);
  if (pending) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([pending, new Promise<void>((resolve) => { timer = setTimeout(resolve, 10_000); })]);
    clearTimeout(timer);
  }
  return loadTake(key);
}

/** "Discard recording?" mid-take: the recorder stops and nothing of it is kept or stored. */
export function endUnsaved(recorder: RecorderLike): void {
  recording(recorder, false);
  recorder.ondataavailable = null;
  recorder.onstop = null;
  recorder.onstart = null;
  if (recorder.state !== 'inactive') recorder.stop();
}
