// The Settings pages as routes to what they hold – the one place that says which page has which setting and which commands.
// The page list (ui/settings/sections.ts) takes title, group and file from here; the tools settings.open and settings.change
// (runtime/settings/pages-tool.ts) read and change by it what a person does there. What a key means and allows stands in
// runtime/settings/schema.ts, whose it is in settings-scope.ts, a command's params and who may call it in the RPC table.
// A key or a method of the Settings UI without a page fails test/unit/settings/settings-pages.test.ts.
// Owns: the pages and what belongs to each. Never: values, meanings, permissions, icons or search words.

import type { MethodName } from '../api/methods.ts';

/** The pages, in the order the list shows them (ui/lib/router.ts opens #/settings/<id>). */
export const SETTINGS_PAGES = [
  'preferences', 'calendar', 'meetings', // this user
  'team', 'models', 'skills', 'secrets', 'apps', 'plugins', // this company
  'devices', // all devices
  'general', 'pc', 'security', // the device in front of you; on a phone 'pc' and 'security' are the PC's
  'about', // the app itself
] as const;
export type SettingsPage = (typeof SETTINGS_PAGES)[number];

/**
 * Whose settings a page holds: the person's, the company's (agents, AI, library), all devices' together (their list), the
 * device's it is opened on, or the PC's (also what a company keeps for that PC alone, such as its security mode).
 */
export type SettingsScope = 'user' | 'company' | 'devices' | 'device' | 'pc';

export interface SettingsPageInfo {
  title: string;
  /** Its group; none: About, the app itself. */
  scope?: SettingsScope;
  /** What is there, in a few words. */
  about: string;
  /** The file or folder behind the page, relative to the data folder (or the workspace), and how the page's header names it. */
  file: { path: string; label: string; base?: 'workspace' };
  /** Its settings.json keys: 'section', or 'section.key' where a section is split over pages (the longer name wins). */
  keys: readonly string[];
  /** The page also holds values each screen keeps for itself (shared/model/screen-settings.ts). */
  screen?: true;
  /** What else a person does there, as the RPC methods the page calls. */
  methods: readonly MethodName[];
}

const SETTINGS_FILE = { path: 'settings.json', label: 'Open settings.json' } as const;

