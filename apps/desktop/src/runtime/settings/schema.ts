// settings.json described in ONE place: every section and key of the app's settings – what it does, the allowed
// values and the default (whom each counts for: shared/model/settings-scope.ts). schema-text.ts makes the two texts
// from it, settings.json itself and settings.schema.json; reading the text back drops the comments and trailing commas
// (no dependency). defaults.ts builds the defaults from these definitions; validate.ts takes the known keys, the
// options, ranges and patterns from here.
// Owns: the definitions and how the text is read. Never: reads or writes files, decides what applies.

import { COMPANY_NOTE_MAX, DEVICE_USE_MAX } from '../../shared/model/settings-scope.ts';
import { stripJsonc } from '../../shared/jsonc.ts';
export { stripJsonc } from '../../shared/jsonc.ts';
import { ONBOARDING_STEPS, type Settings } from '../../shared/model/system.ts';
import { DEFAULT_DAY_SETTINGS, MAX_BUFFER_MIN } from '../../shared/model/day-settings.ts';
import { DEFAULT_RETENTION, MAX_RETENTION_DAYS } from '../../shared/model/lifecycle.ts';
import { localSpeechIds } from '../../shared/model/local-speech-models.ts';
import { MODEL_USES, OFFABLE_USES, USE_ABOUT, USE_AUTO, USE_LABELS, type ModelUse } from '../../shared/model/models-uses.ts';
import { providerNotes } from '../../shared/model/provider-entries.ts';
import { DEFAULT_RINGTONE, RINGTONE_NAMES } from '../../shared/model/ringtone.ts';
import { DEFAULT_RELAY, DEFAULT_STUN } from '../../shared/model/relay.ts';
import { OWN_BAR } from '../../shared/model/plugins.ts';
import { PACE_MAX, PACE_MIN } from '../../shared/model/pointer-pace.ts';
import { MEETING_ADDRESS_LIMITS } from '../../shared/model/meeting-addresses.ts';
import { MAX_WORDS } from '../../shared/voice/vocabulary.ts';
import { SECURITY_SECTION } from './security-keys.ts';
import { CALLS_SECTION, VOICE_ENGINE_KEY } from './call-keys.ts';
import { MOONWALK_SECTION } from './moonwalk-keys.ts';
import { MODEL_NOTES_MAX, MODEL_NOTE_CHARS } from '../routing/uses-settings.ts';

export type Plain = Record<string, unknown>;
type Literal = string | number | boolean;
export const isPlain = (value: unknown): value is Plain => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The JSON Schema written beside settings.json. */
export const SETTINGS_SCHEMA_FILE = 'settings.schema.json';

/** preferences.navOrder: the most destination keys kept. */
export const NAV_ORDER_MAX = 20;
/** preferences.declinedLogins: the most keys kept, and the longest key. */
export const DECLINED_LOGINS_MAX = 100;
export const DECLINED_LOGIN_CHARS = 200;
/** settings.plugins: the longest folder name (the file system's own limit), the most plugins a list names and the most bars kept. */
export const PLUGIN_NAME_MAX = 255;
export const PLUGIN_LIST_MAX = 200;
export const PLUGIN_BARS_MAX = 200;
export const PLUGIN_DEVICE_MAX = 80;
const PLUGIN_LIST: Plain = { type: 'array', maxItems: PLUGIN_LIST_MAX, items: { type: 'string', minLength: 1, maxLength: PLUGIN_NAME_MAX } };
/** B-078: profile.notes, the AI's note on how the person wants to be spoken to. */
export const NOTES_MAX = 600;

/** This PC's value the time zone default comes from. */
export interface PcDefaults {
  timezone: string;
}

/** One key of a section. */
export interface KeyDef {
  key: string;
  /** What it does, one line without a final period. */
  about: string;
  type: 'string' | 'integer' | 'number' | 'boolean' | 'array' | 'object';
  /** The fixed choices (of an array: its items). */
  options?: readonly Literal[];
  /** The allowed values in words (an integer: a note after its range). */
  allowed?: string;
  min?: number;
  max?: number;
  maxLength?: number;
  pattern?: string;
  /** The default; absent = not set (null in the file). A function: from this PC. */
  default?: unknown;
  /** A nested object with keys of its own (lifecycle.retention). */
  keys?: readonly KeyDef[];
  /** More of its JSON Schema (an object's members, an array's items). */
  schema?: Plain;
}

