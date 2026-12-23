// The call's microphone and speaker on this device, remembered here
// (localStorage 'autark.callAudio' = {input, output} device ids; absent: the system default). The media leg
// (media-leg.ts) opens its microphone with the remembered input (getUserMedia deviceId) and plays the voice on the
// remembered output (HTMLMediaElement.setSinkId); the call's audio picker (ui/calls/AudioPicker.tsx) reads and
// writes the same key. Picking "CABLE Input" as the speaker and "CABLE Output" as another app's microphone connects the
// call to that app with no code (docs/CALL_AUDIO.md). Phones cannot pick a speaker in a web view – the Android app routes
// its sound itself (call.audioRoute).
// Decision: one key, one shape. The agents' leg reads it as it starts and changes through media-leg.ts setInput / setOutput;
// what runs for the people of a call follows `chosenAudio` (players.ts, chosen-microphone.ts), so one pick holds for both.
// Owns: the remembered choice, the device list and the constraints a choice means. Never: opens audio or a connection.

import { batch, signal } from '@preact/signals';

export const AUDIO_KEY = 'autark.callAudio';

export interface AudioChoice { input?: string; output?: string }

/** The part of localStorage this file uses (tests: a map). */
export interface ChoiceStore { getItem(key: string): string | null; setItem(key: string, value: string): void }

/** This device's localStorage; undefined where there is none or it is blocked (the reading voice's too: composer/device-speech.ts). */
export const deviceStore = (): ChoiceStore | undefined => { try { return typeof localStorage === 'undefined' ? undefined : localStorage; } catch { return undefined; } };

/** The remembered choice (empty: the defaults). */
export function audioChoice(store: ChoiceStore | undefined = deviceStore()): AudioChoice {
  try {
    const value = JSON.parse(store?.getItem(AUDIO_KEY) ?? '{}') as unknown;
    if (!value || typeof value !== 'object') return {};
    const { input, output } = value as Record<string, unknown>;
    return { ...(typeof input === 'string' && input ? { input } : {}), ...(typeof output === 'string' && output ? { output } : {}) };
  } catch { return {}; }
}

/** This device's choice as it stands now, for what follows it while a call runs. */
export const chosenAudio = signal<AudioChoice>(audioChoice());
/** Counts every pick of a microphone, also of the same one again: after a refusal that asks for another try. */
export const microphonePicks = signal(0);

/** Remembers a change (undefined or '' in the patch: back to the default). */
export function rememberAudio(patch: AudioChoice, store: ChoiceStore | undefined = deviceStore()): AudioChoice {
  const next: AudioChoice = { ...audioChoice(store) };
  for (const key of ['input', 'output'] as const) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (value) next[key] = value; else delete next[key];
  }
  try { store?.setItem(AUDIO_KEY, JSON.stringify(next)); } catch { /* not remembered */ }
  if (store !== deviceStore()) return next;
  const now = chosenAudio.peek();
  batch(() => { // together: one pick is one try
    if (now.input !== next.input || now.output !== next.output) chosenAudio.value = next;
    if ('input' in patch) microphonePicks.value = microphonePicks.peek() + 1;
  });
  return next;
}

type Named = readonly Pick<MediaDeviceInfo, 'deviceId'>[];
/** The part of a choice that is no longer among the devices. An empty list says nothing: a page that may not name them gets none. */
export function goneFrom(list: { inputs: Named; outputs: Named }, choice: AudioChoice): AudioChoice {
  const gone = (named: Named, id: string | undefined) => !!id && named.length > 0 && !named.some((device) => device.deviceId === id);
  return { ...(gone(list.inputs, choice.input) ? { input: choice.input } : {}), ...(gone(list.outputs, choice.output) ? { output: choice.output } : {}) };
}

/** This page can send audio to a chosen speaker (desktop browsers; not phones' web views). */
export function canPickOutput(): boolean {
  return typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
}

/** The microphones and speakers this page may name (labels only after a microphone was allowed once). */
export async function devices(): Promise<{ inputs: MediaDeviceInfo[]; outputs: MediaDeviceInfo[] }> {
  let list: MediaDeviceInfo[] = [];
  try { list = typeof navigator === 'undefined' || !navigator.mediaDevices ? [] : await navigator.mediaDevices.enumerateDevices(); } catch { list = []; }
  const named = (kind: MediaDeviceKind) => list.filter((device) => device.kind === kind && device.deviceId && device.deviceId !== 'default');
  return { inputs: named('audioinput'), outputs: named('audiooutput') };
}

/** The voice-call microphone with the chosen input: echo cancellation, noise suppression and gain control stay on. */
export function inputConstraints(input: string | undefined): MediaTrackConstraints {
  return { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, ...(input ? { deviceId: { exact: input } } : {}) };
}
