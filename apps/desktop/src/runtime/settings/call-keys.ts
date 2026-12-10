// settings.json section `calls` and the key voice.engine (Calls rebuilt, workspace DESIGN.md 07.12.2026 §2.8 and §5.2,
// shared/model/call-live.ts CallSettings): how each device may ring, night ringing, the stop and resume words, the Audio
// Port – described as schema.ts describes every section, and checked here (validate.ts calls validateCalls). The section
// is optional: absent, or any key absent, reads as CALL_SETTINGS_DEFAULT and every language's STOP_WORDS / RESUME_WORDS.
// Owns: these key definitions and their checks. Never: reads files, decides a ring or a stop (runtime/calls/live).

import { FLOOR_SETTINGS_DEFAULT } from '../../shared/model/call-floor.ts';
import { CALL_SETTINGS_DEFAULT, type CallSettings, type VoiceEngineId } from '../../shared/model/call-live.ts';
import { PHONE_KEY, validatePhone } from './phone-keys.ts';
import type { KeyDef, SectionDef } from './schema.ts';

/** voice.engine's choices: auto = the first that can run; codex-live is unofficial (DESIGN §0.1). */
export const VOICE_ENGINES: readonly ('auto' | VoiceEngineId)[] = ['auto', 'codex-live', 'gpt-live', 'gpt-realtime', 'gemini-live', 'talker'];
export const CALL_DEVICES_MAX = 50;
export const CALL_WORDS_MAX = 40;
export const CALL_WORD_CHARS = 40;
const RING = ['sound', 'display', 'never'] as const;
const PORT_MIN = 1024;
const PORT_MAX = 65535;

/** The key voice.engine of the voice section. */
export const VOICE_ENGINE_KEY: KeyDef = {
  key: 'engine', type: 'string', options: VOICE_ENGINES, default: 'auto',
  about: 'The voice of calls: auto = the first that can run (a ChatGPT plan you switched on for calls – unofficial –, then an API key engine when realtime is auto and paid use is allowed, then the free voice); or one engine',
};

const words = (key: 'stopWords' | 'resumeWords', about: string): KeyDef => ({
  key, about, type: 'array',
  allowed: `a list of up to ${CALL_WORDS_MAX} words or phrases, each up to ${CALL_WORD_CHARS} characters, or null (the built-in German and English words)`,
  schema: { maxItems: CALL_WORDS_MAX, items: { type: 'string', minLength: 1, maxLength: CALL_WORD_CHARS } },
});

const FLOOR_MODES = ['off', 'on'] as const;

/** The section as settings.json and settings.schema.json show it. */
export const CALLS_SECTION: SectionDef = {
  key: 'calls', title: 'Calls – ringing, stop words and connecting other apps', optional: true, keys: [
    { key: 'devices', type: 'object',
      about: 'How each device may ring when an agent calls, by device id: sound, display (no sound, no vibration) or never; unset = phones with sound, PCs with sound by day',
      allowed: `{ "<device id>": "sound" | "display" | "never" } for up to ${CALL_DEVICES_MAX} devices, or null (the defaults)`,
      schema: { maxProperties: CALL_DEVICES_MAX, additionalProperties: { type: 'string', enum: [...RING] } } },
    { key: 'ringNight', type: 'string', options: ['display', 'phone-sound'], default: CALL_SETTINGS_DEFAULT.ringNight,
      about: 'At night (notifications.quietHours, else 22:00–07:00): display = every ring without sound, phone-sound = phones may ring with sound for urgent calls' },
    words('stopWords', 'Words that stop the agents\' work in a call: "stop" at the start of what you say; "stop" or a phrase such as "hör auf" as a clause of its own; other single words when you say nothing else'),
    words('resumeWords', 'Words that let the agents go on after a stop, when they are all you say'),
    { key: 'audioPort', type: 'boolean', options: [true, false], default: CALL_SETTINGS_DEFAULT.audioPort,
      about: 'The Audio Port: other apps on this PC (127.0.0.1 only, with a token) can send and hear a call\'s audio' },
    { key: 'audioPortNumber', type: 'integer', min: PORT_MIN, max: PORT_MAX, about: 'Port of the Audio Port', allowed: 'null = a free port' },
    { key: 'floor', type: 'object', about: 'Turn-taking in calls with several agents', keys: [
      { key: 'mode', type: 'string', options: FLOOR_MODES, default: FLOOR_SETTINGS_DEFAULT.mode, about: 'on: everyone sees who speaks and who wants to, and a waiting agent speaks when the floor is free' },
    ] },
    PHONE_KEY,
  ],
};

/** Checks the section (each key optional); `bad` throws validate.ts's error. */
export function validateCalls(calls: CallSettings, bad: (path: string, expected: string) => never): void {
  const plain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!plain(calls)) bad('calls', 'an object');
  const devices = calls.devices as unknown;
  if (devices !== undefined && (!plain(devices) || Object.keys(devices).length > CALL_DEVICES_MAX
    || Object.entries(devices).some(([id, value]) => !id || id.length > 120 || !(RING as readonly unknown[]).includes(value)))) {
    bad('calls.devices', `{ "<device id>": "sound" | "display" | "never" } for up to ${CALL_DEVICES_MAX} devices`);
  }
  if (calls.ringNight !== undefined && calls.ringNight !== 'display' && calls.ringNight !== 'phone-sound') bad('calls.ringNight', 'display | phone-sound');
  for (const key of ['stopWords', 'resumeWords'] as const) {
    const list = calls[key] as unknown;
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.length > CALL_WORDS_MAX
      || list.some((word) => typeof word !== 'string' || !word.trim() || word.length > CALL_WORD_CHARS || /[\u0000-\u001f]/.test(word))) {
      bad(`calls.${key}`, `a list of up to ${CALL_WORDS_MAX} words, each up to ${CALL_WORD_CHARS} characters`);
    }
  }
  if (calls.audioPort !== undefined && typeof calls.audioPort !== 'boolean') bad('calls.audioPort', 'true or false');
  const port = calls.audioPortNumber as unknown;
  if (port !== undefined && (!Number.isInteger(port) || (port as number) < PORT_MIN || (port as number) > PORT_MAX)) bad('calls.audioPortNumber', `an integer ${PORT_MIN}..${PORT_MAX}`);
  const floor = calls.floor as unknown;
  if (floor !== undefined) {
    if (!plain(floor) || Object.keys(floor).some((key) => key !== 'mode')) bad('calls.floor', 'an object with mode');
    if (floor.mode !== undefined && !(FLOOR_MODES as readonly unknown[]).includes(floor.mode)) bad('calls.floor.mode', 'off | on');
  }
  if (calls.phone !== undefined) validatePhone(calls.phone, bad);
}
