// The company's security mode (owner 19.11.2026, Settings › Security): settings.json section `security`.
// 'trust' = Trust AI mode, the open system of today: the team works everywhere and the app holds nothing for the person
// (CEO 21.12.2026: "Da gibt's kein Allow Once, da gibt's immer erlauben"); the person explains each topic in a text (a file
// per topic), and only the feedback switch (yes / no) is read. 'secure' = Secure mode: switches per capability, the
// runtime holds closed what a switch closes, and when an agent needs it the app asks the person – once, always for that
// setting, or always for that place. In Secure mode spending money is closed for good and Autark's own window and its
// security setup are never the agents' to operate or change.
// Topic texts: <data>/security/<mode>/<topic>.md, what a person wrote there (absent = the default in
// resources/security/<mode>/<topic>.md, '' where a topic has none; `{{name}}` stands for the person's name). One file per
// text field.
// Umzug 21.11.2026 (PCSEC): the section belongs to this PC – each of the person's PCs keeps its own mode and switches
// (settings-scope.ts: nothing of it travels), and an agent works under the rules of the PC its tool call runs on.
// Whether agents may work on this PC at all is no key here but the device's own switch (runtime/devices/comm-only.ts).
// Owns: these shapes, the ids, the defaults per mode and which texts need a double confirm. Never: reads files, decides a
// call (runtime/security/policy.ts) or holds a text.

/** The two modes. */
export type SecurityMode = 'trust' | 'secure';
export const SECURITY_MODES: readonly SecurityMode[] = ['trust', 'secure'];

/** A capability switch: 'yes' = the team does it on its own; 'ask' = the app asks the person before each time. */
export type Allow = 'yes' | 'ask';
/** Files: 'all' = everywhere on this PC; 'chosen' = the company's own folders plus the listed ones, elsewhere ask. */
export type FileScope = 'all' | 'chosen';
/** Computer use: 'yes' every app (never Autark itself in Secure mode), 'chosen' the listed apps, 'ask' each time. */
export type AppScope = 'yes' | 'chosen' | 'ask';
/**
 * The web (25.11.2026, Secure mode after Andrea Griffiths' VM test – data could leave through any URL): 'yes' every site,
 * 'chosen' the sites in webDomains and a search (its receiver is the search provider, not a site of the agent's
 * choosing) – the app asks before the first visit to any other site and an "always" adds it to the list –, 'ask' each time.
 */
export type WebScope = 'yes' | 'chosen' | 'ask';
/**
 * Who uses this PC (KI-Texte 02.12.2026, owner: "ob der PC der KI komplett gehört oder ob … der auch dem Menschen [gehört]"):
 * 'shared' = the person works on it too, their files and apps are theirs (the default); 'team' = it is the AI team's own
 * machine, which its agents read in their prompt (context/environment.ts). It gates nothing; it chooses the default text
 * of the topics in PC_USE_TOPICS (security/<mode>/<topic>.team.md) – a company's own text of such a topic stands whatever it says.
 */
export type PcUse = 'shared' | 'team';
export const PC_USES: readonly PcUse[] = ['shared', 'team'];
/** The topics whose default text follows pcUse. */
export const PC_USE_TOPICS: readonly string[] = ['computer', 'write'];

export interface SecuritySettings {
  mode: SecurityMode;
  /** Reading files outside the company's own folders. */
  read: FileScope;
  readFolders: string[];
  /** Changing, creating and deleting files outside the company's own folders. */
  write: FileScope;
  writeFolders: string[];
  /** Running commands in a shell (PowerShell, Bash, cmd). */
  commands: Allow;
  /** Browsing, searching and fetching from the web. */
  web: WebScope;
  /**
   * Sites open when web is 'chosen' (host names in lower case, without "www."; a site's subdomains count with it). Absent
   * = none (a section kept before this key existed; read it with webDomainsOf).
   */
  webDomains?: string[];
  /** Operating apps on this PC (computer use). */
  computer: AppScope;
  /** Process names, e.g. "excel", "chrome" (lower case, without .exe). */
  computerApps: string[];
  /** Operating a linked phone. */
  phone: Allow;
  /** Messages to people outside the company (e-mail, DMs, comments). */
  message: Allow;
  /** Posting publicly (social media, websites, releases). */
  publish: Allow;
  /** Signing in, creating accounts, using stored passwords and cards' other data. */
  accounts: Allow;
  /** Autark's own setup: settings.json, other agents' instructions, shared skills, modes, prompts, theme. */
  setup: Allow;
  /** Hiring, changing and archiving agents. */
  team: Allow;
  /** Spending money. Trust mode only – in Secure mode it is closed whatever this says. */
  money: Allow;
  /** Who uses this PC, in both modes (absent = 'shared'; read it with pcUseOf). */
  pcUse?: PcUse;
  /** Agents' feedback to Autark's maker, Trust AI mode only (absent = yes, or no while `message` stores 'ask'; read it with feedbackOf). */
  feedback?: Feedback;
}