export const PAGE_INFO: Readonly<Record<SettingsPage, SettingsPageInfo>> = {
  preferences: {
    title: 'Preferences', scope: 'user', about: 'the person\'s own theme, Enter key, notification sound, ringtone, what notifies, quiet hours and whether their words in company meetings may invite who fits, the same on every device (name and picture are changed in the profile menu)',
    file: SETTINGS_FILE, keys: ['profile', 'preferences.theme', 'preferences.enterSends', 'preferences.navOrder', 'preferences.meetingInvites', 'notifications'], methods: ['profiles.save'],
  },
  general: {
    title: 'General', scope: 'device', about: 'text sizes and phone audio of one screen: a PC\'s window, a phone or a browser; "Hey Autark" is set in the bubble on the phone; in the PC\'s own window also everything of page pc',
    file: SETTINGS_FILE, keys: [], screen: true, methods: ['screen.settings'],
  },
  pc: {
    title: 'PC settings', scope: 'pc', about: 'start with the PC, keep awake, wake for work, closing programs nobody uses, speech models on the PC, Audio Port (the key calls.audioPort turns it on or off; the command of the same name gives its address and token and stays the person\'s), window layout (the desktop broker: its Set up button in that PC\'s window, with computer.*)',
    file: SETTINGS_FILE,
    keys: [
      'preferences.openAtLogin', 'preferences.keepPcAwake', 'preferences.wakeForWork', 'preferences.closeUnused', 'preferences.relistCodexOnQuickRestart',
      'preferences.sidebarOpen', 'preferences.sidebarWidth', 'preferences.workspaceOpen', 'preferences.workspaceWidth',
      'notifications.computerUse', 'voice.localStt', 'voice.hey', 'calls.audioPort', 'calls.audioPortNumber', 'calls.phone', 'pointer', 'moonwalk',
    ],
    methods: ['calls.audioPort', 'voice.localModels', 'voice.pullLocal', 'voice.removeLocal'],
  },
  security: {
    title: 'Security', scope: 'pc', about: 'Trust AI or Secure mode, its switches and agreements, requests, history (in Trust AI an agent changes an agreement with security.saveTrustAgreement; the mode, the switches, the answers and Full Autark stay the person\'s in every mode)',
    file: SETTINGS_FILE, keys: ['security', 'profile.deviceUse', 'profile.companyNote'],
    methods: [
      'security.topics', 'security.saveTopic', 'security.saveTrustAgreement', 'security.apps', 'security.requests', 'security.answer', 'settings.securityLog',
      'security.fullAutark', 'security.signFullAutark', 'security.endFullAutark', 'devices.setSecurity', // 2.1.83: a CEO sets a member's PC's mode
      'myId.clipboard', // the shared clipboard switch of this PC
    ],
  },
  devices: {
    title: 'Devices', scope: 'devices', about: 'linked PCs, phones and browsers: connect, rename, remove, wake, agents on or off, who a device belongs to, synced folders; the Claude cloud machine',
    file: SETTINGS_FILE, keys: ['devices', 'pwa'],
    methods: [
      'devices.list', 'devices.rename', 'devices.revoke', 'devices.keep', 'devices.elsewhere', 'devices.wake', 'devices.waiting', 'devices.commOnly', 'devices.given', 'devices.give', 'devices.giveBack',
      'remote.state', 'remote.qr', 'remote.relay', 'remote.connect', 'remote.joinAs', 'remote.confirm', 'remote.checkCode', 'remote.cancel', 'remote.decide',
      'remote.invite', 'remote.invites', 'remote.revokeInvite', // 2.1.87: join codes for cloud PCs
      'folders.list', 'folders.settle', 'folders.end', // 2.1.121: the synced folders
      'companies.offers', 'companies.addHere', 'myId.stopLoad', 'companies.open', 'profiles.createCompany', // 23.12.2026: the profile menu's tiles (company-offers.ts), on no page
      'cloud.list', 'cloud.start', 'cloud.check', 'cloud.rename', 'cloud.remove', // 2.1.107: the Claude cloud machines, no devices
    ],
  },
  calendar: {
    title: 'Calendar', scope: 'user', about: 'connected calendars and working hours',
    file: SETTINGS_FILE, keys: ['calendar', 'day'],
    methods: [
      'calendar.sources', 'calendar.google', 'calendar.microsoft', 'calendar.connectGoogle', 'calendar.connectMicrosoft', 'calendar.addCaldav',
      'calendar.addIcs', 'calendar.updateSource', 'calendar.sync', 'calendar.removeSource',
    ],
  },
  meetings: {
    title: 'Meetings', scope: 'user', about: 'your own Teams, Zoom or Google Meet addresses', file: SETTINGS_FILE, keys: ['meetings'], methods: [],
  },
  team: {
    title: 'Team', scope: 'company', about: 'the company\'s name and logo, whether its agents make their own portrait, entry for new meetings, its people and agents (agents: the tools agents.*)',
    file: SETTINGS_FILE, keys: ['profile.company', 'profile.logoFileId', 'profile.agentPortraits', 'calls.roomDefaults'], methods: ['companies.list', 'spaces.save'],
  },
  models: {
    title: 'Models', scope: 'company', about: 'plans, API keys and local servers, what agents spent and the limit per task, which model does what, Moonwalk\'s model, voice and calls, how the AI works',
    file: SETTINGS_FILE, keys: ['routing', 'providers', 'voice', 'calls', 'ai', 'moonwalk.model', 'preferences.declinedLogins'],
    methods: [
      'accounts.list', 'accounts.detect', 'accounts.useFound', 'accounts.declineFound', 'accounts.planPc', 'accounts.login', 'accounts.loginCode', 'accounts.loginReturn', 'accounts.pendingLogin', 'accounts.cancelLogin', 'accounts.add', 'accounts.test',
      'accounts.update', 'accounts.useReset', 'accounts.logout', 'accounts.remove', 'accounts.running', 'accounts.install', 'privacy.purgeProviderHistory',
      'models.uses', 'models.setUse', 'abilities.status', 'spend.list',
      'voice.claudeAccept', 'voice.claudeStart', 'voice.claudeStop', 'voice.claudeCancel', // dictation through Claude Code: the yes to its notice and the try
    ],
  },
  skills: {
    title: 'Skills & memory', scope: 'company', about: 'skills, modes, memory notes, sharing with the public library',
    file: { path: 'skills', label: 'Open the skills folder', base: 'workspace' }, keys: ['library', 'chat'],
    methods: ['skills.list', 'skills.open', 'skills.save', 'skills.delete', 'modes.list', 'modes.delete', 'knowledge.list'],
  },
  secrets: {
    title: 'Secrets', scope: 'company', about: 'logins, keys and cards as handles; values are never shown',
    file: { path: 'secrets', label: 'Open the secrets folder' }, keys: [],
    methods: [
      'secrets.list', 'secrets.groups', 'secrets.save', 'secrets.saveGroup', 'secrets.delete', 'secrets.deleteGroup', 'secrets.capture', 'secrets.inputLog',
      'secrets.browserSources', 'secrets.browserImport', 'secrets.import', 'secrets.export', 'secrets.folder',
    ],
  },
  apps: {
    title: 'Apps', scope: 'company', about: 'connected apps and MCP servers, mailboxes, GitHub',
    file: { path: 'connectors/mcp.json', label: 'Open mcp.json' }, keys: ['apps'],
    methods: [
      'apps.list', 'apps.add', 'apps.validateAdd', 'apps.setEnabled', 'apps.setToken', 'apps.reconnect', 'apps.remove', 'apps.mailSignIn',
      'github.status', 'github.signIn', 'github.signOut',
    ],
  },
  plugins: {
    title: 'Plugins', scope: 'company', about: 'what anyone adds to Autark, one folder each: which dashboards stand in the bar, what each asks for (a town, a key), pause, remove, and the store of plugins other people made: search, install, new versions, stars',
    file: { path: 'plugins', label: 'Open the plugins folder' }, keys: ['plugins', 'preferences.pluginsIntroSeen'],
    methods: ['plugins.list', 'plugins.add', 'plugins.allow', 'plugins.settings', 'plugins.set', 'plugins.remove', 'plugins.find', 'plugins.install', 'plugins.rate', 'plugins.again',
      'plugins.devices', 'plugins.order', 'plugins.cancel', 'plugins.bar', 'plugins.answer'],
  },
  about: {
    title: 'About', about: 'update, beta versions, restart, backup and restore, chat export, how long agents\' steps are kept',
    file: SETTINGS_FILE, keys: ['lifecycle', 'feedback', 'onboarding', 'preferences.betaVersions'],
    methods: ['system.update', 'system.install', 'system.restartRuntime', 'system.backup', 'system.restore', 'system.restoreStatus', 'chats.export'],
  },
};

/** Which page holds the settings.json key 'section', 'section.key' or a longer path (undefined: none). */
export function pageOfKey(path: string): SettingsPage | undefined {
  for (let name = path; name; name = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : '') {
    const page = SETTINGS_PAGES.find((id) => PAGE_INFO[id].keys.includes(name));
    if (page) return page;
  }
  return undefined;
}

/** Which page holds a method (undefined: no Settings page calls it). */
export const pageOfMethod = (method: string): SettingsPage | undefined => SETTINGS_PAGES.find((id) => (PAGE_INFO[id].methods as readonly string[]).includes(method));
