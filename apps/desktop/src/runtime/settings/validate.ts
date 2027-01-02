// Validation and merge rules for Settings.
// Owns: the value checks and the deep-merge semantics of patches. The known keys, the options, ranges and patterns
// come from the definitions (schema.ts), so settings.json's comments and these checks never disagree.
// Never: persistence or events (service.ts).
//
// Merge semantics: plain objects merge recursively; arrays and primitives replace; `null`
// (JSON has no undefined, so null is how clients clear a field) sets a key back to its default, as settings.json and a
// restart read it, and removes a key that has none.

import { WorkforceError } from '../../shared/errors.ts';
import { COMPANY_NOTE_MAX, DEVICE_USE_MAX } from '../../shared/model/settings-scope.ts';
import type { Settings } from '../../shared/model/system.ts';
import { DEFAULT_STUN, relayAddress } from '../../shared/model/relay.ts';
import { localSpeechIds, localSpeechModel } from '../../shared/model/local-speech-models.ts';
import { entryConnection, entryProblem } from '../../shared/model/provider-entries.ts';
import { endpointFor } from '../engines/http/common.ts';
import { validateRouting } from '../routing/uses-settings.ts';
import { validateLifecycle } from '../knowledge/lifecycle-settings.ts';
import { clockMinutes } from '../../shared/model/day-settings.ts';
import { PACE_MAX, PACE_MIN } from '../../shared/model/pointer-pace.ts';
import { MAX_WORDS } from '../../shared/voice/vocabulary.ts';
import { meetingAddressesProblem } from '../../shared/model/meeting-addresses.ts';
import { DECLINED_LOGINS_MAX, DECLINED_LOGIN_CHARS, NAV_ORDER_MAX, NOTES_MAX, PATTERNS, PLUGIN_BARS_MAX, PLUGIN_DEVICE_MAX, PLUGIN_LIST_MAX, PLUGIN_NAME_MAX, SECTIONS, optionsOf, rangeOf } from './schema.ts';

const STUN_URL = new RegExp(PATTERNS.stun); // F25: settings.devices.stun
import { validateSecurity } from './security-keys.ts';
import { validateCalls } from './call-keys.ts';
import { validateMoonwalk } from './moonwalk-keys.ts';

type Plain = Record<string, unknown>;

const isPlain = (value: unknown): value is Plain =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;

/** Keys allowed per section, from the definitions. */
const KEYS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(SECTIONS.map((section) => [section.key, section.keys.map((def) => def.key)]));
/** Sections whose keys are free (validateSettings checks their entries). */
const FREE: ReadonlySet<string> = new Set(SECTIONS.filter((section) => section.free).map((section) => section.key));

function bad(path: string, expected: string): never {
  throw new WorkforceError('bad_request', `Invalid setting ${path}: expected ${expected}.`, { details: { path } });
}

/** Deep merge (see header); `defaults` (the same shape): what a null key becomes. Returns a new object; inputs are not mutated. */
export function deepMerge<T>(base: T, patch: unknown, defaults?: unknown): T {
  if (!isPlain(patch) || !isPlain(base)) return (patch === undefined ? base : patch) as T;
  const out: Plain = { ...base };
  const own = (key: string): unknown => (isPlain(defaults) && Object.prototype.hasOwnProperty.call(defaults, key) ? defaults[key] : undefined);
  for (const [key, value] of Object.entries(patch)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (value === null) {
      const fallback = own(key);
      if (fallback === undefined) delete out[key];
      else out[key] = structuredClone(fallback);
    } else if (value === undefined) continue;
    else if (isPlain(value) && (isPlain(out[key]) || out[key] === undefined)) out[key] = deepMerge(out[key] ?? {}, value, own(key)); // an absent optional section merges like a present one: a nested null resets
    else out[key] = structuredClone(value);
  }
  return out as T;
}

/** A known settings section, also an optional one without defaults (e.g. lifecycle) – service.ts loads those too. */
export const isSettingsSection = (name: string): boolean => Object.prototype.hasOwnProperty.call(KEYS, name);

/** Sections older versions had: left out of settings.json quietly, like an unknown key. */
export const RETIRED_SECTIONS: ReadonlySet<string> = new Set(['org', 'usage']); // usage: the count's switch, removed 20.12.2026 – every install counts

/** The keys of `value` that section `section` does not know (settings.json leaves them out and says so). */
export function unknownKeys(section: string, value: Record<string, unknown>): string[] {
  if (FREE.has(section)) return [];
  const keys = isSettingsSection(section) ? KEYS[section] : [];
  return Object.keys(value).filter((key) => !keys.includes(key));
}

