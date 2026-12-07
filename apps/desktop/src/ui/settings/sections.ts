// The Settings pages: ids (used in #/settings/<id>, lib/router.ts holds the same list), titles, icons, the search keywords
// of every row inside (so the nav search finds each setting), the methods a page needs to be useful on this connection
// (a phone lists only the pages it may use; rows inside gate themselves) and the file behind the page (its header's one
// way to open it: settings.json, a folder of the data folder, connectors/mcp.json – "nicht irgendwo versteckt im PC").
// F20 (16.11.2026): the search also matches what a page holds right now (settings-words.ts), so a secret's or an app's name
// finds its page.
// Owns: page order, searchable vocabulary, the gates and the file names. Never: renders or holds values, or loads a list.

import { t, textIn } from '../lib/i18n.ts';
import type { MethodName } from '../../shared/api/methods.ts';
import type { IconName } from '../lib/icons.tsx';
import { DEFAULT_SETTINGS_PAGE, type SettingsPage } from '../lib/router.ts';
import { iosStoreTextOnly } from '../lib/store-text-only.ts';

export interface SectionInfo {
  id: SettingsPage;
  title: string;
  icon: IconName;
  keywords: string[];
  /** Listed only where the session may call every one of these ([] = everywhere). */
  requires: readonly MethodName[];
  /** The file or folder behind the page, relative to the data folder (or the workspace), and how the header names it. */
  file: { path: string; label: string; base?: 'workspace' };
}

const SETTINGS_FILE = { path: 'settings.json', get label() { return t('section.openSettings'); } };

