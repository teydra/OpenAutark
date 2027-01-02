// The Settings pages as the list shows them: what a page is (id, title, group, the file behind it that its header opens –
// "nicht irgendwo versteckt im PC") comes from shared/model/settings-pages.ts, the same place the AI's settings tools read;
// here stand the icons, the search keywords of every row inside (so the nav search finds each setting) and the methods a page
// needs to be useful on this connection (a phone lists only the pages it may use; rows inside gate themselves).
// F20 (16.11.2026): the search also matches what a page holds right now (settings-words.ts), so a secret's or an app's name
// finds its page. CEO 30.12.2026: this user, this company, devices (settingsGroups) – the list of all devices, then the one in
// front of you; a page's rows fit its group as shared/model/settings-scope.ts says. 18.12.2026: About belongs
// to none and stands last. 19.12.2026 (CEO: no Windows setting as the phone's own): on a phone or in a browser the PC's pages
// stand under "Your PC"; in the PC's window that PC is this device, and the page "PC settings" is part of General (place.ts).
// Owns: the groups' headings, searchable vocabulary, icons and the gates. Never: renders or holds values, or loads a list.

import type { MethodName } from '../../shared/api/methods.ts';
import { PAGE_INFO, type SettingsPageInfo, type SettingsScope } from '../../shared/model/settings-pages.ts';
import type { IconName } from '../lib/icons.tsx';
import { DEFAULT_SETTINGS_PAGE, type SettingsPage } from '../lib/router.ts';
import { inHome } from '../onboarding/home.ts';
import { hereTitle, PLACE, pcTitle, type SettingsPlace } from './place.ts';

/** The groups of the page list and their headings. In the PC's own window its pages are this device's. */
export function settingsGroups(place: SettingsPlace = PLACE): ReadonlyArray<{ id: SettingsScope; title: string }> {
  return [
    { id: 'user', title: 'This user' }, { id: 'company', title: 'This company' }, { id: 'devices', title: 'Devices' },
    ...(place === 'pc' ? [] : [{ id: 'device', title: hereTitle() } as const]),
    { id: place === 'pc' ? 'device' : 'pc', title: pcTitle(undefined, place) },
  ];
}

export interface SectionInfo {
  id: SettingsPage;
  title: string;
  /** Its name in the list, where its heading already says the title. */
  listed?: string;
  icon: IconName;
  /** Its group; none: About, the app itself. */
  scope?: SettingsScope;
  keywords: string[];
  /** Listed only where the session may call every one of these ([] = everywhere). */
  requires: readonly MethodName[];
  /** The file or folder behind the page, relative to the data folder (or the workspace), and how the header names it. */
  file: SettingsPageInfo['file'];
}

/** What the search finds "Add a person" on Team by (team/TeamNav.tsx keeps that row for them). */
const ADD_PERSON_WORDS = ['company id', 'add a person', 'new person', 'add a colleague', 'qr'];
export const asksToAddPerson = (text: string): boolean => text.toLowerCase().split(/\s+/).filter(Boolean).every((word) => ADD_PERSON_WORDS.some((words) => words.includes(word)));
/** What the search finds "Agents on this phone" by, the list's own entry for the first rows of the devices page (SettingsNav.tsx). */
const AGENTS_HERE_WORDS = 'agents may work on this phone, phone use, autark control, use its screen and apps';
export const asksForAgentsHere = (text: string): boolean => text.toLowerCase().split(/\s+/).filter(Boolean).every((word) => AGENTS_HERE_WORDS.includes(word));
const APPEARANCE_WORDS = ['appearance', 'text size', 'labels'];

