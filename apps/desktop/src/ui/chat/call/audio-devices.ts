// The call's microphone, speaker and camera on this device, as they follow in the app's windows
// (device-list.ts, which the website's meeting uses too). The media leg
// (media-leg.ts) opens its microphone with the remembered input (getUserMedia deviceId) and plays the voice on the
// remembered output (HTMLMediaElement.setSinkId); the call's audio picker (ui/calls/AudioPicker.tsx) reads and
// writes the same key. Picking "CABLE Input" as the speaker and "CABLE Output" as another app's microphone connects the
// call to that app with no code (docs/CALL_AUDIO.md). Phones cannot pick a speaker in a web view – the Android app routes
// its sound itself (call.audioRoute).
// Decision: one key, one shape. The agents' leg reads it as it starts and changes through media-leg.ts setInput / setOutput;
// what runs for the people of a call follows `chosenAudio` (players.ts, chosen-microphone.ts), so one pick holds for both.
// Owns: the choice as the app follows it and the constraints a microphone choice means. Never: opens audio or a connection.

import { batch, signal } from '@preact/signals';
import { AUDIO_KEY, audioChoice, canPickOutput, devices, deviceStore, patched, type CallDevices, type ChoiceStore } from './device-list.ts';

export { AUDIO_KEY, audioChoice, canPickOutput, devices, deviceStore, type CallDevices, type ChoiceStore };

/** This device's choice as it stands now, for what follows it while a call runs. */
export const chosenAudio = signal<CallDevices>(audioChoice());
/** Counts every pick of a microphone, also of the same one again: after a refusal that asks for another try. */
export const microphonePicks = signal(0);

/** What stands under the key; null: nothing yet, undefined: nothing can be read here. */
const written = (): string | null | undefined => { try { return deviceStore()?.getItem(AUDIO_KEY); } catch { return undefined; } };
/** What this window last read or wrote there: anything else is a pick made in another window. */
let seen = written();

function adopt(next: CallDevices, picked: boolean): void {
  const now = chosenAudio.peek();
  batch(() => { // together: one pick is one try
    if (now.input !== next.input || now.output !== next.output || now.camera !== next.camera) chosenAudio.value = next;
    if (picked) microphonePicks.value = microphonePicks.peek() + 1;
  });
}

/** The one choice this window goes by, also right after a pick in another window, and where nothing can be remembered.
 *  It may write `chosenAudio`: a component reads `chosenAudio.value` while it renders. */
export function choiceNow(): CallDevices {
  const found = written();
  if (found !== undefined && found !== seen) {
    seen = found;
    const next = audioChoice();
    adopt(next, next.input !== chosenAudio.peek().input);
  }
  return chosenAudio.peek();
}

/** Remembers a change (undefined or '' in the patch: back to the default). */
export function rememberAudio(patch: CallDevices, store: ChoiceStore | undefined = deviceStore()): CallDevices {
  const own = store === deviceStore();
  const next = patched(own ? choiceNow() : audioChoice(store), patch);
  const text = JSON.stringify(next);
  try {
    store?.setItem(AUDIO_KEY, text);
    if (own && store) seen = text;
  } catch { /* not remembered: it holds in this window */ }
  if (own) adopt(next, 'input' in patch);
  return next;
}

// Another window's pick reaches this one at once, also while nothing here asks for the choice.
globalThis.addEventListener?.('storage', (event) => { if (event.key === null || event.key === AUDIO_KEY) choiceNow(); });

type Named = readonly Pick<MediaDeviceInfo, 'deviceId'>[];
/** The part of a choice that is no longer among the devices. An empty list says nothing: a page that may not name them gets none. */
export function goneFrom(list: { inputs: Named; outputs: Named }, choice: CallDevices): CallDevices {
  const gone = (named: Named, id: string | undefined) => !!id && named.length > 0 && !named.some((device) => device.deviceId === id);
  return { ...(gone(list.inputs, choice.input) ? { input: choice.input } : {}), ...(gone(list.outputs, choice.output) ? { output: choice.output } : {}) };
}

/** The voice-call microphone with the chosen input: echo cancellation, noise suppression and gain control stay on. */
export function inputConstraints(input: string | undefined): MediaTrackConstraints {
  return { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, ...(input ? { deviceId: { exact: input } } : {}) };
}
