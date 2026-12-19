// The settings each screen keeps for itself – a PC's window, a phone, a browser (Settings › General). They lie in that
// screen's own storage or in the Android app, never in settings.json, so the PC cannot read them: an agent's read or change
// (screen.settings, under the tools settings.open and settings.change) is asked of the screen. The PC emits screen.ask with a number only, the page of
// the device meant fetches what to set (screen.take) and answers with its values (screen.answer).
// Owns: what these settings are, their bounds and check, these methods and the event. Never: a value or who may ask.

export interface ScreenValues {
  textPx?: number;
  labelPx?: number;
  phoneAudio?: boolean;
  hotword?: boolean;
}
export type ScreenKey = keyof ScreenValues;

export interface ScreenSettingDef {
  title: string;
  about: string;
  type: 'integer' | 'boolean';
  min?: number;
  max?: number;
  /** Absent: the Android app keeps and decides it. */
  default?: number;
  /** Only where the page runs in Autark's Android app. */
  androidApp?: true;
}

export const SCREEN_SETTINGS = {
  textPx: { title: 'Text size', about: 'Size in pixels of chats and long texts', type: 'integer', min: 10, max: 24, default: 14 },
  labelPx: { title: 'Labels size', about: 'Size in pixels of headings, names and buttons', type: 'integer', min: 10, max: 17, default: 13 },
  phoneAudio: { title: 'Include phone audio', about: 'Dictation also hears the sound of other apps on the phone', type: 'boolean', androidApp: true },
  hotword: { title: 'Hey Autark', about: 'The phone listens for "Hey Autark"', type: 'boolean', androidApp: true },
} as const satisfies Record<ScreenKey, ScreenSettingDef>;

export const SCREEN_KEYS = Object.keys(SCREEN_SETTINGS) as ScreenKey[];
export const screenDef = (key: ScreenKey): ScreenSettingDef => SCREEN_SETTINGS[key];

/** The allowed values of one setting in words. */
export function screenAllowed(key: ScreenKey): string {
  const def = screenDef(key);
  return def.type === 'boolean' ? 'true or false' : `a whole number from ${def.min} to ${def.max}`;
}

/** The values of `raw` as screen settings, or why not (an unknown name, a value out of bounds: nothing is clamped). */
export function checkScreenValues(raw: Readonly<Record<string, unknown>>): { values: ScreenValues } | { error: string } {
  const values: Record<string, number | boolean> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!Object.hasOwn(SCREEN_SETTINGS, key)) return { error: `A screen has no setting "${key.slice(0, 60)}". It has: ${SCREEN_KEYS.join(', ')}.` };
    const def = screenDef(key as ScreenKey);
    const fits = def.type === 'boolean' ? typeof value === 'boolean'
      : typeof value === 'number' && Number.isInteger(value) && value >= (def.min ?? value) && value <= (def.max ?? value);
    if (!fits) return { error: `${key} takes ${screenAllowed(key as ScreenKey)}.` };
    values[key] = value as number | boolean;
  }
  return { values: values as ScreenValues };
}

/** A screen's answer: every value it has now, and per setting it could not change why. */
export interface ScreenAnswer { values: ScreenValues; problems?: string[] }

/** The most problems an answer carries, and the longest one. */
export const SCREEN_PROBLEMS_MAX = 8;
export const SCREEN_PROBLEM_CHARS = 300;

declare module '../api/methods.ts' {
  interface Methods {
    /** One screen's own values, after changing `set`; screen: a phone's or browser's number (none: this PC's window). Rejects when it does not answer. */
    'screen.settings': { params: { screen?: number | null; set?: ScreenValues | null }; result: { screen: string } & ScreenAnswer };
    /** What the screen.ask with this number wants set on the calling screen (set null: only read); mine false: it asks another screen or nobody waits any more. */
    'screen.take': { params: { requestId: number }; result: { mine: boolean; set: ScreenValues | null } };
    /** The calling screen's values after that; taken false: nobody waits for them. */
    'screen.answer': { params: { requestId: number } & ScreenAnswer; result: { taken: boolean } };
  }
}

declare module '../api/events.ts' {
  interface EventMap {
    /** An agent asks one screen for its own settings: each open page calls screen.take, only the one meant gets it (topic 'system'). */
    'screen.ask': { requestId: number };
  }
}
