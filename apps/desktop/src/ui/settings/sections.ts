// The Settings pages: ids (used in #/settings/<id>, lib/router.ts holds the same list), titles, icons, the search keywords
// of every row inside (so the nav search finds each setting), the methods a page needs to be useful on this connection
// (a phone lists only the pages it may use; rows inside gate themselves) and the file behind the page (its header's one
// way to open it: settings.json, a folder of the data folder, connectors/mcp.json – "nicht irgendwo versteckt im PC").
// F20 (16.11.2026): the search also matches what a page holds right now (settings-words.ts), so a secret's or an app's name
// finds its page. CEO 17.12.2026: three groups – this device, this user, this company (SCOPES); the nav shows them in order,
// and a page's rows fit its group as shared/model/settings-scope.ts says. 18.12.2026: About belongs to none and stands last.
// Owns: page order, groups, searchable vocabulary, the gates and the file names. Never: renders or holds values, or loads a list.

import type { MethodName } from '../../shared/api/methods.ts';
import type { IconName } from '../lib/icons.tsx';
import { DEFAULT_SETTINGS_PAGE, type SettingsPage } from '../lib/router.ts';
import { iosStoreTextOnly } from '../lib/store-text-only.ts';

/** Whose settings a page holds: this device's (also what a company keeps for this PC alone, such as its security mode), the person's, or the company's (agents, AI, library). */
export type SettingsScope = 'device' | 'user' | 'company';
export const SCOPES: ReadonlyArray<{ id: SettingsScope; title: string }> = [
  { id: 'device', title: 'This device' }, { id: 'user', title: 'This user' }, { id: 'company', title: 'This company' },
];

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

