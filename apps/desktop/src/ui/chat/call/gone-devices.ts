// During a call, a chosen microphone or speaker that was unplugged gives way to the default, for the agents and the people
// alike: left alone, it would stay silent. Only what is missing twice, GONE_FOR_MS apart, is unplugged.
// Owns: that decision, once per change of the devices, and hearing that an open microphone ended. Never: the list or the choice (audio-devices.ts), or the switch itself
// (media-leg.ts setInput / setOutput).

import type { CallDevices } from './audio-devices.ts';

/** A device that is missing this long is unplugged: a headset leaves the list for a moment when it changes its mode. */
export const GONE_FOR_MS = 1_000;

/** A microphone that ends by itself (unplugged, or the system's default changed under it) stays silent: `again` runs after a
 *  moment, longer than leaveGoneDevices takes to go back to the default for a chosen one that stays gone, and again after
 *  every later change of the devices (the only microphone, plugged in again). The returned function ends the watching. */
export function whenEnded(stream: MediaStream, again: () => void, backMs = 2 * GONE_FOR_MS): () => void {
  const track = stream.getAudioTracks?.()[0];
  const devices = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;
  const later = () => { clearTimeout(timer); timer = setTimeout(again, backMs); };
  const ended = () => {
    if (over) return;
    devices?.addEventListener?.('devicechange', later);
    later();
  };
  if (track?.readyState === 'ended') ended(); // gone before anybody listened
  else track?.addEventListener?.('ended', ended, { once: true });
  return () => {
    over = true;
    clearTimeout(timer);
    track?.removeEventListener?.('ended', ended);
    devices?.removeEventListener?.('devicechange', later);
  };
}

export interface GoneDeps {
  /** This window talks in a call. */
  talking(): boolean;
  /** The part of the choice that is not among the devices now (audio-devices.ts goneFrom). */
  gone(): Promise<CallDevices>;
  wait(ms: number): Promise<void>;
  /** Back to the default. */
  usualInput(): Promise<void>;
  usualOutput(): Promise<void>;
}

export async function leaveGoneDevices(deps: GoneDeps): Promise<void> {
  if (!deps.talking()) return;
  const first = await deps.gone();
  if (!first.input && !first.output) return;
  await deps.wait(GONE_FOR_MS);
  const still = await deps.gone();
  if (!deps.talking()) return;
  // Both at once, right after the look: opening a microphone can take as long as a question for permission, and a speaker
  // picked meanwhile must stay.
  const back = [
    still.output && still.output === first.output ? deps.usualOutput() : undefined,
    still.input && still.input === first.input ? deps.usualInput() : undefined,
  ];
  await Promise.all(back.map((one) => one?.catch(() => undefined)));
}