/** One section of settings.json. */
export interface SectionDef {
  key: keyof Settings & string;
  /** The section's comment line. */
  title: string;
  keys: readonly KeyDef[];
  /** No defaults: the section is absent until something is set (lifecycle, calendar). */
  optional?: boolean;
  /** Its keys are free (providers: one entry per id); `keys` stays empty and validate.ts checks the entries. */
  free?: boolean;
  /** More comment lines under the title. */
  notes?: readonly string[];
}

/** Patterns shared by the schema and validate.ts. */
export const PATTERNS = {
  clock: '^([01]\\d|2[0-3]):[0-5]\\d$',
  provider: '^[a-z][a-z0-9-]{1,39}$',
  googleClientId: '^[A-Za-z0-9._-]{1,200}$',
  microsoftClientId: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',
  navKey: '^[a-z][a-z0-9-]{0,39}$',
  stun: '^stun:([A-Za-z0-9.-]{1,253}|\\[[0-9A-Fa-f:.]{2,45}\\])(:[0-9]{1,5})?$',
} as const;

const flag = (key: string, about: string, value: boolean): KeyDef => ({ key, about, type: 'boolean', options: [true, false], default: value });
const choice = (key: string, about: string, options: readonly string[], value: string): KeyDef => ({ key, about, type: 'string', options, default: value });
const int = (key: string, about: string, min: number, max: number, value: number, allowed?: string): KeyDef => ({ key, about, type: 'integer', min, max, default: value, ...(allowed ? { allowed } : {}) });
const num = (key: string, about: string, min: number, max: number, allowed?: string): KeyDef => ({ key, about, type: 'number', min, max, ...(allowed ? { allowed } : {}) });
const text = (key: string, about: string, allowed: string, more: Partial<KeyDef> = {}): KeyDef => ({ key, about, type: 'string', allowed, ...more });
const clock = (key: string, about: string, value: string): KeyDef => text(key, about, '"HH:MM"', { pattern: PATTERNS.clock, default: value });
/** One model use of the Models section (shared/model/models-uses.ts): "auto" (the app takes what is connected; Settings › Models and, for decision the tool app.status, else wf call models.uses, name that model) or a model id; work also a plan, media also "off", stt and voice also "local", image also "codex"; speech "auto" = Text to speech's choice. */
const useKey = (use: ModelUse): KeyDef => {
  const names = use === 'decision' ? 'the tool app.status names that model' : 'wf call models.uses names that model';
  const auto = use === 'speech' ? '"auto" (speaks with what Text to speech takes)' : `"auto" (the app takes what is connected; ${names})`;
  const local = use === 'voice' ? ', or "local" (calls on this PC\'s speech)' : use === 'stt' ? ', or "local" (this PC\'s speech-to-text model)' : '';
  return text(use, `${USE_LABELS[use]} – ${USE_ABOUT[use].charAt(0).toLowerCase()}${USE_ABOUT[use].slice(1)}`,
    use === 'work'
      ? `"auto" (the app takes what your plans, API keys and local servers offer; ${names}), a model "<connection>:<model>" (a connection of the section providers, also with a name its server does not list; wf call models.list lists the rest), or a plan such as "codex" (its best model for each turn)`
      : `${auto} or a model "<connection>:<model>"${OFFABLE_USES.has(use) ? ', or "off"' : ''}${local}${use === 'image' ? ', or "codex" (the ChatGPT plan)' : ''}`,
    { maxLength: 200, default: USE_AUTO });
};

