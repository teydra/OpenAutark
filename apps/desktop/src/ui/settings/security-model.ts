// Settings › Security and the first run's mode choice, the pure part (owner 19.11.2026: "Trust AI Mode" and "Secure
// Mode"; tested in test/unit/ui/security-model.test.ts): the words of both modes, the choices each switch offers, which
// fields need the double confirm ("muss doppelt auf den Bestätigungsbutton klicken … jedes Mal"), what a mode switch
// writes, the answers a waiting request offers, how a folder or app typed by the person is cleaned, and the Changes
// group's line for any field the change log holds (fields it does not know are shown by their name). 02.12.2026: the
// "Who uses this PC" row's choices and one-sentence hints (pcUse).
// Owns: these words and rules. Never: reads signals, calls the runtime or renders.

import {
  CRITICAL_TOPICS, MAX_SCOPE_ITEMS, SECURE_EXTRA_TOPICS, SECURITY_LABELS, SECURITY_SWITCHES, TRUST_SWITCHES, enterMode, pcSecurityOf, securityDefaults, siteOfUrl,
  type ApprovalAnswer, type PcSecurity, type PcUse, type SecurityMode, type SecuritySettings, type SecuritySwitch, type SecurityTopic,
} from '../../shared/model/security-settings.ts';
import type { ApprovalRequest } from '../../shared/api/methods-security-mode.ts';
import type { Device } from '../../shared/model/devices.ts';
import { answerWords } from '../../shared/text/permission-words.ts';
import type { SecurityActor } from '../../shared/model/security-log.ts';
import { isStamp } from '../../shared/stamp.ts';

/**
 * The two modes, as the About card and the Security page name them, with the About card's sentences.
 * 30.11.2026 (Felix, Konrad's decision on Mika's first-minute finding): the rows say concretely what each mode lets the
 * team do without asking, from the switches a first run writes (shared/model/security-settings.ts TRUST and SECURE,
 * firstRunSecurity below): Trust AI opens every switch, money included, and only what agents read steers (how they
 * work, and what the person writes in Settings › Security); Secure keeps the own folders, a web search (web 'chosen') and the team switch open,
 * asks for the rest and holds money closed (runtime/security/policy.ts decide()). Change a default there, change these words.
 * Round 2 (Mika's wording check, 30.11.2026): both rows start with what happens without asking. Secure says only what the
 * gate holds today: `team` is hiring, changing and archiving (tool-gate.ts TEAM_TOOLS, agents.update of another agent);
 * a step in a tab already open needs only web 'tab', open under 'chosen' (tool-gate.ts webNeed IN_TAB, policy.ts
 * decide() case 'web'), but inside browser.act the commit gate (browser/commit-gate.ts) looks at each
 * step that could send, post or pay (commit-classify.ts): a send or post it recognises asks as `message` or `publish`
 * says, a pay or order it recognises is refused, any other click runs. Money is closed for stored card data too
 * (policy.ts decide(), vaultRefusal), not for a payment the app cannot see. Messages that ask besides: connected apps (apps/tools.ts app://).
 */
/** CEO 14.12.2026: Secure must say plainly that the AI does worse work there, not only that you approve steps. One sentence, shown wherever Secure is explained. */
export const SECURE_WEAKER = 'The AI also works noticeably worse in Secure, because it often has to stop and wait for you.';

export const MODE_ROWS: ReadonlyArray<{ id: SecurityMode; title: string; text: string; summary: string }> = [
  { id: 'trust', title: 'Trust AI', summary: 'Agents can use your files, apps, phone and saved logins without asking. They follow what you write down for them when sending, posting or spending in your name.', text: 'Without asking, agents change files anywhere your account can, run commands, use your apps, browser, phone and stored passwords, and message, post and spend money in your name. What you write for them in Settings › Security guides them.' },
  { id: 'secure', title: 'Secure', summary: `You approve many steps first: Autark asks before agents use files outside their own folders, apps or saved logins, and blocks recognised payments. ${SECURE_WEAKER}`, text:'Without asking, agents work in their own folders, search the web and hire, change or archive agents. The app asks before they use your other files, commands, apps, your phone, stored passwords, messages through connected apps or a new website. On a website you have allowed, the app still asks before a send or post button it recognises, but not before other clicks. The app blocks stored cards and the pay or order buttons it recognises in its browser.' },
];

