// How this device recorded what was just spoken (2.1.114): the way, the device and the microphone's own name – told to the
// hearing model with the take (shared/voice/spoken-from.ts), because a headset, a phone in a pocket and a laptop across the
// table sound different.
// Owns: gathering those three. Never: asks for a permission or opens a microphone for them.

import type { SpokenFrom, SpokenWay } from '../../shared/voice/spoken-from.ts';
import { deviceLabel } from './device-label.ts';

let microphone: string | undefined;

/** A recording started on this microphone (lib/microphone.ts, lib/phone-audio.ts); without a name the last one's no longer holds. */
export function noteMicrophone(name: string | undefined): void {
  microphone = name?.trim() || undefined;
}

export function spokenFrom(way: SpokenWay): SpokenFrom {
  const device = deviceLabel();
  return { way, ...(device ? { device } : {}), ...(microphone ? { mic: microphone } : {}) };
}