/** Rejects unknown sections/keys so typos never silently persist. */
export function checkPatchShape(patch: unknown): void {
  if (!isPlain(patch)) bad('(root)', 'an object');
  for (const [section, value] of Object.entries(patch)) {
    const keys = Object.prototype.hasOwnProperty.call(KEYS, section) ? KEYS[section] : undefined;
    if (!keys) bad(section, 'a known settings section');
    if (!isPlain(value)) bad(section, 'an object');
    if (FREE.has(section)) continue;
    for (const key of Object.keys(value)) if (!keys.includes(key)) bad(`${section}.${key}`, 'a known key');
  }
}

const str = (value: unknown, path: string, max = 120, allowEmpty = true): void => {
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u001f]/.test(value) || (!allowEmpty && !value.trim())) bad(path, `text up to ${max} characters`);
};
const optStr = (value: unknown, path: string, max = 200): void => { if (value !== undefined) str(value, path, max); };
const boolean = (value: unknown, path: string): void => { if (typeof value !== 'boolean') bad(path, 'true or false'); };
/** One of the defined options of `path` (schema.ts). */
const oneOf = (value: unknown, path: string): void => { const options = optionsOf(path); if (!options.includes(value as never)) bad(path, options.join(' | ')); };
/** A whole number in the defined range of `path` (schema.ts). */
const intIn = (value: unknown, path: string): void => {
  const [min, max] = rangeOf(path);
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) bad(path, `an integer ${min}..${max}`);
};
/** A list of distinct defined options of `path` (schema.ts). */
const subset = (value: unknown, path: string): void => {
  const options = optionsOf(path);
  if (!Array.isArray(value) || value.some((item) => !options.includes(item)) || new Set(value).size !== value.length) bad(path, `a list of ${options.join(', ')}`);
};

/** An IANA time zone this runtime knows. */
export function validTimezone(zone: unknown): boolean {
  if (typeof zone !== 'string' || !zone || zone.length > 64) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; } catch { return false; }
}

/** UTC under every name a system gives it; Node says '+00:00' for TZ=GMT. */
const UTC = /^(?:(?:etc\/)?(?:utc|uct|gmt(?:[+-]?0)?|greenwich|universal|zulu)|[+-]00:?00)$/i;

/** A UTC that is only this PC's system's, as on a server nobody set: no zone a person picked, so no other PC gets it from here. */
export function unsetUtc(zone: unknown, system: unknown): boolean {
  return typeof zone === 'string' && zone === system && UTC.test(zone);
}

const HHMM = new RegExp(PATTERNS.clock);
const GOOGLE_CLIENT_ID = new RegExp(PATTERNS.googleClientId);
const MICROSOFT_CLIENT_ID = new RegExp(PATTERNS.microsoftClientId);
const NAV_KEY = new RegExp(PATTERNS.navKey);