export const modeTitle = (mode: SecurityMode): string => MODE_ROWS.find((row) => row.id === mode)?.title ?? mode;

// ------------------------------------------------------------------ a member's PC (2.1.83)

/** On a member's PC: who sets its mode and switches (runtime/security/pc-security.ts). */
export const MEMBER_PC_NOTE = 'Set by a CEO of the company, from their device';
/** The hint of the company's group on a member's PC. */
export const MEMBER_PC_HINT = 'A CEO of the company sets the mode and switches of this PC from their device; you see them here';
/** The first run's line on a member's PC, in place of the mode choice (onboarding/AboutCard.tsx). */
export const MEMBER_PC_FIRST_RUN = 'A CEO of the company sets the security mode of this PC from their device; you see it in Settings › Security.';
/** A member's PC whose row says no mode yet (its app is older than 2.1.83's, or it was not online since). */
export const NOT_SAID = 'Not known yet: that PC says its mode once it runs the current Autark and is online';

/** The PCs of members a CEO's device sets the security of: in the company, not this one. */
export function memberPcs(list: readonly Device[]): Device[] {
  return list.filter((device) => device.kind === 'pc' && device.member === true && !device.self && device.status !== 'revoked');
}

/** A PC's section as its row in the devices list says it, the rest from its mode's defaults; undefined: not said yet. */
export function rowSection(device: Pick<Device, 'security'>): SecuritySettings | undefined {
  const row = pcSecurityOf(device.security);
  return row ? { ...securityDefaults(row.mode), ...row } : undefined;
}

/** What a CEO's device sends for a member's PC (devices.setSecurity): the whole section with the change, without pcUse. */
export function rowChange(current: SecuritySettings, change: Partial<SecuritySettings>): PcSecurity {
  const { pcUse: _pcUse, ...rest } = { ...current, ...change };
  return rest;
}

/** The Security page's two-line explanation of the mode in force (the row's reserved hint). */
export const MODE_TEXT: Readonly<Record<SecurityMode, string>> = {
  trust: 'The team works everywhere and decides itself, guided by what you write below. The app holds none of its steps for you.', // CEO 21.12.2026: no Allow once in Trust AI
  secure: 'The app asks you first for everything set to Ask, so the AI works noticeably worse.', // ≤ 120: two lines at phone width
};

/** One line under each switch: what it covers. */
export const SWITCH_HINT: Readonly<Record<SecuritySwitch, string>> = {
  read: 'Files outside the team\'s own folders',
  write: 'Changing, creating and deleting files outside its own folders',
  commands: 'PowerShell, Bash and other shells',
  web: 'Browsing, searching and downloading',
  computer: 'Mouse and keyboard in other apps – never Autark\'s own window',
  phone: 'Your linked phone',
  message: 'E-mail, chats and comments to people outside the company',
  publish: 'Social media, websites, releases',
  accounts: 'Signing in, new accounts, stored passwords',
  setup: 'Settings, other agents\' instructions, shared skills, themes',
  team: 'Hiring, changing and archiving agents',
  money: 'Stored cards and the pay or order buttons the app recognises',
  feedback: 'An agent reports what fails in Autark, sometimes with a screenshot (private parts blacked out); only the maker reads it. No = nothing is sent. Your Feedback button is separate.',
};

/**
 * Konrad 25.11.2026: commands set to Yes in Secure mode is a deliberate opening – a shell reads past the folder rules
 * (Codex and Claude Code alike) – so the row says so while it is open.
 */
