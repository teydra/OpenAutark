// The Settings pages: ids (used in #/settings/<id>, lib/router.ts holds the same list), titles, icons, the search keywords
// of every row inside (so the nav search finds each setting), the methods a page needs to be useful on this connection
// (a phone lists only the pages it may use; rows inside gate themselves) and the file behind the page (its header's one
// way to open it: settings.json, a folder of the data folder, connectors/mcp.json – "nicht irgendwo versteckt im PC").
// F20 (16.11.2026): the search also matches what a page holds right now (settings-words.ts), so a secret's or an app's name
// finds its page. CEO 17.12.2026: three groups – this device, this user, this company (settingsGroups); the nav shows them in
// order, and a page's rows fit its group as shared/model/settings-scope.ts says. 18.12.2026: About belongs to none and stands
// last. 19.12.2026 (CEO: no Windows setting as the phone's own): on a phone or in a browser the PC's pages stand in a group of
// their own, "Your PC"; in the PC's window that PC is this device, and the page "PC settings" is part of General (place.ts).
// Owns: page order, groups, searchable vocabulary, the gates and the file names. Never: renders or holds values, or loads a list.

import type { MethodName } from '../../shared/api/methods.ts';
import type { IconName } from '../lib/icons.tsx';
import { DEFAULT_SETTINGS_PAGE, type SettingsPage } from '../lib/router.ts';
import { hereTitle, PLACE, pcTitle, type SettingsPlace } from './place.ts';

/**
 * Whose settings a page holds: the device's it is opened on, the PC's (also what a company keeps for that PC alone, such as its
 * security mode), the person's, or the company's (agents, AI, library).
 */
export type SettingsScope = 'device' | 'pc' | 'user' | 'company';
/** The groups of the page list and their headings. In the PC's own window its pages are this device's. */
export function settingsGroups(place: SettingsPlace = PLACE): ReadonlyArray<{ id: SettingsScope; title: string }> {
  return [
    ...(place === 'pc' ? [{ id: 'device', title: 'This device' } as const] : [{ id: 'device', title: hereTitle() } as const, { id: 'pc', title: pcTitle() } as const]),
    { id: 'user', title: 'This user' }, { id: 'company', title: 'This company' },
  ];
}

export interface SectionInfo {
  id: SettingsPage;
  title: string;
  icon: IconName;
  /** Its group; none: About, the app itself. */
  scope?: SettingsScope;
  keywords: string[];
  /** Listed only where the session may call every one of these ([] = everywhere). */
  requires: readonly MethodName[];
  /** The file or folder behind the page, relative to the data folder (or the workspace), and how the header names it. */
  file: { path: string; label: string; base?: 'workspace' };
}

const SETTINGS_FILE = { path: 'settings.json', label: 'Open settings.json' };

const APPEARANCE_WORDS = ['appearance', 'text size', 'labels'];

