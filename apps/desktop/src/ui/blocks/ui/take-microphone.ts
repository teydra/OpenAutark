// Where the sound of an audio take comes from (pcm-recorder.ts): the recorder's open stream – or, for a take that starts in the
// Android app while a call's voice runs there, the app's own microphone, which dictation uses too (lib/phone-audio.ts, mic.start).
// 1.1.49, 23.12.2026: on a Samsung phone in a call, Record audio kept almost nothing but zeros while dictation through the
// app's microphone heard the call. The stream stays open beside it, and the take falls back to it where the app's microphone
// does not open. The live words (live-words.ts) hear the blocks the take gets, so they show what is really recorded.
// Owns: that choice, when it changes under an open preview, and who hears a take's blocks. Never: opens or stops the
// recorder's stream, keeps sound, or changes the source of a running take (one that began before the call stays on its stream).

import { openMicrophone, recordingPlain } from '../../lib/microphone.ts';
import type { Microphone, MicrophoneOptions, SampleListener } from '../../lib/microphone.ts';
import { nativeDictationMic, openPhoneMix } from '../../lib/phone-audio.ts';
import { callVoiceHere } from '../../lib/shell-state.ts';

/** Whether an audio take starting now records from the Android app's own microphone. */
export function appMicrophoneInCall(): boolean {
  return callVoiceHere.peek() && nativeDictationMic();
}

/**
 * How a take opens its stream (`plain`): with the processing, as ever, while no call's voice runs here; beside a call as
 * recordingPlain says. An audio take on the app's own microphone only shares the call's stream.
 */
export function takePlain(audio: boolean): MicrophoneOptions['plain'] {
  return callVoiceHere.peek() && !(audio && nativeDictationMic()) ? recordingPlain() : false;
}

/**
 * Runs `changed` when a call's voice begins or ends here: a preview still open then holds a microphone opened for the other
 * case, and the take recorded from it would lose the call's voice, or go without the processing after the call. Returns the end.
 */
export function onCallVoice(changed: () => void): () => void {
  let was = callVoiceHere.peek();
  return callVoiceHere.subscribe((now) => { if (now !== was) { was = now; changed(); } });
}

/** Who hears the blocks of a take on the app's microphone besides its recorder, by the take's stream. */
const beside = new WeakMap<MediaStream, Set<SampleListener>>();

/** Opens a take's sound; `lost` runs when the app's microphone went or a newer take took it: the take ends with what it has. */
export async function openTakeMicrophone(onSamples: SampleListener, options: { stream: MediaStream; sampleRate: number }, lost: () => void): Promise<Microphone> {
  if (!appMicrophoneInCall()) return openMicrophone(onSamples, options);
  const { stream } = options;
  const others = new Set<SampleListener>();
  const feed: SampleListener = (samples, rate) => {
    onSamples(samples, rate);
    for (const other of others) other(samples, rate);
  };
  const mic = await openPhoneMix(feed, undefined, undefined, undefined, lost).catch(() => openMicrophone(feed, options));
  beside.set(stream, others);
  return { stream, close: () => { if (beside.get(stream) === others) beside.delete(stream); mic.close(); } };
}

/** Listens to the take that runs on `stream` where it records from the app's microphone; null: the stream itself is its sound. */
export function hearTake(stream: MediaStream, onSamples: SampleListener): Microphone | null {
  const others = beside.get(stream);
  if (!others) return null;
  others.add(onSamples);
  return { stream, close: () => { others.delete(onSamples); } };
}