/** Icon, gates and search words of every page; what it is and holds says shared/model/settings-pages.ts. */
const ROWS: ReadonlyArray<Pick<SectionInfo, 'id' | 'listed' | 'icon' | 'requires' | 'keywords'>> = [
  // This user
  { id: 'preferences', icon: 'user', requires: ['settings.update'], keywords: [
    'theme', 'dark', 'light', 'enter sends', 'send', 'sound', 'notifications', 'ringtone', 'ring tone', 'ring',
    'notify me', 'push', 'replies', 'finished work', 'quiet hours', 'do not disturb', 'night', 'mute',
  ] },
  { id: 'calendar', icon: 'calendar-blank', requires: ['calendar.sources'], keywords: [
    'calendar', 'calendars', 'connect a calendar', 'google', 'google calendar', 'ics', 'ical', 'subscribe', 'sync', 'reconnect', 'tasks', 'working hours',
    'work start', 'work end', 'client id', 'client secret', 'own google app',
  ] },
  { id: 'meetings', icon: 'video-camera', requires: ['settings.update'], keywords: [
    'meetings', 'meeting', 'teams', 'zoom', 'google meet', 'webex', 'address', 'meeting id', 'meeting link', 'guest', 'guest link', 'invite', 'without app',
    'calls from your phone', 'whatsapp', 'full access', 'second screen', 'notification access',
  ] },
  // This company
  { id: 'team', icon: 'users-three', requires: [], keywords: ['team', 'people', 'agents', ...ADD_PERSON_WORDS] },
  // Listed everywhere (B-078: it holds the former Voice page); its providers show where accounts.detect is allowed.
  { id: 'models', icon: 'plugs', requires: [], keywords: [
    'codex', 'claude', 'plan', 'account', 'provider', 'login', 'sign in', 'api key', 'openai', 'anthropic', 'openrouter', 'gemini', 'google plan', 'antigravity', 'google account', 'deepinfra', 'mistral',
    'ollama', 'lm studio', 'llama.cpp', 'local server', 'install', 'limits', 'usage', 'quota', 'cost', 'kimi', 'grok', 'xai', 'supergrok', 'copilot', 'reset', 'base url', 'endpoint', 'compatible',
    'this pc', 'groq', 'elevenlabs', 'fal', 'deepgram', 'key variable',
    // 15.12.2026 (spec A): the tiles, the use rows and the abilities
    'add connection', 'calling', 'capabilities', 'images', 'music', 'video', 'sound effects', 'voiceovers',
    'speech to text', 'text to speech', 'hearing', 'speaking', 'sounds', 'see images', 'use websites', 'details', 'environment variable', 'rename', 'plan credits', 'share with team', 'extra usage',
    // B-078: the Voice page joined Models
    'voice', 'call', 'calls', 'voice for calls', 'live voice', 'chatgpt plan', 'realtime', 'dictation', 'dictate', 'microphone', 'speech model',
    'reading voice', 'read aloud', 'learned words', 'word list', 'vocabulary',
    'money', 'spending', 'spent', 'purchases', 'bought', 'subscriptions', 'budget', 'limit per task', 'spending limit',
    'moonwalk', 'fast presses', 'api credit', // 30.12.2026: the Moonwalk page went, its model stands here
  ] },
  { id: 'skills', icon: 'folder', requires: ['skills.list'], keywords: [
    'skills', 'skill', 'new skill', 'descriptions', 'memory', 'memories', 'knowledge', 'library', 'public library', 'share', 'open folder', 'modes', 'mode',
  ] },
  { id: 'secrets', icon: 'key', requires: ['secrets.list'], keywords: [
    'secrets', 'password', 'passwords', 'api keys', 'tokens', 'cards', 'payment card', 'vault', 'catalog', 'logins', '2fa', 'import passwords', 'handle', '.env', 'env file', 'import keys',
  ] },
  { id: 'apps', icon: 'squares-four', requires: ['apps.list'], keywords: [
    'apps', 'connected apps', 'connections', 'integrations', 'mcp', 'mcp servers', 'notion', 'linear', 'github', 'zapier', 'mail', 'mailbox', 'email', 'reconnect', 'sign in', 'tools', 'add by address', 'token', 'test',
  ] },
  { id: 'plugins', icon: 'plus', requires: ['plugins.list'], keywords: [
    'plugins', 'plugin', 'dashboard', 'dashboards', 'extension', 'extensions', 'add-on', 'widget', 'discover', 'store', 'install', 'download', 'find', 'stars', 'new version', 'own page', 'import', 'pause', 'build', 'folder', 'plus icon', 'tools for agents', 'code',
  ] },
  // All devices
  { id: 'devices', listed: 'All devices', icon: 'monitor', requires: [], keywords: [
    'this pc', 'join', 'join requests', 'connect', 'connect a pc', 'connect a phone',
    'devices', 'pairing', 'code', 'qr', 'scan', 'phone', 'pwa', 'web app', 'remove a device', 'agents off', 'wake',
    'device name', 'agents may work on this phone', 'phone use', 'autark control', 'use its screen and apps', 'code from agents', 'run agents on this phone', 'use this phone as a pc', 'cloud machine', 'cloud', 'linux', 'vm', 'server',
  ] },
  // This phone or browser
  // General needs no right (review of PR 834): away from the PC it holds only what the screen keeps for itself, so a colleague's or a plain-LAN phone sets its own text size too.
  { id: 'general', icon: 'gear-six', requires: [], keywords: [...APPEARANCE_WORDS, 'phone audio', 'hey autark', 'floating bubble'] },
  // The PC
  { id: 'pc', icon: 'app-window', requires: ['settings.update'], keywords: [
    'hey autark', 'tray', 'close', 'login', 'startup', 'start with windows', 'behavior', 'keep running', 'screen', 'keep awake', 'sleep', 'broker', 'desktop broker', 'mac', 'macos', 'accessibility', 'full disk access', 'screen recording', 'permission',
    'lock screen', 'while an agent uses this pc', 'your pc', 'watch', 'audio port', 'connect other apps', 'speech models', 'remove model', 'parakeet', 'canary', 'fastconformer',
  ] },
  // Owner 19.11.2026: the security mode – Trust AI or Secure – its switches and agreements, calls from other PCs, who uses this PC.
  { id: 'security', icon: 'shield', requires: ['settings.update'], keywords: [
    'security', 'trust ai', 'trust', 'secure', 'secure mode', 'mode', 'access', 'full access', 'careful', 'permissions', 'sandbox',
    'folders', 'files', 'commands', 'computer use', 'apps', 'phone', 'money', 'spending', 'publish', 'messages', 'accounts',
    'agreements', 'requests', 'approve', 'robot', 'captcha', 'not a robot', 'every agent', 'all agents', 'calls', 'other pcs',
    'who uses which devices', 'device use', 'your devices', 'for you', 'for the whole company', 'company note', 'rules for everyone', 'who uses this pc', 'shared pc', 'team pc', 'history', 'changes', 'agents may work on this device', 'your pc', 'agents off', // 02.12.2026: pcUse row, Changes group
  ] },
  { id: 'about', icon: 'info', requires: [], keywords: ['beta',
    'version', 'update', 'download', 'restart', 'backup', 'back up to', 'restore', 'data folder', 'autark folder', 'settings.json', 'export', 'chats', 'chat export', 'history', "agents' steps", 'keep', 'delete old', 'retention',
  ] },
];