export const COMMANDS_OPEN_HINT = 'Open: commands run without asking and can read any file or send data anywhere this user can, including keys';

/** A row of the page's head: a switch of the gate, or `pcUse` (who uses this PC – it chooses default texts, it gates nothing). */
export type RowKey = SecuritySwitch | 'pcUse';

/** 02.12.2026: the line under "Who uses this PC", by value; both end with what the choice does to the default texts (21.12.2026: back with them). */
export const PC_USE_HINT: Readonly<Record<PcUse, string>> = {
  shared: 'You work on this PC too: the team treats your files, apps and windows as yours. This chooses the default texts of "Operating apps on this PC" and "Changing and deleting files"; a text you wrote yourself stays.',
  team: 'This PC is the team\'s own machine: it sets it up and cleans it as it needs. This chooses the default texts of "Operating apps on this PC" and "Changing and deleting files"; a text you wrote yourself stays.',
};

/** The line under a switch in this mode with this value. */
export function switchHint(mode: SecurityMode, key: RowKey, value: string): string {
  if (key === 'pcUse') return PC_USE_HINT[value === 'team' ? 'team' : 'shared'];
  return mode === 'secure' && key === 'commands' && value === 'yes' ? COMMANDS_OPEN_HINT : SWITCH_HINT[key];
}

/** Spending money in Secure mode: one fixed note instead of a choice. */
export const MONEY_CLOSED = 'Closed in Secure mode';
export const MONEY_CLOSED_HINT = 'The app blocks your stored cards and the pay buttons it recognises. Otherwise a card saved in a shop is held back only by the agent\'s rules.';

export interface Choice { value: string; label: string }

const YES_ASK: readonly Choice[] = [{ value: 'yes', label: 'Yes' }, { value: 'ask', label: 'Ask' }];
/** Feedback, in both modes: Yes or No – its Ask went 21.12.2026 (Trust AI holds nothing; shared/model/security-settings.ts feedbackOf). */
const YES_NO: readonly Choice[] = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];

/** The choices a switch offers in Secure mode (files: everywhere or chosen folders; apps: all, chosen or ask). */
export function switchChoices(key: RowKey): readonly Choice[] {
  if (key === 'pcUse') return [{ value: 'shared', label: 'You too' }, { value: 'team', label: 'Only the team' }];
  if (key === 'read' || key === 'write') return [{ value: 'all', label: 'Everywhere' }, { value: 'chosen', label: 'Chosen folders' }];
  if (key === 'computer') return [{ value: 'yes', label: 'All apps' }, { value: 'chosen', label: 'Chosen apps' }, { value: 'ask', label: 'Ask' }];
  // 25.11.2026: searching stays open; a site not on the list asks ("Allow once" is one call), "Always: this site" adds it
  if (key === 'web') return [{ value: 'yes', label: 'All sites' }, { value: 'chosen', label: 'Chosen sites' }, { value: 'ask', label: 'Ask' }];
  return key === 'feedback' ? YES_NO : YES_ASK;
}

/** The value's word ("Ask", "Chosen folders"), for a read-only row and the Changes group. */
export function choiceLabel(key: RowKey, value: string): string {
  return switchChoices(key).find((choice) => choice.value === value)?.label ?? value;
}

/** The list a switch keeps (folders, apps or sites), if any. */
export function listKey(key: SecuritySwitch): 'readFolders' | 'writeFolders' | 'computerApps' | 'webDomains' | undefined {
  return key === 'read' ? 'readFolders' : key === 'write' ? 'writeFolders' : key === 'computer' ? 'computerApps' : key === 'web' ? 'webDomains' : undefined;
}

/** The switch's list counts: Chosen folders / Chosen apps is the value. */
export function listInForce(settings: SecuritySettings, key: SecuritySwitch): boolean {
  return settings[key] === 'chosen';
}

/** The field (a topic text or the mode itself) needs the double confirm in this mode, every time it is opened. */
export function needsDoubleConfirm(mode: SecurityMode, field: SecurityTopic | 'mode'): boolean {
  return field === 'mode' || CRITICAL_TOPICS[mode].includes(field);
}

