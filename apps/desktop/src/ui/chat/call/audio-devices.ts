// Calls rebuilt (DESIGN 07.12.2026 §5.9, package P4b): the call's microphone and speaker on this device, remembered here
// (localStorage 'autark.callAudio' = {input, output} device ids; absent: the system default). The media leg
// (media-leg.ts) opens its microphone with the remembered input (getUserMedia deviceId) and plays the voice on the
// remembered output (HTMLMediaElement.setSinkId); the call's audio picker (P1, ui/calls/AudioPicker.tsx) reads and
// writes the same key. Picking "CABLE Input" as the speaker and "CABLE Output" as another app's microphone connects the
// call to that app with no code (docs/CALL_AUDIO.md). Phones cannot pick a speaker in a web view – the Android app routes
// its sound itself (P3's call.audioRoute).
// Decision: one key, one shape, read fresh at each use – a choice made on another screen holds for the next call without
// a signal between them; a leg that runs applies a new choice through media-leg.ts setInput / setOutput.
// Owns: the remembered choice, the device list and the constraints a choice means. Never: opens audio or a connection.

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

/** Remembers a change (undefined or '' in the patch: back to the default). */
export function rememberAudio(patch: AudioChoice, store: ChoiceStore | undefined = deviceStore()): AudioChoice {
  const next: AudioChoice = { ...audioChoice(store) };
  for (const key of ['input', 'output'] as const) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (value) next[key] = value; else delete next[key];
  }
  try { store?.setItem(AUDIO_KEY, JSON.stringify(next)); } catch { /* not remembered */ }
  return next;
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