/** Validates a complete Settings object (after merging). Throws WorkforceError('bad_request'). */
export function validateSettings(s: Settings): void {
  if (s.apps !== undefined) { if (!isPlain(s.apps)) bad('apps', 'an object'); boolean(s.apps.resultProjection, 'apps.resultProjection'); }
  if (s.chat !== undefined) { if (!isPlain(s.chat)) bad('chat', 'an object'); boolean(s.chat.rankedSearch, 'chat.rankedSearch'); }
  const p = s.profile;
  str(p.name, 'profile.name');
  str(p.company, 'profile.company', 200);
  optStr(p.avatarFileId, 'profile.avatarFileId', 80);
  optStr(p.logoFileId, 'profile.logoFileId', 80);
  if (!validTimezone(p.timezone)) bad('profile.timezone', 'an IANA time zone');
  // B-078: the AI's note (line breaks and tabs are fine, other control characters are not; a Windows pair counts as one break)
  if (typeof p.notes === 'string') p.notes = p.notes.replaceAll('\r\n', '\n');
  if (p.notes !== undefined && (typeof p.notes !== 'string' || p.notes.length > NOTES_MAX || /[\u0000-\u0008\u000b-\u001f]/.test(p.notes))) bad('profile.notes', `text up to ${NOTES_MAX} characters`);
  if (typeof p.deviceUse === 'string') p.deviceUse = p.deviceUse.replaceAll('\r\n', '\n');
  if (p.deviceUse !== undefined && (typeof p.deviceUse !== 'string' || p.deviceUse.length > DEVICE_USE_MAX || /[\u0000-\u0008\u000b-\u001f]/.test(p.deviceUse))) bad('profile.deviceUse', `text up to ${DEVICE_USE_MAX} characters`);
  if (typeof p.companyNote === 'string') p.companyNote = p.companyNote.replaceAll('\r\n', '\n');
  if (p.agentPortraits !== undefined) boolean(p.agentPortraits, 'profile.agentPortraits');
  if (p.companyNote !== undefined && (typeof p.companyNote !== 'string' || p.companyNote.length > COMPANY_NOTE_MAX || /[\u0000-\u0008\u000b-\u001f]/.test(p.companyNote))) bad('profile.companyNote', `text up to ${COMPANY_NOTE_MAX} characters`);

  const ui = s.preferences;
  oneOf(ui.theme, 'preferences.theme');
  if (ui.meetingInvites !== undefined) oneOf(ui.meetingInvites, 'preferences.meetingInvites');
  intIn(ui.sidebarWidth, 'preferences.sidebarWidth');
  intIn(ui.workspaceWidth, 'preferences.workspaceWidth');
  if (ui.relistCodexOnQuickRestart !== undefined) boolean(ui.relistCodexOnQuickRestart, 'preferences.relistCodexOnQuickRestart');
  if (ui.wakeForWork !== undefined) boolean(ui.wakeForWork, 'preferences.wakeForWork');
  if (ui.closeUnused !== undefined) boolean(ui.closeUnused, 'preferences.closeUnused');
  if (ui.betaVersions !== undefined) boolean(ui.betaVersions, 'preferences.betaVersions');
  if (ui.pluginsIntroSeen !== undefined) boolean(ui.pluginsIntroSeen, 'preferences.pluginsIntroSeen');
  for (const key of ['sidebarOpen', 'workspaceOpen', 'enterSends', 'openAtLogin', 'keepPcAwake'] as const) boolean(ui[key], `preferences.${key}`);
  if (ui.navOrder !== undefined && (!Array.isArray(ui.navOrder) || ui.navOrder.length > NAV_ORDER_MAX || ui.navOrder.some((key) => typeof key !== 'string' || !NAV_KEY.test(key)))) {
    bad('preferences.navOrder', `a list of up to ${NAV_ORDER_MAX} destination keys such as "tasks"`);
  }
  if (ui.declinedLogins !== undefined && (!Array.isArray(ui.declinedLogins) || ui.declinedLogins.length > DECLINED_LOGINS_MAX
    || ui.declinedLogins.some((key) => typeof key !== 'string' || !key || key.length > DECLINED_LOGIN_CHARS || /[\u0000-\u001f]/.test(key)))) {
    bad('preferences.declinedLogins', `a list of up to ${DECLINED_LOGINS_MAX} login keys such as "codex:default"`);
  }

  const n = s.notifications;
  boolean(n.enabled, 'notifications.enabled');
  boolean(n.sound, 'notifications.sound');
  if (n.ringtone !== undefined) oneOf(n.ringtone, 'notifications.ringtone');
  boolean(n.computerUse, 'notifications.computerUse');
  subset(n.pushFor, 'notifications.pushFor');
  if (n.quietHours !== undefined) {
    const { from, to } = isPlain(n.quietHours) ? n.quietHours : {};
    if (!isPlain(n.quietHours) || typeof from !== 'string' || typeof to !== 'string' || !HHMM.test(from) || !HHMM.test(to) || Object.keys(n.quietHours).length !== 2) {
      bad('notifications.quietHours', '{ from: "HH:MM", to: "HH:MM" }');
    }
  }

  const v = s.voice;
  oneOf(v.realtime, 'voice.realtime');
  if ((v.retake as string) === 'on') v.retake = 'auto'; // older files and linked PCs: 'on' is gone (21.12.2026), 'auto' covers every plan
  if (v.retake !== undefined) oneOf(v.retake, 'voice.retake');
  if (v.apiVideo !== undefined && typeof v.apiVideo !== 'boolean') bad('voice.apiVideo', 'true or false');
  if (v.hey !== undefined && typeof v.hey !== 'boolean') bad('voice.hey', 'true or false');
  if ((v.engine as string) === 'auto') delete v.engine; // older files and phones: Auto is gone (17.12.2026), unset = not picked yet
  if (v.engine !== undefined) oneOf(v.engine, 'voice.engine');
  const stt = v.localStt; // B-047 D14: '' = none
  if (stt !== undefined && stt !== '' && (typeof stt !== 'string' || !localSpeechModel(stt, 'stt'))) bad('voice.localStt', `'' or one of ${localSpeechIds('stt').join(', ')}`);
  if (!Array.isArray(v.vocabulary) || v.vocabulary.length > MAX_WORDS) bad('voice.vocabulary', `a list of up to ${MAX_WORDS} terms`);
  v.vocabulary = v.vocabulary.map((entry: unknown) => (isPlain(entry) ? entry.term : entry) as string); // older files: {term, soundsLike, pronounce}
  for (const term of v.vocabulary) str(term, 'voice.vocabulary', 120, false);

  validateRouting(s.routing, bad); // the Models section: the uses, cost mode, paid fallback (routing/uses-settings.ts)
  if (s.providers !== undefined) validateProviders(s.providers);

  boolean(s.onboarding.completed, 'onboarding.completed');
  if (s.onboarding.deviceSetup !== undefined) boolean(s.onboarding.deviceSetup, 'onboarding.deviceSetup');
  const step = s.onboarding.step as string;
  if (step === 'team' || step === 'voice' || step === 'browsers') s.onboarding.step = 'about'; // cards that became "About you", and the saved-passwords card after it (removed 15.12.2026): a first run that stopped there ends with Start
  oneOf(s.onboarding.step, 'onboarding.step'); // B-044 first run
  boolean(s.feedback.receive, 'feedback.receive');
  if (s.library !== undefined) { if (!isPlain(s.library)) bad('library', 'an object'); boolean(s.library.publish, 'library.publish'); } // B-078
  if (s.ai !== undefined) { if (!isPlain(s.ai)) bad('ai', 'an object'); if (s.ai.taskSpendUsd !== undefined) intIn(s.ai.taskSpendUsd, 'ai.taskSpendUsd'); } // KI-Texte 02.12.2026; owner 07.12.2026
  if (s.security !== undefined) validateSecurity(s.security, bad); // owner 19.11.2026: the mode and its switches (security-keys.ts)
  oneOf(s.pwa.bind, 'pwa.bind');
  oneOf(s.devices.peer, 'devices.peer');
  intIn(s.devices.peerPort, 'devices.peerPort'); // 0 = any free port
  if (s.devices.findable !== undefined) boolean(s.devices.findable, 'devices.findable'); // Remote (absent = on)
  if (s.devices.relay !== undefined && (typeof s.devices.relay !== 'string' || (s.devices.relay !== '' && relayAddress(s.devices.relay) !== s.devices.relay))) bad('devices.relay', 'a relay address (wss://…) or empty');
  if (s.devices.rtc !== undefined) boolean(s.devices.rtc, 'devices.rtc'); // F25 (absent = on)
  if (s.devices.meetingRelay !== undefined) boolean(s.devices.meetingRelay, 'devices.meetingRelay'); // 22.12.2026 (absent = on)
  if (s.devices.wakeHelper !== undefined) boolean(s.devices.wakeHelper, 'devices.wakeHelper'); // 0.3.19 (absent = on)
  if (s.devices.stun?.length === 1 && s.devices.stun[0] === DEFAULT_STUN[0]) s.devices.stun = [...DEFAULT_STUN]; // the default until 29.12.2026, which the file holds written out
  const stun = s.devices.stun;
  if (stun !== undefined && (!Array.isArray(stun) || stun.length > 4 || stun.some((url) => typeof url !== 'string' || !STUN_URL.test(url)))) bad('devices.stun', 'up to 4 "stun:host:port" addresses, or [] (none)');
  if (s.pointer !== undefined) { // owner 21.11.2026: the pointer's speed factor (absent = each way's default)
    if (!isPlain(s.pointer)) bad('pointer', 'an object');
    const pace = s.pointer.pace;
    if (pace !== undefined && (typeof pace !== 'number' || !Number.isFinite(pace) || pace < PACE_MIN || pace > PACE_MAX)) bad('pointer.pace', `a number ${PACE_MIN}..${PACE_MAX}`);
  }
  if (s.meetings !== undefined) {
    if (!isPlain(s.meetings)) bad('meetings', 'an object');
    const problem = s.meetings.addresses === undefined ? undefined : meetingAddressesProblem(s.meetings.addresses);
    if (problem) bad('meetings.addresses', problem);
  }
  if (s.calls !== undefined) validateCalls(s.calls, bad); // Calls rebuilt 07.12.2026 (call-keys.ts)
  if (s.moonwalk !== undefined) validateMoonwalk(s.moonwalk, bad);
  if (s.lifecycle !== undefined) validateLifecycle(s.lifecycle); // LIFECYCLE: retention days
  if (s.day !== undefined) validateDay(s.day);
  if (s.plugins !== undefined) validatePlugins(s.plugins);
  if (s.calendar !== undefined) {
    if (!isPlain(s.calendar)) bad('calendar', 'an object');
    if (s.calendar.googleClientId !== undefined && (typeof s.calendar.googleClientId !== 'string' || !GOOGLE_CLIENT_ID.test(s.calendar.googleClientId))) bad('calendar.googleClientId', 'a Google OAuth client id');
    optStr(s.calendar.googleSecretId, 'calendar.googleSecretId', 80);
    if (s.calendar.microsoftClientId !== undefined && (typeof s.calendar.microsoftClientId !== 'string' || !MICROSOFT_CLIENT_ID.test(s.calendar.microsoftClientId))) bad('calendar.microsoftClientId', 'a Microsoft app (client) id, a GUID');
  }
}