/**
 * A Secure-mode note under a switch that needs no double confirm and has no default (`hasDefault`, the runtime's
 * TopicText): it has no head line and no "Reset to default". A text with a default (secure/computer.md) keeps its head.
 */
export function plainNote(mode: SecurityMode, topic: SecurityTopic, hasDefault = false): boolean {
  return mode === 'secure' && !hasDefault && !SECURE_EXTRA_TOPICS.includes(topic) && !CRITICAL_TOPICS.secure.includes(topic);
}

/** A field's lock: 'locked' (read-only, Edit), 'confirm' (Yes, change it), 'open' (editable, Done). */
export type LockState = 'locked' | 'confirm' | 'open';
/** The lock button's word in each state (one fixed width for the three). */
export const LOCK_WORD: Readonly<Record<LockState, string>> = { locked: 'Edit', confirm: 'Yes, change it', open: 'Done' };
/** Where a field rests: locked when it needs the double confirm, else open. */
export const lockedState = (needed: boolean): LockState => (needed ? 'locked' : 'open');
/** The lock button's click: Edit → confirm, Yes, change it → open. */
export const nextLock = (now: LockState): LockState => (now === 'locked' ? 'confirm' : 'open');

/**
 * What leaving a text field saves: the cleaned text, or nothing (unchanged). An emptied field saves '' where the topic has
 * a default (`hasDefault`: no text there, by choice – "Reset to default" brings it back) and `null` where it has none.
 */
export function topicWrite(loaded: { text: string; hasDefault?: boolean }, draft: string): string | null | undefined {
  const next = draft.replace(/\r\n?/g, '\n').trim();
  if (next === loaded.text.trim()) return undefined;
  return next || (loaded.hasDefault ? '' : null);
}

/** The reserved line while the field waits for "Yes, change it". */
export function confirmText(mode: SecurityMode, field: SecurityTopic | 'mode'): string {
  if (field === 'mode') { // what switchMode (enterMode) writes
    return mode === 'secure'
      ? 'Trust AI opens everything to the team, money, publishing and outside messages included. Change the mode?'
      : 'Secure closes money and asks before publishing, outside messages and what you set to Ask. Change the mode?';
  }
  if (field === 'money') return mode === 'secure' ? 'This text goes with money staying closed. Change it?' : 'This text decides how the team spends money. Change it?';
  return CONFIRM_TOPIC[field] ?? 'This is one of the key agreements. Change it?';
}

const CONFIRM_TOPIC: Partial<Record<SecurityTopic, string>> = {
  accounts: 'This text guards sign-ins, accounts and passwords. Change it?',
  setup: 'This text guards Autark\'s own setup. Change it?',
  captcha: 'This text decides what the team does at a bot check. Change it?',
};

/**
 * What a mode switch on the Security page (and a permission card's "Switch to Trust AI") writes: the person's own
 * values stay – Trust mode reads none of them but feedback (CEO 21.12.2026: Trust AI holds nothing), so Secure mode's
 * values wait there for the way back – and money, publish and message start at the new mode's defaults (enterMode:
 * Secure asks again).
 * A company that has only ever been in Trust AI mode holds Trust's open values everywhere; switching it to Secure
 * starts from Secure's defaults instead, so "Secure" never arrives with everything open.
 */
export function switchMode(current: SecuritySettings, to: SecurityMode): SecuritySettings {
  if (to === 'trust') return enterMode(current, 'trust');
  const open = securityDefaults('trust');
  const untouched = SECURITY_SWITCHES.every((key) => TRUST_SWITCHES.includes(key) || current[key] === open[key])
    && !current.readFolders.length && !current.writeFolders.length && !current.computerApps.length && !current.webDomains?.length;
  return untouched ? { ...securityDefaults('secure'), ...(current.feedback ? { feedback: current.feedback } : {}) } : enterMode(current, 'secure'); // feedback: both modes
}

