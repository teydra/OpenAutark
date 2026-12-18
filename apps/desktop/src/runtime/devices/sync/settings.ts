// The rules of settings.json between the CEO users' PCs (pure; its kind of the version-vector sync: kinds/settings.ts).
// Never travels what belongs to this PC: devices (its listener, requests, meeting server), pwa (who reaches its HTTP
// port), security (each PC its own mode and switches), the window layout, memory-aware turn admission and the Audio
// Port of calls and its phone answering (doors into this PC, switched on where they are used).
// The one rule across versions: a section carries the keys it carried on 22.11.2026 (BASE – what every PC since 0.3.13
// sends in it, frozen); every other key is its own unit '<section>.<key>' (also every key of a section added later),
// and a free section (providers) travels whole. So a PC on an older version never sees a key it does not know inside a
// section (its own copies would drop it and clear it here), and its copies never name such a key – a unit a copy does
// not name stays as it is. What arrives that this PC does not know – a unit of a newer version, or a key a section
// carries that this PC lacks – is kept as received (kv 'sync.settings') and travels on with the same value, so nothing
// echoes and nothing is lost on the way; once this PC knows it (a later version), it moves into settings.json. The
// receiver turns a unit that wins into a settings.update patch (a known key the copy lacks becomes null), so the store
// checks and announces it like an edit; at the first sync the joiner merges (what only it had and its texts stay – an
// empty or null text there never clears a text it has). API connections (`providers`) travel here; their keys are
// handles, the values go with the secrets; the security texts travel as files.
// Owns: the units' shape, what is kept for a newer version, and the patch. Never: writes settings.json itself.

import type { Settings, SettingsPatch } from '../../../shared/model/system.ts';
import { SECTIONS } from '../../settings/schema.ts';
import { isSettingsSection, unknownKeys } from '../../settings/validate.ts';

/** The keys each section carries as one unit – what PCs since 0.3.13 send in it (frozen 22.11.2026: never changed). */
const BASE: Readonly<Record<string, readonly string[]>> = {
  profile: ['name', 'company', 'avatarFileId', 'language', 'timezone'],
  preferences: ['theme', 'enterSends', 'openAtLogin'],
  notifications: ['enabled', 'sound', 'quietHours', 'pushFor'],
  voice: ['ttsVoice', 'vocabulary', 'realtime', 'localStt', 'localTts'],
  routing: ['work', 'decision', 'voice', 'stt', 'tts', 'speech', 'image', 'video', 'music', 'sound', 'costMode', 'allowPaidFallback'],
  day: ['workStart', 'workEnd', 'bufferMin', 'planAt', 'aiHelps'],
  calendar: ['googleClientId', 'googleSecretId'],
  lifecycle: ['retention'],
  feedback: ['includeDiagnostics'],
  library: ['publish'],
  onboarding: ['completed', 'step'],
};

/** What of the profile is the person's, not the company's: from another CEO's PC it is never taken – each keeps their own. */
const PERSONAL: readonly string[] = ['name', 'avatarFileId', 'language', 'timezone'];
const PERSONAL_UNITS: ReadonlySet<string> = new Set(['profile.notes']);
/** A unit from another person's PC as this PC takes it: the company's part; undefined: all of it is that person's. */
export function othersPart(name: string, value: unknown, local: Settings): unknown {
  if (PERSONAL_UNITS.has(name)) return undefined;
  if (name !== 'profile' || !plain(value)) return value;
  const mine = pick((local.profile ?? {}) as unknown as Plain, PERSONAL);
  return { ...Object.fromEntries(Object.entries(value).filter(([key]) => !PERSONAL.includes(key))), ...mine };
}

/** kv: what arrived that this PC does not know, by unit (`v`: a unit's value; `keys`: a section's keys it lacks). */
export const KEPT = 'sync.settings';
export const MAX_KEPT = 100;
export const MAX_KEPT_CHARS = 64 * 1024;
const LOCAL_SECTIONS: ReadonlySet<string> = new Set(['devices', 'pwa', 'security']); // usage.count (10.12.2026) is one value for all devices: its own unit
/** Keys of a travelling section that stay on each PC. */
const LOCAL_KEYS: ReadonlySet<string> = new Set([
  'preferences.sidebarOpen', 'preferences.sidebarWidth', 'preferences.workspaceOpen', 'preferences.workspaceWidth',
  'preferences.relistCodexOnQuickRestart',
  'calls.audioPort', 'calls.audioPortNumber', 'calls.phone',
]);
export const FREE: ReadonlySet<string> = new Set(SECTIONS.filter((section) => section.free).map((section) => section.key));
const KEYS: ReadonlyMap<string, readonly string[]> = new Map(SECTIONS.map((section) => [section.key, section.keys.map((key) => key.key)]));
/** Optional sections added after BASE (pointer, 21.11.2026): absent while nothing in them is set, so their keys travel as
 * null then – else the first value set would only be a baseline here, and a cleared one would never arrive there. */