/**
 * 2.1.83 (21.12.2026: "On a member's PC the mode and its switches belong to the CEO, the member only sees them read-only,
 * and every device shows the same mode for each PC"): a PC's security as its row in the company's devices list carries it
 * (runtime/security/pc-security.ts). A member's PC: its whole section, set by a CEO and applied there. A CEO's PC: its
 * mode alone, so every device shows it (its folders and apps stay on it). `pcUse` stays each PC's own and never travels.
 */
export type PcSecurity = { mode: SecurityMode } & Partial<Omit<SecuritySettings, 'mode' | 'pcUse'>>;

/** A row's security as it came: an object with a known mode, without pcUse; else undefined. */
export function pcSecurityOf(value: unknown): PcSecurity | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { pcUse: _pcUse, ...rest } = value as Record<string, unknown>;
  return SECURITY_MODES.includes(rest.mode as SecurityMode) ? (rest as PcSecurity) : undefined;
}

/** A value with its object keys in one order. */
const sorted = (value: unknown): unknown => (Array.isArray(value) ? value.map(sorted)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, item]) => [key, sorted(item)])) : value);

/** Two sections (or row values) say the same, whatever order their keys came in. */
export const sameSecurity = (a: unknown, b: unknown): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

/**
 * 04.12.2026 (owner: an own switch, so nothing goes out against the person's will): send / never. 'ask' (before each one)
 * is gone since 21.12.2026 – Trust AI holds nothing – and a stored 'ask' reads as 'no': nothing goes out that the person
 * wanted to see first, and nothing waits.
 */
export type Feedback = 'yes' | 'ask' | 'no';
export const FEEDBACK_CHOICES: readonly Feedback[] = ['yes', 'no'];

/**
 * What agents' feedback may do: 'yes' or 'no', never 'ask'. Secure mode and unreadable settings: no. Never chosen: yes –
 * but where the messages switch stores Ask, a never-chosen feedback held each report for the person until 21.12.2026, so
 * it reads as no: nothing goes to the maker that did not go before, until the person picks Yes.
 */
export function feedbackOf(settings: Pick<SecuritySettings, 'mode' | 'feedback' | 'message'> | undefined): Feedback {
  if (settings?.mode !== 'trust') return 'no';
  const stored = settings.feedback ?? (settings.message === 'ask' ? 'ask' : 'yes');
  return stored === 'yes' ? 'yes' : 'no';
}

/** Who uses this PC (absent: the person too). */
export function pcUseOf(settings: Pick<SecuritySettings, 'pcUse'> | undefined): PcUse {
  return settings?.pcUse === 'team' ? 'team' : 'shared';
}

/**
 * The section as settings.update gets it whole, with `change` in it (lists are replaced whole). `pcUse` is in it only when
 * it was chosen: it holds for every company of the PC, and sent along with another switch it would answer for all of them.
 */
export function securityChange(current: SecuritySettings, change: Partial<SecuritySettings> = {}): SecuritySettings {
  const { pcUse: _pcUse, ...own } = current;
  return { ...own, ...change };
}

/** The variant of a topic's default text the settings choose ('team' for a PC_USE_TOPICS topic on a team PC; undefined: the plain text). */
export function topicVariant(settings: Pick<SecuritySettings, 'pcUse'> | undefined, topic: string): string | undefined {
  return pcUseOf(settings) === 'team' && PC_USE_TOPICS.includes(topic) ? 'team' : undefined;
}