/** Every page, as a phone or a browser lists them; pagesAt() has the PC window's. */
export const SECTIONS: readonly SectionInfo[] = [
  // This phone or browser
  { id: 'general', title: 'General', icon: 'gear-six', scope: 'device', file: SETTINGS_FILE, requires: ['settings.update'], keywords: [...APPEARANCE_WORDS, 'phone audio', 'hey autark', 'wake word'] },
  // The PC
  { id: 'pc', title: 'PC settings', icon: 'app-window', scope: 'pc', file: SETTINGS_FILE, requires: ['settings.update'], keywords: [
    'tray', 'close', 'login', 'startup', 'start with windows', 'behavior', 'keep running', 'screen', 'keep awake', 'sleep', 'broker', 'desktop broker',
    'lock screen', 'while an agent uses this pc', 'your pc', 'watch', 'audio port', 'connect other apps', 'speech models', 'remove model', 'parakeet', 'canary', 'fastconformer',
  ] },
  // Owner 19.11.2026: the security mode – Trust AI or Secure – its switches and agreements, calls from other PCs, who uses this PC.
  { id: 'security', title: 'Security', icon: 'shield', scope: 'pc', file: SETTINGS_FILE, requires: ['settings.update'], keywords: [
    'security', 'trust ai', 'trust', 'secure', 'secure mode', 'mode', 'access', 'full access', 'careful', 'permissions', 'sandbox',
    'folders', 'files', 'commands', 'computer use', 'apps', 'phone', 'money', 'spending', 'publish', 'messages', 'accounts',
    'agreements', 'requests', 'approve', 'robot', 'captcha', 'not a robot', 'every agent', 'all agents', 'calls', 'other pcs',
    'who uses this pc', 'shared pc', 'team pc', 'history', 'changes', 'agents may work on this device', 'your pc', 'agents off', // 02.12.2026: pcUse row, Changes group
  ] },
  // This phone, browser or PC
  { id: 'devices', title: 'Devices', icon: 'monitor', scope: 'device', file: SETTINGS_FILE, requires: [], keywords: [
    'this pc', 'company id', 'my id', 'join', 'join requests', 'connect', 'connect a pc', 'connect a phone',
    'devices', 'pairing', 'code', 'qr', 'scan', 'phone', 'pwa', 'web app', 'remove a device', 'agents off', 'wake',
    'device name', 'add a colleague',
  ] },
  // This user
  { id: 'profile', title: 'Profile', icon: 'user', scope: 'user', file: SETTINGS_FILE, requires: ['settings.update'], keywords: [
    'profile', 'name', 'your name', 'photo', 'picture', 'avatar', 'theme', 'dark', 'light', 'enter sends', 'send', 'sound', 'notifications',
    'ringtone', 'ring tone', 'ring', 'count my use', 'usage', 'anonymous',
  ] },
  { id: 'calendar', title: 'Calendar', icon: 'calendar-blank', scope: 'user', file: SETTINGS_FILE, requires: ['calendar.sources'], keywords: [
    'calendar', 'calendars', 'connect a calendar', 'google', 'google calendar', 'ics', 'ical', 'subscribe', 'sync', 'reconnect', 'tasks', 'working hours',
    'work start', 'work end', 'client id', 'client secret', 'own google app',
  ] },
  { id: 'meetings', title: 'Meetings', icon: 'video-camera', scope: 'user', file: SETTINGS_FILE, requires: ['settings.update'], keywords: [
    'meetings', 'meeting', 'teams', 'zoom', 'google meet', 'webex', 'address', 'meeting id', 'meeting link', 'guest', 'guest link', 'invite', 'without app',
  ] },
  // This company
  { id: 'team', title: 'Team', icon: 'users-three', scope: 'company', file: SETTINGS_FILE, requires: [], keywords: ['team', 'people', 'agents'] },
  // Listed everywhere (B-078: it holds the former Voice page); its providers show where accounts.detect is allowed.
  { id: 'models', title: 'Models', icon: 'plugs', scope: 'company', file: SETTINGS_FILE, requires: [], keywords: [
    'codex', 'claude', 'plan', 'account', 'provider', 'login', 'sign in', 'api key', 'openai', 'anthropic', 'openrouter', 'gemini', 'google plan', 'antigravity', 'google account', 'deepinfra', 'mistral',
    'ollama', 'lm studio', 'llama.cpp', 'local server', 'install', 'limits', 'usage', 'quota', 'cost', 'kimi', 'grok', 'xai', 'supergrok', 'copilot', 'reset', 'base url', 'endpoint', 'compatible',
    'this pc', 'groq', 'elevenlabs', 'fal', 'key variable',
    // 15.12.2026 (spec A): the tiles, the use rows and the abilities
    'add connection', 'calling', 'capabilities', 'images', 'music', 'video', 'sound effects', 'voiceovers',
    'speech to text', 'text to speech', 'hearing', 'speaking', 'sounds', 'see images', 'use websites', 'details', 'environment variable', 'rename', 'plan credits', 'share with team', 'extra usage',
    // B-078: the Voice page joined Models
    'voice', 'call', 'calls', 'voice for calls', 'live voice', 'chatgpt plan', 'realtime', 'dictation', 'dictate', 'microphone', 'speech model',
    'reading voice', 'read aloud', 'learned words', 'word list', 'vocabulary',
  ] },
  { id: 'skills', title: 'Skills & memory', icon: 'folder', scope: 'company', file: { path: 'skills', label: 'Open the skills folder', base: 'workspace' }, requires: ['skills.list'], keywords: [
    'skills', 'skill', 'new skill', 'descriptions', 'memory', 'memories', 'knowledge', 'library', 'public library', 'share', 'open folder', 'modes', 'mode',
  ] },
  { id: 'secrets', title: 'Secrets', icon: 'key', scope: 'company', file: { path: 'secrets', label: 'Open the secrets folder' }, requires: ['secrets.list'], keywords: [
    'secrets', 'password', 'passwords', 'api keys', 'tokens', 'cards', 'payment card', 'vault', 'catalog', 'logins', '2fa', 'import passwords', 'handle', '.env', 'env file', 'import keys',
  ] },
  { id: 'apps', title: 'Apps', icon: 'squares-four', scope: 'company', file: { path: 'connectors/mcp.json', label: 'Open mcp.json' }, requires: ['apps.list'], keywords: [
    'apps', 'connected apps', 'connections', 'integrations', 'mcp', 'mcp servers', 'notion', 'linear', 'github', 'zapier', 'mail', 'mailbox', 'email', 'reconnect', 'sign in', 'tools', 'add by address', 'token', 'test',
  ] },
  { id: 'about', title: 'About', icon: 'info', file: SETTINGS_FILE, requires: [], keywords: ['beta',
    'version', 'update', 'download', 'restart', 'backup', 'back up to', 'restore', 'data folder', 'autark folder', 'settings.json', 'export', 'chats', 'chat export',
  ] },
];