export const SECTIONS: readonly SectionInfo[] = [
  { id: 'general', get title() { return t('section.general'); }, icon: 'gear-six', file: SETTINGS_FILE, requires: ['settings.update'], keywords: [
    'profile', 'name', 'company', 'photo', 'appearance', 'theme', 'dark', 'light', 'language',
    'profil', 'name', 'organisation', 'foto', 'aussehen', 'farben', 'hell', 'dunkel', 'mitteilungen', 'ton', 'maus', 'schriftgröße', 'arbeitsspeicher',
    'enter sends', 'send', 'tray', 'close', 'login', 'startup', 'start with windows', 'notifications', 'sound', 'phone audio',
    'pointer', 'mouse', 'pointer speed', 'cursor speed', 'behavior', 'keep running', 'screen', 'keep awake', 'sleep', 'broker', 'desktop broker', 'lock screen',
    'companies', 'delete company', 'leave company', 'export company', 'import company', 'recycle bin', // 16.11.2026: CompaniesGroup.tsx
  ] },
  // Listed everywhere (B-078: it holds the former Voice page); its providers and uses show where accounts.detect is allowed.
  { id: 'models', get title() { return t('section.models'); }, icon: 'plugs', file: SETTINGS_FILE, requires: [], keywords: [
    'codex', 'claude', 'plan', 'account', 'provider', 'login', 'sign in', 'api key', 'openai', 'anthropic', 'openrouter', 'gemini', 'google plan', 'antigravity', 'google account', 'deepinfra', 'mistral',
    'ollama', 'lm studio', 'llama.cpp', 'local server', 'install', 'limits', 'usage', 'quota', 'cost', 'kimi', 'grok', 'xai', 'supergrok', 'copilot', 'reset', 'base url', 'endpoint', 'compatible',
    'work', 'decisions', 'decision model', 'embeddings', 'vector', 'speech to text', 'text to speech', 'images', 'video', 'music', 'sound effects', 'this pc', 'download model',
    'set up with ai', 'groq', 'elevenlabs', 'fal', 'best', 'balanced', 'cheaper', 'model choice', 'another account', 'key variable', 'environment variable', 'rename',
    // B-078: the Voice page joined Models
    'voice', 'call', 'realtime', 'dictation', 'dictate', 'microphone', 'speech model', 'parakeet', 'canary', 'fastconformer',
    'reading voice', 'read aloud', 'learned words', 'word list', 'vocabulary', 'speech models', 'remove model',
  ] },
  { id: 'calendar', get title() { return t('section.calendar'); }, icon: 'calendar-blank', file: SETTINGS_FILE, requires: ['calendar.sources'], keywords: [
    'calendar', 'calendars', 'connect a calendar', 'google', 'google calendar', 'ics', 'ical', 'subscribe', 'sync', 'reconnect', 'tasks', 'working hours',
    'work start', 'work end', 'client id', 'client secret', 'own google app',
  ] },
  // Owner 21.11.2026: every scheduled message and reminder in every chat – change, rewrite, delete, add (ScheduledPage.tsx).
  { id: 'scheduled', get title() { return t('section.scheduled'); }, icon: 'clock', file: SETTINGS_FILE, requires: ['schedules.list'], keywords: [
    'scheduled', 'schedule', 'schedules', 'scheduled messages', 'send later', 'later', 'repeat', 'repeating', 'recurring', 'once', 'automatic',
    'automatic messages', 'reminder', 'reminders', 'cron', 'every day', 'weekly', 'pause', 'resume', 'new message', 'timer',
    'set up by agents', 'agent schedules', 'agent reminders',
  ] },
  { id: 'secrets', get title() { return t('section.secrets'); }, icon: 'key', file: { path: 'secrets', get label() { return t('section.openSecrets'); } }, requires: ['secrets.list'], keywords: [
    'secrets', 'password', 'passwords', 'api keys', 'tokens', 'cards', 'payment card', 'vault', 'catalog', 'logins', '2fa', 'import passwords', 'handle', '.env', 'env file', 'import keys',
  ] },
  // Owner 19.11.2026: the company's security mode – Trust AI or Secure – its switches and agreements (SecurityPage.tsx).
  { id: 'security', get title() { return t('section.security'); }, icon: 'shield', file: SETTINGS_FILE, requires: ['settings.update'], keywords: [
    'security', 'trust ai', 'trust', 'secure', 'secure mode', 'mode', 'access', 'full access', 'careful', 'permissions', 'sandbox',
    'folders', 'files', 'commands', 'computer use', 'apps', 'phone', 'money', 'spending', 'publish', 'messages', 'accounts',
    'agreements', 'requests', 'approve', 'robot', 'captcha', 'not a robot', 'every agent', 'all agents', 'library',
    'who uses this pc', 'shared pc', 'team pc', 'history', 'changes', // 02.12.2026: pcUse row, Changes group (the usage count has no switch any more)
  ] },
  // KI-Texte 02.12.2026: how the AI works – the team's "How I work", the language, the updates of these texts (AiPage.tsx).
  { id: 'ai', get title() { return t('section.ai'); }, icon: 'sparkle', file: SETTINGS_FILE, requires: ['texts.company'], keywords: [
    'ai', 'prompt', 'system prompt', 'how i work', 'how the ai works', 'instructions', 'language', 'english', 'same language', 'agreement',
    'texts', 'standard', 'updates', 'github', 'check now', 'tasks from autark', 'team language',
  ] },
  { id: 'apps', get title() { return t('section.apps'); }, icon: 'squares-four', file: { path: 'connectors/mcp.json', get label() { return t('section.openApps'); } }, requires: ['apps.list'], keywords: [
    'apps', 'connected apps', 'connections', 'integrations', 'mcp', 'mcp servers', 'notion', 'linear', 'github', 'zapier', 'mail', 'mailbox', 'email', 'reconnect', 'sign in', 'tools', 'add by address', 'token', 'test',
  ] },
  { id: 'skills', get title() { return t('section.skills'); }, icon: 'folder', file: { path: 'skills', get label() { return t('section.openSkills'); }, base: 'workspace' }, requires: ['skills.list'], keywords: [
    'skills', 'skill', 'new skill', 'descriptions', 'memory', 'memories', 'knowledge', 'library', 'open folder', 'modes', 'mode',
  ] },
  { id: 'calls', get title() { return t('section.calls'); }, icon: 'phone', file: SETTINGS_FILE, requires: [], keywords: [ // Calls rebuilt 07.12.2026 (DESIGN §2.8)
    'call', 'calls', 'ring', 'ringing', 'night', 'quiet', 'display only', 'stop words', 'stop', 'continue', 'voice for calls', 'engine', 'chatgpt plan', 'api key',
    'free voice', 'audio port', 'connect other apps', 'port', 'token',
  ] },
  { id: 'devices', get title() { return t('section.devices'); }, icon: 'monitor', file: SETTINGS_FILE, requires: [], keywords: [
    'this pc', 'company id', 'my id', 'enter a code', 'join', 'join requests', 'connect', 'connect a pc', 'connect a phone', 'connection', 'accept connection requests', 'requests', 'accept',
    'devices', 'pairing', 'code', 'qr', 'scan', 'tailscale', 'phone', 'pwa', 'web app', 'revoke', 'remove a device', 'communication only', 'new company id', 'relay', 'meeting server',
    'device name', 'add a colleague',
  ] },
  { id: 'feedback', get title() { return t('section.feedback'); }, icon: 'megaphone', file: SETTINGS_FILE, requires: ['feedback.status'], keywords: [
    'feedback', 'report', 'reports', 'bug', 'idea', 'from agents', 'inbox', 'watch how it works', 'tour',
  ] },
  { id: 'about', get title() { return t('section.about'); }, icon: 'info', file: SETTINGS_FILE, requires: [], keywords: [
    'version', 'update', 'download', 'restart', 'auto-download', 'backup', 'back up to', 'restore', 'data folder', 'autark folder', 'settings.json', 'export', 'chats', 'chat export',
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
    const haystack = `${section.title} ${textIn('de', `section.${section.id}`)} ${textIn('en', `section.${section.id}`)} ${section.id === 'general' ? textIn('de', 'general.language') : ''} ${section.keywords.join(' ')} ${words[section.id] ?? ''}`.toLowerCase();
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
