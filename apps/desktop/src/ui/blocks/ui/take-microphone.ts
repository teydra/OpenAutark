// Where the sound of an audio take comes from (pcm-recorder.ts): the recorder's open stream – or, for a take in the
// Android app while a call's voice runs there, the app's own microphone, which dictation uses too (lib/phone-audio.ts, mic.start).
// 1.1.49, 23.12.2026: on a Samsung phone in a call, Record audio kept almost nothing but zeros while dictation through the
// app's microphone heard the call. The stream stays open beside it, and the take falls back to it where the app's microphone
// does not open. The live words (live-words.ts) hear the blocks the take gets, so they show what is really recorded.
// Owns: the source of a preview and a running take, and who hears its blocks. Never: opens or stops the recorder's
// stream, keeps sound, or requests playback capture.

import { PCM_RATE, SincResampler } from '../../lib/pcm.ts';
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

/** The page can ignore the requested rate. Give both the take and live words one rate even across a source change. */
function pageSound(feed: SampleListener) {
  let filter: SincResampler | undefined;
  const deliver = (values: number[]) => { if (values.length) feed(Float32Array.from(values), PCM_RATE); };
  return {
    push(samples: Float32Array, rate: number) {
      if (rate === PCM_RATE) { feed(samples, rate); return; }
      filter ??= new SincResampler(rate / PCM_RATE);
      deliver(filter.push(samples));
    },
    finish() { if (filter) deliver(filter.flush()); filter = undefined; },
  };
}

/** Keep the page graph, if any, ready for hangup. Switch only on the first app block, never mix the feeds.
 * A failed start leaves the page in charge; losing an open mic to dictation ends the take with what it has. */
export async function openTakeMicrophone(onSamples: SampleListener, options: { stream: MediaStream; sampleRate: number }, lost: () => void, signal: AbortSignal): Promise<Microphone> {
  if (!nativeDictationMic()) return openMicrophone(onSamples, options);
  const { stream } = options;
  const others = new Set<SampleListener>();
  const feed: SampleListener = (samples, rate) => {
    onSamples(samples, rate);
    for (const other of others) other(samples, rate);
  };
  const page = pageSound(feed);
  return new Promise<Microphone>((resolve, reject) => {
    let closed = false;
    let graph: Promise<Microphone> | undefined;
    let app: AbortController | undefined;
    let hearingApp = false;
    const unwatch = onCallVoice(follow);
    function close() {
      if (closed) return;
      closed = true;
      unwatch();
      signal.removeEventListener('abort', cancel);
      if (beside.get(stream) === others) beside.delete(stream);
      app?.abort();
      page.finish();
      void graph?.then((mic) => mic.close(), () => {});
    }
    function cancel() { close(); reject(new Error('Recording cancelled.')); }
    function ready() {
      if (!closed) resolve({ stream, close });
    }
    function usePage() {
      if (closed || graph) return;
      graph = openMicrophone((block, rate) => {
        if (!closed && !hearingApp) page.push(block, rate);
      }, options);
      void graph.then(ready, (error) => {
        graph = undefined;
        if (closed || app) return;
        close();
        reject(error);
        lost();
      });
    }
    function follow() {
      if (!appMicrophoneInCall()) {
        app?.abort();
        app = undefined;
        hearingApp = false;
        usePage();
        return;
      }
      const attempt = app = new AbortController();
      void openPhoneMix((block, rate) => {
        if (!hearingApp) page.finish();
        hearingApp = true;
        feed(block, rate);
      }, undefined, undefined, attempt.signal, lost).then(ready, () => {
        if (attempt !== app || closed) return;
        app = undefined;
        usePage();
      });
    }
    beside.set(stream, others);
    signal.addEventListener('abort', cancel);
    follow();
  });
}

/** Listens to the take that runs on `stream` across microphone changes; null: the stream itself is its sound. */
export function hearTake(stream: MediaStream, onSamples: SampleListener): Microphone | null {
  const others = beside.get(stream);
  if (!others) return null;
  others.add(onSamples);
  return { stream, close: () => { others.delete(onSamples); } };
}