export const SECTIONS: readonly SectionInfo[] = [
  // This device
  { id: 'general', title: 'General', icon: 'gear-six', scope: 'device', file: SETTINGS_FILE, requires: ['settings.update'], keywords: [
    'appearance', 'text size', 'labels', 'tray', 'close', 'login', 'startup', 'start with windows', 'phone audio', 'hey autark', 'wake word',
    'behavior', 'keep running', 'screen', 'keep awake', 'sleep', 'broker', 'desktop broker', 'lock screen', 'while an agent uses this pc', 'watch',
    'audio port', 'connect other apps', 'speech models', 'remove model', 'parakeet', 'canary', 'fastconformer',
  ] },
  // Owner 19.11.2026: the security mode – Trust AI or Secure – its switches and agreements, calls from other PCs, who uses this PC.
  { id: 'security', title: 'Security', icon: 'shield', scope: 'device', file: SETTINGS_FILE, requires: ['settings.update'], keywords: [
    'security', 'trust ai', 'trust', 'secure', 'secure mode', 'mode', 'access', 'full access', 'careful', 'permissions', 'sandbox',
    'folders', 'files', 'commands', 'computer use', 'apps', 'phone', 'money', 'spending', 'publish', 'messages', 'accounts',
    'agreements', 'requests', 'approve', 'robot', 'captcha', 'not a robot', 'every agent', 'all agents', 'calls', 'other pcs',
    'who uses this pc', 'shared pc', 'team pc', 'history', 'changes', 'agents may work on this device', 'agents off', // 02.12.2026: pcUse row, Changes group
  ] },
  { id: 'devices', title: 'Devices', icon: 'monitor', scope: 'device', file: SETTINGS_FILE, requires: [], keywords: [
    'this pc', 'company id', 'my id', 'join', 'join requests', 'connect', 'connect a pc', 'connect a phone',
    'devices', 'pairing', 'code', 'qr', 'scan', 'phone', 'pwa', 'web app', 'remove a device', 'agents off', 'wake',
    'device name', 'add a colleague',
  ] },
  // This user
  { id: 'profile', title: 'Profile', icon: 'user', scope: 'user', file: SETTINGS_FILE, requires: ['settings.update'], keywords: [
    'profile', 'name', 'your name', 'photo', 'picture', 'avatar', 'theme', 'dark', 'light', 'enter sends', 'send', 'sound', 'notifications',
    'count my use', 'usage', 'anonymous',
  ] },
  { id: 'calendar', title: 'Calendar', icon: 'calendar-blank', scope: 'user', file: SETTINGS_FILE, requires: ['calendar.sources'], keywords: [
    'calendar', 'calendars', 'connect a calendar', 'google', 'google calendar', 'ics', 'ical', 'subscribe', 'sync', 'reconnect', 'tasks', 'working hours',
    'work start', 'work end', 'client id', 'client secret', 'own google app',
  ] },
  { id: 'meetings', title: 'Meetings', icon: 'video-camera', scope: 'user', file: SETTINGS_FILE, requires: ['settings.update'], keywords: [
    'meetings', 'meeting', 'teams', 'zoom', 'google meet', 'webex', 'address', 'meeting id', 'meeting link', 'guest', 'guest link', 'invite', 'without app',
  ] },
  { id: 'feedback', title: 'Feedback', icon: 'megaphone', scope: 'user', file: SETTINGS_FILE, requires: [], keywords: [
    'feedback', 'report', 'bug', 'idea',
  ] },
  // This company
  { id: 'team', title: 'Team', icon: 'users-three', scope: 'company', file: SETTINGS_FILE, requires: [], keywords: ['team', 'people', 'agents'] },
  // Listed everywhere (B-078: it holds the former Voice page); its providers show where accounts.detect is allowed.
  { id: 'models', title: 'Models', icon: 'plugs', scope: 'company', file: SETTINGS_FILE, requires: [], keywords: [
    'codex', 'claude', 'plan', 'account', 'provider', 'login', 'sign in', 'api key', 'openai', 'anthropic', 'openrouter', 'gemini', 'google plan', 'antigravity', 'google account', 'deepinfra', 'mistral',
    'ollama', 'lm studio', 'llama.cpp', 'local server', 'install', 'limits', 'usage', 'quota', 'cost', 'kimi', 'grok', 'xai', 'supergrok', 'copilot', 'reset', 'base url', 'endpoint', 'compatible',
    'this pc', 'groq', 'elevenlabs', 'fal', 'key variable',
    // 15.12.2026 (spec A): the tiles, the use rows and the abilities
    'add connection', 'decision models', 'work and decisions', 'decisions', 'work model', 'calling', 'capabilities', 'images', 'music', 'video', 'sound effects', 'voiceovers',
    'speech to text', 'text to speech', 'see images', 'use websites', 'details', 'environment variable', 'rename', 'plan credits', 'share with team', 'extra usage',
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
  { id: 'about', title: 'About', icon: 'info', file: SETTINGS_FILE, requires: [], keywords: [
    'version', 'update', 'download', 'restart', 'backup', 'back up to', 'restore', 'data folder', 'autark folder', 'settings.json', 'export', 'chats', 'chat export',
  ] },
];

/** The page of `id`, the first page for anything else. */
export function sectionById(id: string | undefined): SectionInfo {
  return SECTIONS.find((section) => section.id === (id ?? DEFAULT_SETTINGS_PAGE)) ?? SECTIONS[0];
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

/** A page this session may use; the iPhone Store build has no Feedback page (it sends no feedback). */
function shown(section: SectionInfo, can: (method: MethodName) => boolean): boolean {
  return section.requires.every(can) && !(section.id === 'feedback' && iosStoreTextOnly());
}

/** The pages this session may use, in order. */
export function visibleSections(can: (method: MethodName) => boolean): SectionInfo[] {
  return SECTIONS.filter((section) => shown(section, can));
}

/** The page #/settings/<id> shows on this connection: itself where the session may use it, else the first it may. */
export function resolveVisibleSection(id: string | undefined, can: (method: MethodName) => boolean): SectionInfo {
  const wanted = sectionById(id);
  return shown(wanted, can) ? wanted : visibleSections(can)[0] ?? wanted;
}
