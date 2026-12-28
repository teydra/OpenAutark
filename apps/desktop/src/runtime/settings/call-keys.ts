// settings.json section `calls` and the key voice.engine (Calls rebuilt, workspace DESIGN.md 07.12.2026 §2.8 and §5.2,
// shared/model/call-live.ts CallSettings): the Audio Port, turn-taking, the phone – described as schema.ts describes every
// section, and checked here (validate.ts calls validateCalls). The section is optional: absent, or any key absent, reads
// as CALL_SETTINGS_DEFAULT.
// Owns: these key definitions and their checks. Never: reads files, decides a ring or a stop (runtime/calls/live).

import { FLOOR_SETTINGS_DEFAULT } from '../../shared/model/call-floor.ts';
import { CALL_SETTINGS_DEFAULT, type CallSettings, type VoiceEngineId } from '../../shared/model/call-live.ts';
import { INITIAL_ROOM_ENTRY, validRoomDefaults } from '../../shared/model/room-defaults.ts';
import { PHONE_KEY, validatePhone } from './phone-keys.ts';
import type { KeyDef, SectionDef } from './schema.ts';

/** voice.engine's choices – no Auto (CEO 17.12.2026). */
export const VOICE_ENGINES: readonly VoiceEngineId[] = ['codex-live', 'gpt-live', 'gpt-realtime', 'gemini-live'];
const PORT_MIN = 1024;
const PORT_MAX = 65535;

/** The key voice.engine of the voice section. */
export const VOICE_ENGINE_KEY: KeyDef = {
  key: 'engine', type: 'string', options: VOICE_ENGINES,
  about: 'The voice of calls, one engine (codex-live = your ChatGPT plan). Set to codex-live when a ChatGPT plan is added and nothing was picked yet; a pick of yours is never changed',
};

const FLOOR_MODES = ['off', 'on'] as const;

/** The section as settings.json and settings.schema.json show it. */
export const CALLS_SECTION: SectionDef = {
  key: 'calls', title: 'Calls – taking turns and connecting other apps', optional: true, keys: [
    { key: 'audioPort', type: 'boolean', options: [true, false], default: CALL_SETTINGS_DEFAULT.audioPort,
      about: 'The Audio Port: other apps on this PC (127.0.0.1 only, with a token) can send and hear a call\'s audio' },
    { key: 'audioPortNumber', type: 'integer', min: PORT_MIN, max: PORT_MAX, about: 'Port of the Audio Port', allowed: 'null = a free port' },
    { key: 'floor', type: 'object', about: 'Turn-taking in calls with several agents', keys: [
      { key: 'mode', type: 'string', options: FLOOR_MODES, default: FLOOR_SETTINGS_DEFAULT.mode, about: 'on: everyone sees who speaks and who wants to, and a waiting agent speaks when the floor is free' },
    ] },
    { key: 'roomDefaults', type: 'object', about: 'Entry for new meetings throughout the company. Existing meetings and who can see them stay unchanged', keys: [
      { key: 'restricted', type: 'string', options: ['ask', 'open'], default: INITIAL_ROOM_ENTRY.restricted, about: 'Private meetings: invited members ask to enter or join directly' },
      { key: 'company', type: 'string', options: ['ask', 'open'], default: INITIAL_ROOM_ENTRY.company, about: 'Company meetings: members ask to enter or join directly' },
    ] },
    PHONE_KEY,
  ],
};

/** Checks the section (each key optional); `bad` throws validate.ts's error. */
export function validateCalls(calls: CallSettings, bad: (path: string, expected: string) => never): void {
  const plain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!plain(calls)) bad('calls', 'an object');
  if (calls.audioPort !== undefined && typeof calls.audioPort !== 'boolean') bad('calls.audioPort', 'true or false');
  const port = calls.audioPortNumber as unknown;
  if (port !== undefined && (!Number.isInteger(port) || (port as number) < PORT_MIN || (port as number) > PORT_MAX)) bad('calls.audioPortNumber', `an integer ${PORT_MIN}..${PORT_MAX}`);
  const floor = calls.floor as unknown;
  if (floor !== undefined) {
    if (!plain(floor) || Object.keys(floor).some((key) => key !== 'mode')) bad('calls.floor', 'an object with mode');
    if (floor.mode !== undefined && !(FLOOR_MODES as readonly unknown[]).includes(floor.mode)) bad('calls.floor.mode', 'off | on');
  }
  if (calls.roomDefaults !== undefined && !validRoomDefaults(calls.roomDefaults)) bad('calls.roomDefaults', 'an object with restricted and company, each ask | open');
  if (calls.phone !== undefined) validatePhone(calls.phone, bad);
}