const LATER: readonly string[] = SECTIONS.filter((section) => section.optional && !section.free && !BASE[section.key] && !LOCAL_SECTIONS.has(section.key)).map((section) => section.key);
/** A unit's name: 'section' or 'section.key'. */
const NAME = /^[a-z][A-Za-z0-9]{0,40}(\.[A-Za-z][A-Za-z0-9_]{0,60})?$/;

export type Plain = Record<string, unknown>;
/** What is kept of one unit this PC does not know (`v`), or of one section the keys it does not know (`keys`). */
export interface Kept { v?: unknown; keys?: Plain }
export const plain = (value: unknown): value is Plain => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const setText = (value: unknown) => typeof value === 'string' && value !== '';
const localKey = (section: string, key: string) => LOCAL_KEYS.has(`${section}.${key}`);
export const pick = (value: Plain, keys: readonly string[]): Plain => Object.fromEntries(Object.entries(value).filter(([key]) => keys.includes(key)));
/** Whether a unit may travel at all (a newer PC's too): a plain name, not this PC's own. */
export const travels = (name: string): boolean => NAME.test(name) && !LOCAL_SECTIONS.has(name.split('.')[0]) && !localKey(name.split('.')[0], name.split('.')[1] ?? '');

/** The unit `name` is here: a section (its BASE keys, or a free section whole) or one key of a section; undefined: unknown here. */
export function unitOf(name: string): { section: string; key?: string } | undefined {
  const [section, key, more] = name.split('.');
  if (more !== undefined || LOCAL_SECTIONS.has(section) || !isSettingsSection(section)) return undefined;
  if (key === undefined) return BASE[section] || FREE.has(section) ? { section } : undefined;
  return FREE.has(section) || BASE[section]?.includes(key) || localKey(section, key) || !KEYS.get(section)?.includes(key) ? undefined : { section, key };
}

/** The part of the settings the CEO's PCs share, in units (with what is `kept` for a newer version, as it came). */
export function syncedSettings(settings: Settings, kept: ReadonlyMap<string, Kept> = new Map()): Plain {
  const out: Plain = {};
  const all: Plain = { ...(settings as unknown as Plain) };
  for (const section of LATER) all[section] ??= {};
  for (const [section, value] of Object.entries(all)) {
    if (LOCAL_SECTIONS.has(section) || value === undefined) continue;
    if (FREE.has(section) || !plain(value)) { out[section] = value; continue; }
    const base = BASE[section];
    if (base) out[section] = pick(value, base);
    for (const key of KEYS.get(section) ?? []) {
      if (!base?.includes(key) && !localKey(section, key)) out[`${section}.${key}`] = value[key] ?? null; // a key that is gone travels as null (cleared)
    }
  }
  for (const [name, entry] of kept) {
    if (!travels(name)) continue; // kept before the key became this PC's own: it goes no further
    if (entry.keys) out[name] = { ...(plain(out[name]) ? out[name] : {}), ...entry.keys };
    else out[name] = entry.v ?? null;
  }
  return out;
}

/** Adds one section's patch part to `patch` (a unit and its section both write that section). */
export function addPart(patch: Plain, section: string, part: Plain): void {
  patch[section] = plain(patch[section]) ? { ...patch[section], ...part } : part;
}

/**
 * What turns `local` into `incoming` for the store's deep merge: changed keys, null for keys `incoming` lacks;
 * `merge` (the first link): those stay, and an empty or null value never replaces a text that is set here.
 */
function diff(local: Plain, incoming: Plain, merge: boolean): Plain {
  const out: Plain = {};
  for (const key of new Set([...Object.keys(local), ...Object.keys(incoming)])) {
    const mine = local[key];
    const theirs = incoming[key];
    if (merge && (theirs === null || theirs === '') && setText(mine)) continue;
    if (theirs === undefined) { if (mine !== undefined && !merge) out[key] = null; continue; }
    if (JSON.stringify(mine) === JSON.stringify(theirs)) continue;
    out[key] = plain(mine) && plain(theirs) ? diff(mine, theirs, merge) : theirs;
  }
  return out;
}

/**
 * The settings.update patch that makes the units in `incoming` equal there (units unknown here and this PC's own left
 * out; a unit `incoming` does not name stays as it is); `merge` (the first link): what only this PC has and the texts
 * set here stay.
 */
export function settingsPatch(local: Settings, incoming: Plain, merge = false): SettingsPatch {
  const mine = syncedSettings(local);
  const patch: Plain = {};
  for (const [name, theirs] of Object.entries(incoming)) {
    const unit = unitOf(name);
    if (!unit) continue;
    if (unit.key) {
      const own = setText(mine[name]) || (LATER.includes(unit.section) && mine[name] != null); // a joiner keeps what only it had
      if (merge && (theirs === null || theirs === undefined || theirs === '') && own) continue;
      if (JSON.stringify(mine[name]) !== JSON.stringify(theirs)) addPart(patch, unit.section, { [unit.key]: theirs ?? null });
      continue;
    }
    const change = diff(plain(mine[name]) ? mine[name] : {}, plain(theirs) ? theirs : {}, merge);
    for (const key of unknownKeys(name, change)) delete change[key]; // a key this PC does not know stays kept (receive)
    if (Object.keys(change).length) addPart(patch, name, change);
  }
  return patch as SettingsPatch;
}

