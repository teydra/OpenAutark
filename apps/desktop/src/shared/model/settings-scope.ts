// Whose each setting is – the one place that says it. Storage (runtime/settings/shared-values.ts), the sync between PCs
// (runtime/devices/sync/settings.ts), the comments in settings.json and the settings pages follow from this table.
//   company  the company's: every PC and person of the company has the same value
//   user     the person's: theirs on each of their PCs and in each of their companies; never another person's
//   device   this PC's: one value for all companies on it; never travels
//   here     this company on this PC (a port, a window's layout, the security mode): never shared, never travels
// A section with one scope names it once; a mixed one lists every key, so a new key without a scope does not compile.
// Owns: the table and its questions. Never: values, files or texts of a page.

import type { Settings } from './system.ts';

/** Maximum length of the person's Trust AI device preferences, shared by the editor and settings validation. */
export const DEVICE_USE_MAX = 4000;
/** The same for the Trust AI note that holds for the whole company. */
export const COMPANY_NOTE_MAX = 4000;

export type Scope = 'company' | 'user' | 'device' | 'here';

type Keys<S extends keyof Settings> = Record<keyof NonNullable<Settings[S]> & string, Scope>;

export const SETTINGS_SCOPE: { readonly [S in keyof Required<Settings>]: Scope | Keys<S> } = {
  profile: { name: 'user', company: 'company', avatarFileId: 'user', logoFileId: 'company', timezone: 'user', notes: 'user', deviceUse: 'user', companyNote: 'company', agentPortraits: 'company' },
  preferences: {
    theme: 'user', enterSends: 'user', navOrder: 'user', betaVersions: 'user', pluginsIntroSeen: 'user', meetingInvites: 'user',
    sidebarOpen: 'here', sidebarWidth: 'here', workspaceOpen: 'here', workspaceWidth: 'here',
    openAtLogin: 'device', keepPcAwake: 'device', wakeForWork: 'device', closeUnused: 'device', relistCodexOnQuickRestart: 'device',
    declinedLogins: 'company',
  },
  notifications: { enabled: 'user', sound: 'user', ringtone: 'user', quietHours: 'user', pushFor: 'user', computerUse: 'device' },
  voice: { vocabulary: 'company', realtime: 'company', engine: 'company', apiVideo: 'company', localStt: 'device', retake: 'company', hey: 'device' },
  routing: 'company',
  providers: 'company',
  onboarding: 'company',
  feedback: 'company',
  pwa: 'here',
  devices: 'here',
  library: 'company',
  pointer: 'device',
  meetings: 'user',
  security: {
    mode: 'here', read: 'here', readFolders: 'here', write: 'here', writeFolders: 'here', commands: 'here', web: 'here', webDomains: 'here',
    computer: 'here', computerApps: 'here', phone: 'here', message: 'here', publish: 'here', accounts: 'here', setup: 'here', team: 'here', money: 'here', feedback: 'here',
    pcUse: 'device',
  },
  apps: 'company',
  chat: 'company',
  day: 'user',
  calendar: 'company',
  lifecycle: 'company',
  plugins: 'here', // the folders they name are this company's on this PC
  ai: { taskSpendUsd: 'company' },
  calls: { floor: 'company', roomDefaults: 'company', audioPort: 'here', audioPortNumber: 'here', phone: 'here' },
  moonwalk: 'company', // like the voice of calls: it follows the company's logins
};

/**
 * The person's values each company keeps for itself, with the reason. They still never reach another person; only the
 * companies of one PC do not share them.
 */
export const KEPT_PER_COMPANY: Readonly<Record<string, string>> = {
  'profile.name': 'the local profile carries the name to the person\'s companies (runtime/root/profiles.ts)',
  // 21.12.2026 (Stanislaus: one picture in all his companies): profile.avatarFileId is shared; a company that lacks the
  // file's bytes takes them from another of the person's companies here (runtime/root/own-picture.ts).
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
