// 3.1.161: settings.json calls.phone – the AI answers the person's phone calls (shared/model/phone-answer.ts holds the
// shape). Described here as schema.ts describes every key, and checked strictly: an unknown key, a malformed number,
// account id, handle, URL or hour fails the whole write, so a half-wrong setup never answers. call-keys.ts lists the key
// and calls validatePhone. The agent tool call.phone writes it; the person can also edit the file.
// Owns: these key definitions and checks. Never: reads files or a secret value, starts the phone port.

import { HTTPS_ORIGIN, E164, HOUR, PHONE_HANDLING, PHONE_GUIDANCE_MAX, PHONE_LANGUAGES, RING_SECONDS, RING_SECONDS_DEFAULT, PHONE_PROVIDERS, ROUTE_ID, SECRET_HANDLE, TWILIO_ACCOUNT_SID, type PhoneAnswerSettings } from '../../shared/model/phone-answer.ts';
import type { KeyDef } from './schema.ts';

const PORT_MIN = 1024;
const PORT_MAX = 65535;

export const PHONE_KEY: KeyDef = {
  key: 'phone', type: 'object', about: 'The AI answers your phone calls on this PC (an agent sets it up with call.phone; your carrier forwards missed calls to the receiving number)', keys: [
    { key: 'answer', type: 'boolean', options: [true, false], default: false, about: 'Incoming calls: the AI answers; off: callers hear that nobody can take the call' },
    { key: 'handling', type: 'string', options: PHONE_HANDLING, about: 'Agent with normal tools and saved transcript, or a confirmed message only (older lines)' },
    { key: 'agentId', type: 'string', maxLength: 120, about: 'The agent whose voice answers' },
    { key: 'guidance', type: 'string', maxLength: PHONE_GUIDANCE_MAX, about: 'Advice for the answering agent, not a spoken greeting' },
    { key: 'ringSeconds', type: 'integer', options: RING_SECONDS, default: RING_SECONDS_DEFAULT, about: 'Requested seconds before forwarding a missed call; requires a separate carrier change' },
    { key: 'hours', type: 'object', about: 'Answering hours on this PC\'s clock ({"from":"HH:MM","to":"HH:MM"}, overnight wraps); null: all day', allowed: '{ "from": "HH:MM", "to": "HH:MM" } or null' },
    { key: 'language', type: 'string', options: PHONE_LANGUAGES, about: 'Language of the fixed announcements; null: this PC\'s display language (German or English)' },
    { key: 'provider', type: 'string', options: PHONE_PROVIDERS, about: 'Your phone provider account' },
    { key: 'receivingNumber', type: 'string', pattern: E164.source, about: 'The number callers reach, E.164 (+43…)' },
    { key: 'accountSid', type: 'string', pattern: TWILIO_ACCOUNT_SID.source, about: 'Twilio Account SID (AC…)' },
    { key: 'authTokenRef', type: 'string', pattern: SECRET_HANDLE.source, about: 'Twilio Auth Token as a secret:// handle of the secrets catalog' },
    { key: 'publicUrl', type: 'string', maxLength: 200, about: 'The public HTTPS origin in front of this PC\'s phone port' },
    { key: 'routeId', type: 'string', pattern: ROUTE_ID.source, about: 'Made by Autark: the route in the webhook address' },
    { key: 'port', type: 'integer', min: PORT_MIN, max: PORT_MAX, about: 'Generated: the phone port on 127.0.0.1, picked once' },
  ],
};

const KEYS = new Set((PHONE_KEY.keys ?? []).map((key) => key.key));

/** Checks calls.phone; `bad` throws validate.ts's error. */
export function validatePhone(phone: PhoneAnswerSettings, bad: (path: string, expected: string) => never): void {
  const plain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!plain(phone)) bad('calls.phone', 'an object');
  const unknown = Object.keys(phone).find((key) => !KEYS.has(key));
  if (unknown) bad(`calls.phone.${unknown}`, 'no such key');
  const text = (key: keyof PhoneAnswerSettings, test: (value: string) => boolean, expected: string) => {
    const value = phone[key] as unknown;
    if (value !== undefined && (typeof value !== 'string' || !test(value))) bad(`calls.phone.${key}`, expected);
  };
  if (phone.answer !== undefined && typeof phone.answer !== 'boolean') bad('calls.phone.answer', 'true or false');
  text('handling', (value) => (PHONE_HANDLING as readonly string[]).includes(value), PHONE_HANDLING.join(' | '));
  text('agentId', (value) => value.trim().length > 0 && value.length <= 120, 'an agent id');
  text('guidance', (value) => value.length <= PHONE_GUIDANCE_MAX, `at most ${PHONE_GUIDANCE_MAX} characters`);
  if (phone.ringSeconds !== undefined && (typeof phone.ringSeconds !== 'number' || !RING_SECONDS.includes(phone.ringSeconds))) bad('calls.phone.ringSeconds', RING_SECONDS.join(' | '));
  text('language', (value) => (PHONE_LANGUAGES as readonly string[]).includes(value), PHONE_LANGUAGES.join(' | '));
  text('provider', (value) => (PHONE_PROVIDERS as readonly string[]).includes(value), PHONE_PROVIDERS.join(' | '));
  text('receivingNumber', (value) => E164.test(value), 'an E.164 number such as +43…');
  text('accountSid', (value) => TWILIO_ACCOUNT_SID.test(value), 'a Twilio Account SID (AC + 32 hex)');
  text('authTokenRef', (value) => SECRET_HANDLE.test(value), 'a secret:// handle');
  text('publicUrl', (value) => HTTPS_ORIGIN.test(value) && value.length <= 200, 'an https:// origin without a path');
  text('routeId', (value) => ROUTE_ID.test(value), 'a route id made by Autark');
  const hours = phone.hours as unknown;
  if (hours !== undefined && (!plain(hours) || Object.keys(hours).length !== 2 || typeof hours.from !== 'string' || typeof hours.to !== 'string'
    || !HOUR.test(hours.from) || !HOUR.test(hours.to) || hours.from === hours.to)) bad('calls.phone.hours', '{ "from": "HH:MM", "to": "HH:MM" }, not equal');
  const port = phone.port as unknown;
  if (port !== undefined && (!Number.isInteger(port) || (port as number) < PORT_MIN || (port as number) > PORT_MAX)) bad('calls.phone.port', `an integer ${PORT_MIN}..${PORT_MAX}`);
}
