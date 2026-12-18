// Whose each setting is – the one place that says it. Storage (runtime/settings/shared-values.ts), the sync between PCs
// (runtime/devices/sync/settings.ts), the comments in settings.json and the settings pages follow from this table.
//   company  the company's: every PC and person of the company has the same value
//   user     the person's: theirs on each of their PCs and in each of their companies; never another person's
//   device   this PC's: one value for all companies on it; never travels
//   here     this company on this PC (a port, a window's layout, the security mode): never shared, never travels
// A section with one scope names it once; a mixed one lists every key, so a new key without a scope does not compile.
// Owns: the table and its questions. Never: values, files or texts of a page.

import type { Settings } from './system.ts';

export type Scope = 'company' | 'user' | 'device' | 'here';

type Keys<S extends keyof Settings> = Record<keyof NonNullable<Settings[S]> & string, Scope>;

export const SETTINGS_SCOPE: { readonly [S in keyof Required<Settings>]: Scope | Keys<S> } = {
  profile: { name: 'user', company: 'company', avatarFileId: 'user', logoFileId: 'company', language: 'user', timezone: 'user', notes: 'user' },
  preferences: {
    theme: 'user', enterSends: 'user', navOrder: 'user',
    sidebarOpen: 'here', sidebarWidth: 'here', workspaceOpen: 'here', workspaceWidth: 'here',
    openAtLogin: 'device', keepPcAwake: 'device', wakeForWork: 'device', relistCodexOnQuickRestart: 'device',
    declinedLogins: 'company',
  },
  notifications: { enabled: 'user', sound: 'user', quietHours: 'user', pushFor: 'user', computerUse: 'device' },
  voice: { vocabulary: 'company', realtime: 'company', engine: 'company', localStt: 'device' },
  routing: 'company',
  providers: 'company',
  onboarding: 'company',
  feedback: 'company',
  pwa: 'here',
  devices: 'here',
  library: 'company',
  pointer: 'device',
  meetings: 'user',
  usage: 'user',
  security: {
    mode: 'here', read: 'here', readFolders: 'here', write: 'here', writeFolders: 'here', commands: 'here', web: 'here', webDomains: 'here',
    computer: 'here', computerApps: 'here', phone: 'here', message: 'here', publish: 'here', accounts: 'here', setup: 'here', team: 'here', money: 'here', feedback: 'here',
    pcUse: 'device',
  },
  apps: 'company',
  chat: 'company',
  day: 'user',
  calendar: 'user',
  lifecycle: 'company',
  ai: { partsAtOnce: 'company', taskSpendUsd: 'company' },
  calls: { stopWords: 'company', resumeWords: 'company', floor: 'company', audioPort: 'here', audioPortNumber: 'here', phone: 'here' },
};

/**
 * The person's values each company keeps for itself, with the reason. They still never reach another person; only the
 * companies of one PC do not share them.
 */
export const KEPT_PER_COMPANY: Readonly<Record<string, string>> = {
  'profile.name': 'the local profile carries the name to the person\'s companies (runtime/root/profiles.ts)',
  'profile.avatarFileId': 'names a file stored in this company',
  'profile.language': 'also the language the agents of this company speak',
  'calendar.googleClientId': 'this company\'s connected calendars hang on it',
  'calendar.googleSecretId': 'names a secret of this company',
  'calendar.microsoftClientId': 'this company\'s connected calendars hang on it',
};

/** The scope of 'section.key' (undefined: no such section or key is declared). */
export function scopeOf(path: string): Scope | undefined {
  const [section = '', key = ''] = path.split('.');
  if (!Object.hasOwn(SETTINGS_SCOPE, section)) return undefined;
  const entry = SETTINGS_SCOPE[section as keyof Settings] as Scope | Record<string, Scope>;
  if (typeof entry === 'string') return entry;
  return Object.hasOwn(entry, key) ? entry[key] : undefined;
}

/** Does one value serve all companies of this PC: a device key, or a person's key no company keeps for itself. */
export function sharedHere(path: string): boolean {
  const scope = scopeOf(path);
  return scope === 'device' || (scope === 'user' && !Object.hasOwn(KEPT_PER_COMPANY, path));
}