/** The first run's write: that mode's defaults, unless the company already is in that mode (Set up again keeps it). */
export function firstRunSecurity(current: SecuritySettings | undefined, choice: SecurityMode): SecuritySettings | undefined {
  return current?.mode === choice ? undefined : securityDefaults(choice);
}

// ------------------------------------------------------------------ folder and app lists

/** A folder typed or picked: trimmed, without a trailing slash (a drive root keeps its), absolute – else null. */
export function cleanFolder(raw: string): string | null {
  let folder = raw.trim().replace(/^"(.*)"$/, '$1').trim();
  if (!folder || folder.includes('\0')) return null;
  if (!/^[a-zA-Z]:[\\/]/.test(folder) && !folder.startsWith('/') && !folder.startsWith('\\\\')) return null;
  while (folder.length > 3 && /[\\/]$/.test(folder) && !/^[a-zA-Z]:[\\/]$/.test(folder) && folder !== '/') folder = folder.slice(0, -1);
  return folder;
}

/** An app typed or picked: the process name in lower case, without ".exe" and without a folder – else null. */
export function cleanApp(raw: string): string | null {
  const name = (raw.trim().split(/[\\/]/).pop() ?? '').replace(/\.exe$/i, '').trim().toLowerCase();
  return name && name.length <= 80 && !/[\0"<>|]/.test(name) ? name : null;
}

/** A site typed or pasted ("https://www.example.com/page", "Example.com"): its host as the list keeps it – else null. */
export function cleanSite(raw: string): string | null {
  const text = raw.trim();
  if (!text || /\s/.test(text)) return null;
  const site = siteOfUrl(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  return site && site.length <= 253 && /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|[0-9a-f:]+)$/.test(site) ? site : null;
}

/** The list with one more entry (same entry once, case-insensitive for folders on Windows), or null when it is full or there. */
export function addTo(list: readonly string[], entry: string): string[] | null {
  if (list.length >= MAX_SCOPE_ITEMS || list.some((item) => item.toLowerCase() === entry.toLowerCase())) return null;
  return [...list, entry];
}

// ------------------------------------------------------------------ waiting requests

export interface AnswerOption { answer: ApprovalAnswer; label: string; title?: string }

/** The answers a waiting request offers, in the to-do's order and words (3.4.26, shared/text/permission-words.ts). */
export function answerOptions(request: Pick<ApprovalRequest, 'capability' | 'place' | 'click'>): AnswerOption[] {
  const options: AnswerOption[] = [{ answer: 'once', label: answerWords(request, 'once') }];
  if (!request.click) options.push({ answer: 'setting', label: answerWords(request, 'setting') }); // a request for the person's click has no "Always"
  if (request.place) options.push({ answer: 'place', label: answerWords(request, 'place', placeName(request.place)), title: request.place.value });
  options.push({ answer: 'decline', label: answerWords(request, 'decline') });
  return options;
}

/** The card of this to-do offers "Switch to Trust AI": its waiting request is held by Secure mode alone. */
export function offersTrust(requests: readonly Pick<ApprovalRequest, 'todoId' | 'trustOpens'>[] | null | undefined, taskId: string): boolean {
  return Boolean(requests?.some((request) => request.todoId === taskId && request.trustOpens));
}

/** A place for a button: an app by its name, a folder by its last part ("Docs" for C:\Users\Ada\Docs). */
export function placeName(place: NonNullable<ApprovalRequest['place']>): string {
  if (place.kind === 'app' || place.kind === 'site') return place.value;
  return place.value.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || place.value;
}

// ------------------------------------------------------------------ the change log

const FIELD_NAMES: Readonly<Record<string, string>> = {
  securityMode: 'Mode', mode: 'Mode', pcAccess: 'Access to this PC', forEveryAgent: 'For every agent',
  libraryPublish: 'Share in the public library', readFolders: 'Chosen folders for reading', writeFolders: 'Chosen folders for changes',
  computerApps: 'Chosen apps', webDomains: 'Chosen sites',
};
const VALUE_WORDS: Readonly<Record<string, string>> = {
  trust: 'Trust AI', secure: 'Secure', yes: 'Yes', ask: 'Ask', no: 'No', all: 'Everywhere', chosen: 'Chosen', on: 'On', off: 'Off',
  whole: 'Full access', careful: 'Careful', shared: 'You too', team: 'Only the team',
};

/** The name of a logged field: the switch's or topic's label (with or without a "security." / "topic." prefix), else the field. */
export function fieldName(field: string): string {
  const topicFile = /^security\/(trust|secure)\/([a-z]+)\.md$/.exec(field);
  if (topicFile && Object.hasOwn(SECURITY_LABELS, topicFile[2])) {
    const label = SECURITY_LABELS[topicFile[2] as SecurityTopic];
    return `${label} – text (${modeTitle(topicFile[1] as SecurityMode)})`;
  }
  const bare = field.replace(/^(security|topic|trust|secure)[.:/]/, '').replace(/^(trust|secure)[.:/]/, '');
  if (Object.hasOwn(FIELD_NAMES, field)) return FIELD_NAMES[field];
  if (Object.hasOwn(FIELD_NAMES, bare)) return FIELD_NAMES[bare];
  if (Object.hasOwn(SECURITY_LABELS, bare)) return SECURITY_LABELS[bare as SecurityTopic];
  return bare.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (first) => first.toUpperCase());
}