/** Every page, as a phone or a browser lists them; pagesAt() has the PC window's. */
export const SECTIONS: readonly SectionInfo[] = ROWS.map((row) => {
  const { title, scope, file } = PAGE_INFO[row.id];
  return { ...row, title, ...(scope ? { scope } : {}), file };
});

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

/** What there is to set without a company. */
const HOME_PAGES: ReadonlySet<SettingsPage> = new Set<SettingsPage>(['preferences', 'general', 'about']);

/** A page this session may use. */
function shown(section: SectionInfo, can: (method: MethodName) => boolean): boolean {
  return section.requires.every(can) && (HOME_PAGES.has(section.id) || !inHome());
}

/** The pages this session may use, in order. */
export function visibleSections(can: (method: MethodName) => boolean, place: SettingsPlace = PLACE): SectionInfo[] {
  return pagesAt(place).filter((section) => shown(section, can));
}

/** The page #/settings/<id> shows on this connection: itself where the session may use it, else General, which everybody may (in the PC's window it holds 'pc'). */
export function resolveVisibleSection(id: string | undefined, can: (method: MethodName) => boolean, place: SettingsPlace = PLACE): SectionInfo {
  const pages = visibleSections(can, place);
  return pages.find((section) => section.id === (id ?? DEFAULT_SETTINGS_PAGE)) ?? pages.find((section) => section.id === 'general')!;
}