/** The switches of a mode in the order Settings › Security shows them (each has its topic text). */
export const SECURITY_SWITCHES = ['read', 'write', 'commands', 'web', 'computer', 'phone', 'message', 'publish', 'accounts', 'setup', 'team', 'money'] as const;
/** Every switch the gate knows: a mode's switches and `feedback` (Trust AI mode; no topic text, shown in the page's head). */
export type SecuritySwitch = typeof SECURITY_SWITCHES[number] | 'feedback';

/** The sites open when web is 'chosen' (absent: none). */
export function webDomainsOf(settings: Pick<SecuritySettings, 'webDomains'> | undefined): string[] {
  return settings?.webDomains ?? [];
}

/**
 * A site as the list keeps it and the app asks about it: the host name in lower case, without a trailing dot and a
 * leading "www.", an IPv6 address without its brackets; '' when `host` is none.
 */
export function siteOf(host: string): string {
  return host.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.+$/, '').replace(/^www\./, '');
}

/** The WHATWG URL parts siteOfUrl uses (shared has no DOM or Node types; every layer's runtime has the global). */
declare const URL: new (input: string) => { protocol: string; hostname: string };

/** The site of a URL (a bare "example.com/x" counts as https); '' when it names none (data:, about:, an invalid one). */
export function siteOfUrl(url: string): string {
  const raw = url.trim();
  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'ws:' || parsed.protocol === 'wss:' || parsed.protocol === 'ftp:' ? siteOf(parsed.hostname) : '';
  } catch { return ''; }
}

/** True when `site` is one of `domains` or lies below one ("docs.example.com" under "example.com"); never for ''. */
export function siteListed(domains: readonly string[], site: string): boolean {
  const host = siteOf(site);
  if (!host) return false;
  return domains.some((domain) => { const listed = siteOf(domain); return Boolean(listed) && (host === listed || host.endsWith(`.${listed}`)); });
}

/** The line an agent reads when Secure mode held back its browser's move to `site` (its own browser and the side pane). */
export function heldMoveText(site: string): string {
  return `Secure mode held back the move to ${site}: that site is not open to me yet. I open it with browser.open, and the app asks the person first.`;
}

/**
 * The switches of the gravest steps: Trust AI mode opens them for good (it reads none of them, effective()), entering
 * Secure mode closes them again (enterMode). The name stays from when Trust AI read them.
 */
export const TRUST_SWITCHES: readonly SecuritySwitch[] = ['money', 'publish', 'message'];

/** Topic texts, one file each. Every switch has its topic (in Secure mode the optional note under it), plus two more. */
export const SECURITY_TOPICS = ['general', 'captcha', ...SECURITY_SWITCHES] as const;
export type SecurityTopic = typeof SECURITY_TOPICS[number];

/** The topic fields Trust mode shows, in order. */
export const TRUST_TOPICS: readonly SecurityTopic[] = ['general', 'write', 'message', 'publish', 'accounts', 'money', 'captcha', 'computer', 'phone', 'setup'];
/** The topic fields Secure mode shows besides the notes under the switches. */
export const SECURE_EXTRA_TOPICS: readonly SecurityTopic[] = ['general', 'captcha'];

/** Texts whose change needs the double confirm in Settings › Security, every time the field is opened for editing. */
export const CRITICAL_TOPICS: Readonly<Record<SecurityMode, readonly SecurityTopic[]>> = {
  trust: ['money'],
  secure: ['money', 'accounts', 'setup', 'captcha'],
};

/** Words for the UI and the prompt. */
export const SECURITY_LABELS: Readonly<Record<SecurityTopic | SecuritySwitch | 'pcUse', string>> = {
  general: 'When to check with you',
  captcha: 'Bot checks ("I\'m not a robot")',
  read: 'Reading files',
  write: 'Changing and deleting files',
  commands: 'Running commands',
  web: 'Web',
  computer: 'Operating apps on this PC',
  phone: 'Operating your phone',
  message: 'Messages to other people',
  publish: 'Publishing',
  accounts: 'Accounts, sign-ins and passwords',
  setup: 'Autark\'s own setup',
  team: 'Hiring and changing agents',
  money: 'Spending money',
  pcUse: 'Who uses this PC',
  feedback: 'Feedback from agents to Autark\'s maker',
};