/** Every setting, in the order settings.json shows them. */
export const SECTIONS: readonly SectionDef[] = [
  { key: 'profile', title: 'Profile – you and your company', keys: [
    text('name', 'Your name; agents address you by it', 'text up to 120 characters', { maxLength: 120, default: '' }),
    text('company', 'Your company\'s name (also the name of the company space)', 'text up to 200 characters', { maxLength: 200, default: '' }),
    text('avatarFileId', 'Your picture: the id of a stored file', 'a file id, or null (none)', { maxLength: 80 }),
    text('logoFileId', 'Your company\'s logo: the id of a stored file (apart from your picture)', 'a file id, or null (none)', { maxLength: 80 }),
    // CEO 20.12.2026: no language setting – the app sets no language for the AI; agents answer in the language the person
    // writes in and keep anything special in notes. An older settings.json's profile.language is left out (read.ts).
    text('timezone', 'Your time zone', 'an IANA time zone such as "Europe/Berlin"', { maxLength: 64, default: (pc: PcDefaults) => pc.timezone }),
    text('notes', 'How you want to be spoken to, kept by the AI (a language, a form of address) – every agent reads it', `text up to ${NOTES_MAX} characters`, { maxLength: NOTES_MAX, default: '' }),
    text('deviceUse', 'Trust AI only: who uses each of your devices and what stays private, across your companies. Preferences, not permissions. Never include secrets.', `text up to ${DEVICE_USE_MAX} characters`, { maxLength: DEVICE_USE_MAX, default: '' }),
    flag('agentPortraits', 'Whether the company\'s agents make a portrait by themselves. Off: they keep their initials and set only a voice, new ones too; pictures they have stay, and "Make a new portrait" still works', true),
    text('companyNote', 'Trust AI only: what holds for everyone in the company, on all its PCs. Members read it, only a CEO changes it; a member with a company of their own on their PC keeps their own there. Preferences, not permissions; where a personal note differs, the more careful one holds. Never include secrets.', `text up to ${COMPANY_NOTE_MAX} characters`, { maxLength: COMPANY_NOTE_MAX, default: '' }),
  ] },
  { key: 'apps', title: 'Apps – connected tools', keys: [
    flag('resultProjection', 'Keep only the locally approved fields from MCP connectors that declare a result projection', false),
  ] },
  { key: 'chat', title: 'Agent chat search', keys: [flag('rankedSearch', 'Let agents find messages matching any meaningful query word and rank by the number of words matched', false)] },
  { key: 'preferences', title: 'Window and app', keys: [
    choice('theme', 'Colour scheme of the window', ['system', 'light', 'dark'], 'system'),
    flag('sidebarOpen', 'The sidebar on the left is open', true),
    int('sidebarWidth', 'Width of the sidebar in pixels', 200, 420, 288),
    flag('workspaceOpen', 'The side pane on the right (the browser) is open', false),
    int('workspaceWidth', 'Width of the side pane in pixels', 280, 1200, 420),
    flag('enterSends', 'Enter sends a message, Shift+Enter starts a new line (false: Ctrl+Enter sends)', true),
    choice('meetingInvites', 'Your words in company meetings may find people and agents who fit the topic, who then get a private invitation. Your AI provider hears them for this. ask: the next such meeting asks you once', ['ask', 'always', 'never'], 'ask'),
    flag('openAtLogin', 'Whether the app starts with the PC', false),
    flag('relistCodexOnQuickRestart', 'Ask Codex for models on this PC even when Autark restarts within ten minutes of the last full refresh', false),
    flag('keepPcAwake', 'Keep this PC awake while Autark runs on mains power, or for queued night work on battery. The screen can turn off.', true),
    flag('wakeForWork', 'Windows, with openAtLogin: wake this PC from sleep for work with a time (needs wake timers allowed in the power plan)', true),
    flag('closeUnused', 'Windows, in Trust AI and Full Autark: when memory is short and nobody uses the PC, ask heavy unused programs to close (never by force); logs/pc-cleanup.md lists them', true),
    flag('betaVersions', 'Get beta versions of Autark too, on every PC and Android phone of yours (Apple devices get official versions only)', false),
    // Feedback 20031F6D (owner 21.11.2026): the person's own order of the rail (ui/shell/nav-order.ts); keys a version
    // does not know are left out there and its new destinations follow the named ones, so any list of keys is fine here.
    { key: 'navOrder', about: 'Your order of the main destinations in the left rail and the phone tabs (drag them in the rail, or right-click › Reset order)', type: 'array',
      allowed: `a list of destination keys such as "tasks", "chats", "team" (up to ${NAV_ORDER_MAX}), or [] (the default order)`, default: [],
      schema: { maxItems: NAV_ORDER_MAX, items: { type: 'string', pattern: PATTERNS.navKey } } },
    flag('pluginsIntroSeen', 'You have read what the plus above Tasks is for; true takes it away (Settings › Plugins stays)', false),
    // 0.3.20 (owner 24.11.2026): "Not here" on a found plan login holds on every PC of the company – this list travels with the settings sync.
    { key: 'declinedLogins', about: 'Plan logins you said "Not here" to or removed (accounts › Found); the list holds on all your PCs – "Use" or "Add again" takes one out', type: 'array',
      allowed: `a list of up to ${DECLINED_LOGINS_MAX} login keys such as "codex:default", or [] (none)`, default: [],
      schema: { maxItems: DECLINED_LOGINS_MAX, items: { type: 'string', minLength: 1, maxLength: DECLINED_LOGIN_CHARS } } },
  ] },
  { key: 'notifications', title: 'Notifications (to-dos for you, blockers and important messages always arrive)', keys: [
    flag('enabled', 'Desktop notifications for replies and finished work (the ones that always arrive are not affected)', true),
    flag('sound', 'A sound with each notification (one for a burst, also while the window has focus)', true),
    choice('ringtone', 'The tone a PC rings with when an agent calls (a phone plays the bell)', RINGTONE_NAMES, DEFAULT_RINGTONE),
    flag('computerUse', 'A line at the bottom while an agent uses the screen, mouse or keyboard of this PC, with Watch to open the screen (off: it stays quiet, the screen tab opens from an agent or the chat)', false),
    { key: 'quietHours', about: 'No replies or finished work in these hours; to-dos that can wait come as one notice when they end (urgent ones, blockers and important messages still arrive at once)', type: 'object', allowed: '{ "from": "HH:MM", "to": "HH:MM" }, or null (none)',
      schema: { properties: { from: { type: 'string', pattern: PATTERNS.clock }, to: { type: 'string', pattern: PATTERNS.clock } }, required: ['from', 'to'], additionalProperties: false } },
    { key: 'pushFor', about: 'What else interrupts you: finished work, replies (todo, blocker and important always do)', type: 'array',
      options: ['todo', 'blocker', 'important', 'done', 'reply'], default: ['todo', 'blocker', 'important'] },
  ] },
  { key: 'voice', title: 'Voice – how the app hears and speaks', keys: [
    { key: 'vocabulary', about: 'Extra names and terms speech recognition knows (for words it otherwise gets wrong)', type: 'array',
      allowed: `a list of up to ${MAX_WORDS} words, each up to 120 characters`, default: [], schema: { maxItems: MAX_WORDS, items: { type: 'string', minLength: 1, maxLength: 120 } } },
    choice('realtime', 'Voice conversations: auto = Realtime voice when an OpenAI or Google key offers it (billed per minute), off = this PC\'s speech', ['auto', 'off'], 'off'),
    flag('apiVideo', 'Allow selected shared video on GPT-Live 1.2 only when explicitly chosen with an API key ($0.07/min while it watches; the call talks on the ChatGPT plan if there is one, else $0.05/min audio)', false),
    VOICE_ENGINE_KEY, // Calls rebuilt 07.12.2026: the call's one voice (call-keys.ts)
    choice('localStt', 'This PC\'s speech-to-text model ("" = none; wf call voice.pullLocal downloads one)', ['', ...localSpeechIds('stt')], ''),
    choice('retake', 'Voice messages to an agent whose model cannot hear: auto = heard again, with speakers and unsure words marked, by a model that hears on a free account or any plan ($20 plans too), never on a pay-per-use key; off = never (the fast transcript only)', ['auto', 'off'], 'auto'),
    flag('hey', '“Hey Autark” on this PC: the bubble\'s microphone listens for the words, read on this PC only (needs voice.localStt)', false),
  ] },
  { key: 'routing', title: 'Models', keys: [
    ...MODEL_USES.map((use) => useKey(use)),
    choice('costMode', 'How models are chosen: economy saves, best takes the strongest', ['economy', 'balanced', 'best'], 'balanced'),
    // 30.11.2026 (feedback 3EF84743): a hard lock (runtime/accounts/paid-lock.ts); since 31.12.2026 it holds no connected API key
    flag('allowPaidFallback', 'What may cost money beyond the plans. False: plans start only while reported quota is left and never on paid extra usage; an API key connected in Settings › Models is used after the plans (switch it off there to keep it out). True: paid extra usage and keys compete with plans. Only the person says true: an agent that needs it sends settings.update, which asks them for one click, and leaves this line alone. For absolute protection, turn off extra usage at the provider.', false),
    { key: 'notes', about: 'Your own text for a model: agents read it in their model table and in models.list in place of Autark\'s note', type: 'object',
      allowed: `{ "<name or id from models.list>": "<one line, up to ${MODEL_NOTE_CHARS} characters>" } for up to ${MODEL_NOTES_MAX} models, or null (none)`,
      schema: { maxProperties: MODEL_NOTES_MAX, additionalProperties: { type: 'string', minLength: 1, maxLength: MODEL_NOTE_CHARS } } } ] },
  { key: 'providers', title: 'Providers – the API connections', optional: true, free: true, keys: [], notes: providerNotes() },
  { key: 'day', title: 'Your day – working hours and the Tasks line', keys: [
    clock('workStart', 'Start of your working hours', DEFAULT_DAY_SETTINGS.workStart),
    clock('workEnd', 'End of your working hours (after workStart)', DEFAULT_DAY_SETTINGS.workEnd),
    int('bufferMin', 'Minutes kept free around your appointments when a free time is looked for', 0, MAX_BUFFER_MIN, DEFAULT_DAY_SETTINGS.bufferMin),
    clock('planAt', 'End of the night: from workEnd until then the PC stays awake while agent work is queued (with preferences.keepPcAwake)', DEFAULT_DAY_SETTINGS.planAt),
    flag('aiHelps', 'Autark picks who does each line of the Tasks page that names nobody – a line with a time you confirmed stays yours (false: every line is "Only me" – yours, never handed to an agent)', DEFAULT_DAY_SETTINGS.aiHelps),
  ] },
  { key: 'calendar', title: 'Calendar – your own Google or Microsoft app (calendars are connected with the tool calendar.connect)', optional: true, keys: [
    text('googleClientId', 'Your own Google OAuth client id for Google Calendar', 'a client id, or null (none)', { pattern: PATTERNS.googleClientId }),
    text('googleSecretId', 'The vault id of that client\'s secret – never the secret itself', 'a secret id, or null (none)', { maxLength: 80 }),
    text('microsoftClientId', 'Your own Microsoft app (client) id for Outlook / Microsoft 365 calendars (a public client, no secret)', 'a GUID, or null (none)', { pattern: PATTERNS.microsoftClientId }),
  ] },
  { key: 'plugins', title: 'Plugins – the folders in plugins/, by name', keys: [
    { key: 'paused', about: 'Plugins that are paused: they do not run and do not show; their files and what they keep stay', type: 'array',
      allowed: `a list of folder names in plugins/ (up to ${PLUGIN_LIST_MAX}), or [] (none)`, default: [], schema: PLUGIN_LIST },
    { key: 'bars', about: 'The dashboards in each device\'s icon bar: "off" are unticked there, "order" is your order. A dashboard neither names shows after those, the oldest first', type: 'object',
      allowed: `{ "<device>": { "off": [folder names], "order": [folder names] } } with "${OWN_BAR}" for this PC's own window or an id from devices.list, or {} (every dashboard on every device)`, default: {},
      schema: { maxProperties: PLUGIN_BARS_MAX, additionalProperties: { type: 'object', properties: { off: PLUGIN_LIST, order: PLUGIN_LIST }, additionalProperties: false } } },
    { key: 'only', about: 'The devices a plugin was installed for: its dashboard shows on those alone. A plugin without an entry shows on every device', type: 'object',
      allowed: `{ "<folder name>": ["<device>"] } with "${OWN_BAR}" for this PC's own window or ids from devices.list, null as a plugin's value (every device again), or {} (every plugin on every device)`, default: {},
      schema: { maxProperties: PLUGIN_LIST_MAX, additionalProperties: { anyOf: [{ type: 'array', maxItems: PLUGIN_BARS_MAX, items: { type: 'string', minLength: 1, maxLength: PLUGIN_DEVICE_MAX } }, { type: 'null' }] } } },
  ] },
  { key: 'devices', title: 'Linked PCs', keys: [
    choice('peer', 'Where this PC listens for linked PCs: lan = every network, tailscale = the tailnet only, off = never', ['lan', 'tailscale', 'off'], 'lan'),
    int('peerPort', 'Port for linked PCs (with a router forward of it, PCs connect directly over the internet)', 0, 65535, 47812, '0 = any free port'),
    flag('findable', 'Other PCs may find this PC and ask to connect (you accept each)', true),
    text('relay', 'Meeting server where devices in other networks find each other by their codes (it only passes addresses)', '"wss://host", or "" (off); null = Autark\'s own', { default: DEFAULT_RELAY }),
    flag('rtc', 'Allow direct WebRTC connections when no saved address works. There is no server tunnel if devices cannot connect directly.', true),
    { key: 'stun', about: 'STUN servers this PC asks for its public address for WebRTC between PCs', type: 'array', allowed: 'up to 4 "stun:host:port" addresses; [] = none (then direct only on the same network or tailnet)', default: DEFAULT_STUN, schema: { maxItems: 4, items: { type: 'string', pattern: PATTERNS.stun } } },
    flag('meetingRelay', 'This PC may pass sealed data on between two devices of its company, or a meeting\'s guests, whose networks do not let them reach each other: links, sound and pictures (encrypted between them; its port is open while Autark runs, only if the router and the firewall let it, and whoever it passes on for, guests too, can see this PC\'s internet address)', true),
    flag('wakeHelper', 'Wake while closed: while the app is closed a small helper waits, so Start on your phone or another PC and scheduled work start it again', true),
  ] },
  { key: 'pwa', title: 'Browsers on this network or the tailnet (phones connect directly; knowledge.open devices/phone-app)', keys: [
    choice('bind', 'Who reaches it: localhost = this PC only, lan = the same network, tailscale = your tailnet', ['localhost', 'lan', 'tailscale'], 'localhost'),
  ] },
  { key: 'lifecycle', title: 'Data retention', optional: true, keys: [
    { key: 'retention', about: 'How long derived data is kept', type: 'object', keys: [
      int('traceDays', 'Days the steps of finished runs are kept. While the database uses more than 1 GB the oldest go sooner, from 7 days on, and over 2 GB from 3 days on. Answers, results and costs stay, as do the latest 60 main turns per agent and the work of open groups, however old', 0, MAX_RETENTION_DAYS, DEFAULT_RETENTION.traceDays, '0 = keep everything, whatever the size'),
    ] },
  ] },
  { key: 'feedback', title: 'Feedback reports', keys: [
    flag('receive', 'Only for a company whose secrets hold the feedback-service-account key: it fetches new reports and makes each a task. Off: it fetches and deletes none, the key stays', true),
  ] },
  SECURITY_SECTION, // owner 19.11.2026: Trust AI mode or Secure mode (security-keys.ts)
  { key: 'library', title: 'Public skill library', keys: [ // 04.12.2026: no server of ours – an index on GitHub (runtime/library/hub.ts)
    flag('publish', 'Skills and notes worth sharing go to the public library (free for everyone, no sign-in), after the checks find nothing internal or secret', true),
  ] },
  // KI-Texte 02.12.2026: how the AI works (Settings › AI); the texts themselves are files (prompts/ beside this file).
  // CEO 14.12.2026: English only – no team-language choice any more.
  { key: 'ai', title: 'How the AI works', optional: true, keys: [
    // 16.12.2026 (research: cost while it runs): past it the task brake pauses a task with one question (tasks/ownership.ts spentCheck)
    int('taskSpendUsd', 'USD one task may use – its own turns and its split parts, plan turns at list price – before Autark pauses it and asks; 0 = no limit', 0, 10000, 0),
  ] },
  CALLS_SECTION, // Calls rebuilt 07.12.2026: ringing, the Audio Port (call-keys.ts)
  MOONWALK_SECTION,
  { key: 'pointer', title: 'Pointer – how fast the agents move the mouse in your style', optional: true, keys: [
    num('pace', "Speed of the agents' pointer: 1 = as fast as the recorded hand, 0.5 = twice as fast; every way has its own default (side browser and own browser 1, computer use 0.5)", PACE_MIN, PACE_MAX, "null = each way's default"),
  ] },
  { key: 'meetings', title: 'Meetings – your own addresses on other platforms (Settings › Meetings)', optional: true, keys: [
    { key: 'addresses', about: 'Your own meeting links or IDs (Teams, Zoom, Google Meet or any other name); agents read them with calendar.list. No passwords here', type: 'array',
      allowed: `a list of up to ${MEETING_ADDRESS_LIMITS.entries} { "name", "address" } entries, each name once`,
      schema: { maxItems: MEETING_ADDRESS_LIMITS.entries, items: { type: 'object', additionalProperties: false, required: ['name', 'address'], properties: {
        name: { type: 'string', minLength: 1, maxLength: MEETING_ADDRESS_LIMITS.name }, address: { type: 'string', minLength: 1, maxLength: MEETING_ADDRESS_LIMITS.address } } } } },
  ] },
  { key: 'onboarding', title: 'First run', keys: [
    flag('completed', 'Whether the first run is finished', false),
    { key: 'deviceSetup', about: 'This company started with the Trust AI device question; show it until there is a personal device note', type: 'boolean', options: [true, false] },
    choice('step', 'The first-run card on screen (done = finished)', ONBOARDING_STEPS, 'tour'),
  ] },
];

