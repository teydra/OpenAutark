// How a recording came to be (2.1.114, owner 20.12.2026: tell the hearing model the system, the device, the microphone and the
// way – all that helps it hear): the page says it with a take, the runtime checks it, the hearing model reads it as one line.
// Owns: that shape, its check and its sentence. Never: names a person or a place, or trusts free text from a client – short
// single lines, no quotes or mark brackets.

/** field: dictated into a message's text field; voice: a voice message sent as it was spoken; task: into a task's field; bubble: held on the floating button of the phone or PC. */
export const SPOKEN_WAYS = ['field', 'voice', 'task', 'bubble'] as const;
export type SpokenWay = (typeof SPOKEN_WAYS)[number];

export interface SpokenFrom {
  way?: SpokenWay;
  /** The device as the app names it: "Android app 0.3.40 · Pixel 9", "Windows app". */
  device?: string;
  /** The microphone's name as the system gives it: "Headset (Jabra Evolve)". */
  mic?: string;
}

const NAME_MAX = 80;
const name = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  return value.replace(/[\p{C}"“”„`⟦⟧]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim() || undefined;
};

/** The checked shape; undefined when nothing of it holds. */
export function cleanFrom(value: unknown): SpokenFrom | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { way, device, mic } = value as Record<string, unknown>;
  const from: SpokenFrom = {
    ...(SPOKEN_WAYS.includes(way as SpokenWay) ? { way: way as SpokenWay } : {}),
    ...(name(device) ? { device: name(device) } : {}),
    ...(name(mic) ? { mic: name(mic) } : {}),
  };
  return Object.keys(from).length ? from : undefined;
}

const SAID: Record<SpokenWay, string> = {
  field: 'dictated into the text field of a message',
  voice: 'sent as a voice message',
  task: 'dictated into the text field of a task',
  bubble: 'spoken while holding the floating button',
};

/** One line for the hearing model: the system, and what is known of the way, the device and the microphone. */
export function fromLine(from: SpokenFrom | undefined): string {
  return [
    'Recorded in Autark, an app in which people and AI agents work together as a company',
    from?.way ? SAID[from.way] : '',
    from?.device ? `on this device: ${from.device}` : '',
    from?.mic ? `with this microphone: ${from.mic}` : '',
  ].filter(Boolean).join('; ') + '.';
}