/** The API connections: each entry's shape (shared/model/provider-entries.ts), and a url the engines will take. */
function validateProviders(providers: NonNullable<Settings['providers']>): void {
  if (!isPlain(providers)) bad('providers', 'an object with one entry per connection');
  for (const [id, entry] of Object.entries(providers)) {
    const problem = entryProblem(id, entry);
    if (problem) bad(`providers.${id}`, problem);
    const connection = entryConnection(id, entry);
    if ('problem' in connection || !connection.baseUrl) continue;
    try { endpointFor(connection); } catch (error) { bad(`providers.${id}.url`, error instanceof Error ? error.message : 'a valid server URL'); }
  }
}

/** 25.12.2026 settings.plugins: names of folders, whether they are there or not – a folder that comes back finds its place again. */
function validatePlugins(plugins: NonNullable<Settings['plugins']>): void {
  if (!isPlain(plugins)) bad('plugins', 'an object');
  const word = (value: unknown, max: number): boolean => typeof value === 'string' && value !== '' && value.length <= max && !/[\u0000-\u001f]/.test(value);
  const names = (value: unknown, path: string): void => {
    if (!Array.isArray(value) || value.length > PLUGIN_LIST_MAX || !value.every((name) => word(name, PLUGIN_NAME_MAX))) bad(path, `a list of up to ${PLUGIN_LIST_MAX} folder names in plugins/`);
  };
  names(plugins.paused, 'plugins.paused');
  if (plugins.only !== undefined) {
    if (!isPlain(plugins.only) || Object.keys(plugins.only).length > PLUGIN_LIST_MAX) bad('plugins.only', `an object with up to ${PLUGIN_LIST_MAX} plugins`);
    for (const [id, devices] of Object.entries(plugins.only)) {
      if (!word(id, PLUGIN_NAME_MAX)) bad('plugins.only', 'a folder name in plugins/ as each key');
      if (!Array.isArray(devices) || devices.length > PLUGIN_BARS_MAX || !devices.every((device) => word(device, PLUGIN_DEVICE_MAX))) bad(`plugins.only.${id}`, `a list of up to ${PLUGIN_BARS_MAX} device ids`);
    }
  }
  if (plugins.bars === undefined) return;
  if (!isPlain(plugins.bars) || Object.keys(plugins.bars).length > PLUGIN_BARS_MAX) bad('plugins.bars', `an object with up to ${PLUGIN_BARS_MAX} devices`);
  for (const [device, bar] of Object.entries(plugins.bars)) {
    if (!word(device, PLUGIN_DEVICE_MAX)) bad('plugins.bars', 'a device id as each key');
    if (!isPlain(bar)) bad(`plugins.bars.${device}`, 'an object with "off" and "order"');
    for (const [key, list] of Object.entries(bar)) {
      if (key !== 'off' && key !== 'order') bad(`plugins.bars.${device}.${key}`, 'only "off" and "order"');
      names(list, `plugins.bars.${device}.${key}`);
    }
  }
}

/** B-041 Settings › day: working hours (start before end), the buffer, the end of the night, the switches. */
function validateDay(day: NonNullable<Settings['day']>): void {
  if (!isPlain(day)) bad('day', 'an object');
  for (const key of ['workStart', 'workEnd', 'planAt'] as const) if (typeof day[key] !== 'string' || !HHMM.test(day[key])) bad(`day.${key}`, 'a time as "HH:MM"');
  if (clockMinutes(day.workStart)! >= clockMinutes(day.workEnd)!) bad('day.workEnd', 'a time after day.workStart');
  intIn(day.bufferMin, 'day.bufferMin');
  boolean(day.aiHelps, 'day.aiHelps');
}