const BY_SECTION: ReadonlyMap<string, SectionDef> = new Map(SECTIONS.map((section) => [section.key, section]));

/** The section `name` (undefined: no such section). */
export const sectionDef = (name: string): SectionDef | undefined => BY_SECTION.get(name);

/** The key at 'section.key' or 'section.key.inner' (undefined: none). */
export function keyDef(path: string): KeyDef | undefined {
  const [section, ...parts] = path.split('.');
  let keys = sectionDef(section)?.keys;
  let found: KeyDef | undefined;
  for (const part of parts) {
    found = keys?.find((def) => def.key === part);
    keys = found?.keys;
  }
  return found;
}

/** The fixed choices of 'section.key' (validate.ts). */
export const optionsOf = (path: string): readonly Literal[] => keyDef(path)?.options ?? [];

/** The range of the integer 'section.key' (validate.ts). */
export function rangeOf(path: string): [number, number] {
  const def = keyDef(path);
  return [def?.min ?? 0, def?.max ?? 0];
}

/** The default of `def` (undefined: not set). */
export function defaultOf(def: KeyDef, pc: PcDefaults): unknown {
  const value = typeof def.default === 'function' ? (def.default as (pc: PcDefaults) => unknown)(pc) : def.default;
  return value === undefined ? undefined : structuredClone(value);
}

// ---------------------------------------------------------------- reading the text

/** The file's sections, or why the whole file cannot be used. */
export function parseText(text: string): { data?: Plain; whole?: string } {
  let data: unknown;
  try {
    const json = stripJsonc(text);
    data = json.trim() ? JSON.parse(json) : undefined; // blank is an interrupted save, not a reset: that is an explicit {}
  } catch { return { whole: 'settings.json is not valid JSON' }; }
  return isPlain(data) ? { data } : { whole: data === undefined ? 'settings.json is empty' : 'settings.json is not a JSON object' };
}