const PC_PAGE = SECTIONS.find((section) => section.id === 'pc')!;
/** The PC's own window: what is the PC's is this device's, and General holds the rows of "PC settings". */
const PC_WINDOW: readonly SectionInfo[] = SECTIONS.filter((section) => section !== PC_PAGE).map((section) => ({
  ...section,
  ...(section.scope === 'pc' ? { scope: 'device' as const } : {}),
  ...(section.id === 'general' ? { keywords: [...APPEARANCE_WORDS, ...PC_PAGE.keywords] } : {}),
}));

/** The pages Settings has where it is open (place.ts), in order. */
export function pagesAt(place: SettingsPlace = PLACE): readonly SectionInfo[] {
  return place === 'pc' ? PC_WINDOW : SECTIONS;
}

/** F20: what a page holds right now, as one lower-case text per page (settings-words.ts: names of its secrets, apps, skills …). */
export type PageWords = Partial<Readonly<Record<SettingsPage, string>>>;

/**
 * Pages matching a search text, among `sections`: every word is in the page's title, its keywords or (F20) what it holds
 * (`words` – a secret's, app's, skill's, account's or device's name).
 */
export function searchSections(text: string, sections: readonly SectionInfo[] = SECTIONS, words: PageWords = {}): SectionInfo[] {
  const asked = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!asked.length) return [...sections];
  return sections.filter((section) => {
    const haystack = `${section.title} ${section.keywords.join(' ')} ${words[section.id] ?? ''}`.toLowerCase();
    return asked.every((word) => haystack.includes(word));
  });
}

/** A page this session may use. */
function shown(section: SectionInfo, can: (method: MethodName) => boolean): boolean {
  return section.requires.every(can);
}

/** The pages this session may use, in order. */
export function visibleSections(can: (method: MethodName) => boolean, place: SettingsPlace = PLACE): SectionInfo[] {
  return pagesAt(place).filter((section) => shown(section, can));
}

/** The page #/settings/<id> shows on this connection: itself where the session may use it, else the first it may. */
export function resolveVisibleSection(id: string | undefined, can: (method: MethodName) => boolean, place: SettingsPlace = PLACE): SectionInfo {
  const pages = pagesAt(place);
  const wanted = pages.find((section) => section.id === (id ?? DEFAULT_SETTINGS_PAGE)) ?? pages[0]!; // 'pc' in the PC's window: General, which holds it
  return shown(wanted, can) ? wanted : visibleSections(can, place)[0] ?? wanted;
}