/** A short logged value reads as a word ("Ask", "Secure"); anything else is a text. */
export function isWord(value: string): boolean {
  return Object.hasOwn(VALUE_WORDS, value);
}

const shown = (value: string): string => isWord(value) ? VALUE_WORDS[value] : value === '' ? 'Not set' : `"${value.replace(/\s+/g, ' ').trim()}"`;

/** Change preview; the setting's name is shown separately as the row title. */
export function changeValues(change: { from: string; to: string }): string {
  return `${shown(change.from)} → ${shown(change.to)}`;
}

const ACTOR_ROLES = {
  person: 'Person',
  phone: 'Phone',
  agent: 'Agent',
  colleague: 'Colleague',
} as const satisfies Record<Exclude<SecurityActor['kind'], 'other'>, string>;

type ChangeOrigin =
  | { kind: 'actor'; role: (typeof ACTOR_ROLES)[keyof typeof ACTOR_ROLES]; name: string; href?: string }
  | { kind: 'source'; name: string };

/** Use the recorded role, never infer it from a name. A source need not identify the actor. */
export function changeOrigin(by: SecurityActor): ChangeOrigin {
  if (by.kind !== 'other') {
    const origin: ChangeOrigin = { kind: 'actor', role: ACTOR_ROLES[by.kind], name: by.name };
    // A team agent's id is an old ag_ id or a stamp (identity-sync P4).
    if (by.kind === 'agent' && by.id && (by.id.startsWith('ag_') || isStamp(by.id))) origin.href = `#/team/${encodeURIComponent(by.id)}`;
    return origin;
  }
  switch (by.name) {
    case 'settings.json or a linked PC': return { kind: 'source', name: 'Direct file edit or a linked PC' };
    case 'An edit of the file (an agent, an editor or a script)': return { kind: 'source', name: 'Direct file edit' };
    case 'A command on this PC (wf or a script, no agent named)': return { kind: 'source', name: 'Command on this PC (no agent named)' };
    // The runtime detected a change at startup. Being offline says nothing about who or what made it.
    case 'While Autark was not running': return { kind: 'source', name: 'Unknown' };
    default: return { kind: 'source', name: by.name.trim() || 'Unknown' };
  }
}

/** A change whose values are texts opens to both full texts. */
export function opensToTexts(change: { from: string; to: string }): boolean {
  return !(isWord(change.from) || change.from === '') || !(isWord(change.to) || change.to === '');
}