/** A topic file's folder and name below <data>. */
export const SECURITY_DIR = 'security';
export function topicPath(mode: SecurityMode, topic: SecurityTopic): string {
  return `${SECURITY_DIR}/${mode}/${topic}.md`;
}

/** Longest topic text (characters). */
export const MAX_TOPIC_TEXT = 4000;
/** Longest folder or app list. */
export const MAX_SCOPE_ITEMS = 50;

const TRUST: Omit<SecuritySettings, 'mode'> = {
  read: 'all', readFolders: [], write: 'all', writeFolders: [], commands: 'yes', web: 'yes', computer: 'yes', computerApps: [],
  phone: 'yes', message: 'yes', publish: 'yes', accounts: 'yes', setup: 'yes', team: 'yes', money: 'yes',
};
const SECURE: Omit<SecuritySettings, 'mode'> = {
  read: 'chosen', readFolders: [], write: 'chosen', writeFolders: [], commands: 'ask', web: 'chosen', computer: 'ask', computerApps: [],
  phone: 'ask', message: 'ask', publish: 'ask', accounts: 'ask', setup: 'ask', team: 'yes', money: 'ask',
};

/** The switches a mode starts with (the first run's choice; switching modes in Settings: enterMode). */
export function securityDefaults(mode: SecurityMode): SecuritySettings {
  return { mode, ...(mode === 'secure' ? SECURE : TRUST), readFolders: [], writeFolders: [], computerApps: [] }; // webDomains: absent = none
}

/**
 * `current` switched to mode `to` (CEO 21.12.2026, task 2.1.82: a company switched from Secure to Trust AI kept Secure's
 * Ask on money, publishing and outside messages, so Trust AI still stopped there): the three TRUST_SWITCHES start at the
 * new mode's defaults, so Secure closes them again on the way back; every other value of the person's (folders, apps,
 * sites, the switches only Secure reads, a feedback they chose) stays as it was. Since 21.12.2026 Trust AI reads none of
 * them anyway (effective()); what it writes for them is only what Secure finds when it is chosen next.
 */
export function enterMode(current: SecuritySettings, to: SecurityMode): SecuritySettings {
  const start = securityDefaults(to);
  const next = { ...current, mode: to } as unknown as Record<string, unknown>;
  for (const key of TRUST_SWITCHES) next[key] = start[key];
  return next as unknown as SecuritySettings;
}

/**
 * What a switch says in the mode in force: Trust mode reads only feedback, yes or no (everything else 'yes'/'all',
 * money, publishing and outside messages included – CEO 21.12.2026: in Trust AI nothing waits for an "Allow once",
 * whatever an older Ask stored there says); Secure mode reads them all and money is always 'ask'-and-refused
 * (runtime/security/policy.ts refuses it without asking).
 */
export function effective(settings: SecuritySettings): SecuritySettings {
  if (settings.mode === 'secure') return settings;
  return { ...securityDefaults('trust'), feedback: feedbackOf(settings) };
}

/** What "always for this place" adds: a folder (read/write), an app (computer) or a site (web 'chosen', its webDomains). */
export interface ApprovalPlace { kind: 'folder' | 'app' | 'site'; value: string }

/** How a person answers an approval request. */
export type ApprovalAnswer = 'once' | 'setting' | 'place' | 'decline';

/**
 * A kind of step the person allows once for a whole job – the run that asked – instead of step by step (10.12.2026, Sara's
 * scout round 2, S11: eleven asks for one read-only phone question). 'look' only reads (the screen, the status, the app
 * list); 'use' operates by navigating (open an app, tap, swipe, a key) and includes 'look'. A step that types text, installs,
 * removes, changes a setting or copies files is no job kind: it keeps its own ask, named.
 * 10.12.2026 (Vera): 'use' is allowed per app (JobScope), never for the whole phone – "tap anything until the job ends" is
 * not a yes a person can judge, "tap in WhatsApp" is.
 */
export type JobKind = 'look' | 'use';
/** The app a 'use' step acts in: `id` is what the yes is kept for (its package), `name` what the ask calls it. */
export interface JobScope { id: string; name: string }
