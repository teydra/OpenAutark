// "# Where I am" (live, prompt-volatile.ts): this device, this company and the others here, the devices by kind, the people
// and agents, the folders, what a person sets in the app, what needs a look, and the security mode's line
// (security/agreements.ts). Facts only, each once, in the first person: how a tool is used stands at the tool.
// Three sections. A change of free memory or disk brings back its own paragraph and not the whole area, and what can hold
// words others wrote stands apart from what is Autark's own (agents/volatile-delta.ts OWN_SECTIONS: that part goes to the
// model as a system message, so a line in it speaks with the app's voice):
// - whereSection: the device with its state, the company, the other companies of the same user on this PC (root/local-users.ts);
// - aroundSection: how ids work, settings and the security mode – no labels or other free text;
// - companySection ("# Who and what is here"): people and agents with the roles written for them, the first problem with the
//   reason a provider gave, devices, folders, sign-ins and the connected apps by the names they came with.
// A source that fails or is not wired leaves its line out.
// Owns: these lines, their wording and caps. Never: e-mails, CLI homes, tokens or secret ids, or how to use a tool.

import os from 'node:os';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { ModeInfo } from '../../shared/model/knowledge.ts';
import type { EngineId } from '../../shared/model/providers.ts';
import type { DeviceEntry, UserEntry } from '../numbers/types.ts';
import { companyLabel, companyNames } from '../../shared/model/companies.ts';
import { securityOf } from '../../shared/model/system.ts';
import { deviceUseText } from '../../shared/model/device-use.ts';
import { pcUseOf } from '../../shared/model/security-settings.ts';
import { agentFolder } from '../agent-core/layout.ts';
import { ROOT_README } from '../root/layout.ts';
import { companiesOfUser } from '../root/local-users.ts';
import { linkedPhones, type LinkedPhone } from '../phone/linked.ts';
import { securityLine } from '../security/agreements.ts';
import { inFullAutark } from '../security/full-autark.ts';
import { deviceHint, deviceState } from '../system/device-info.ts';
import { cleanLabel, linkedPcs } from './setup-facts.ts';
import '../contracts/apps.ts'; // RuntimeServices.apps (the connected-apps line)

/** The most of a kind one line names (beyond: "+N more"). */
const MAX = { companies: 6, devices: 10, people: 8, agents: 16, signIn: 3, apps: 6 } as const;

/** The OS facts the section names (tests pass their own). */
export interface SystemFacts { platform: NodeJS.Platform; version: string; hostname: string }

export function systemFacts(): SystemFacts {
  let version = '';
  try { version = os.version(); } catch { /* older runtimes */ }
  return { platform: process.platform, version, hostname: os.hostname() };
}

function safe<T>(read: () => T, fallback: T): T {
  try { return read(); } catch { return fallback; }
}

/** The tool names this mode offers the agent (the turn's own rule, so the prompt never names a missing tool). */
export function offeredTools(services: RuntimeServices, agent: Agent, mode: ModeInfo): ReadonlySet<string> {
  return safe(() => new Set(services.tools.specsFor(agent, mode).map((spec) => spec.name)), new Set<string>());
}

/** "Windows 11 Pro", "macOS", "Linux". */
export function osName(system: SystemFacts): string {
  if (system.platform === 'win32') return system.version.trim() || 'Windows';
  if (system.platform === 'darwin') return 'macOS';
  if (system.platform === 'linux') return 'Linux';
  return system.version.trim() || system.platform;
}

/** Whether the turn's engine reads, searches and browses with tools of its own (caps.ownTools: Claude Code, Codex, ACP agents). */
export function ownFileTools(services: RuntimeServices, engine?: EngineId): boolean {
  if (!engine) return false;
  try { return services.engines.get(engine).caps.ownTools === true; } catch { return false; }
}

/** The first `max` items, and how many more there are (with the tool that lists them). */
function capped(items: readonly string[], max: number, joiner: string, more = ''): string {
  const rest = items.length - max;
  return `${items.slice(0, max).join(joiner)}${rest > 0 ? ` +${rest} more${more ? ` (${more})` : ''}` : ''}`;
}

/** "Owns app fixes" → "owns app fixes"; "UI designer" and "CEO" stay. */
const inSentence = (text: string): string => (/^\p{Lu}\p{Ll}/u.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);

// ---- where ----

/** "# Where I am" and its first paragraph. */
export function whereSection(services: RuntimeServices, system: SystemFacts = systemFacts()): string {
  const reading = safe(() => services.deviceInfo?.read(), undefined);
  const self = safe(() => services.numbers?.self(), undefined);
  const name = (self && safe(() => services.numbers?.device(self.device)?.name, undefined)) || system.hostname;
  const state = [osName(system), reading && deviceState(reading)].filter(Boolean).join('; ');
  // CEO 21.12.2026: by name, never by folder (company-3); two of the same name by the day each was made (companyNames).
  const companies = safe(() => companiesOfUser(services.host.app), []);
  const names = companyNames(companies.map((company) => ({ ...company, label: cleanLabel(company.label) })));
  const at = companies.findIndex((company) => company.current);
  const own = at >= 0 ? cleanLabel(companies[at].label) : cleanLabel(safe(() => companyLabel(services.settings.get().profile), companyLabel(undefined)));
  const label = at >= 0 ? names[at] : own;
  const others = companies.flatMap((company, i) => (company.current ? [] : [`${cleanLabel(company.label).toLowerCase() === own.toLowerCase() ? 'another ' : ''}${names[i]}`]));
  return [
    '# Where I am',
    [
      `I am working on the PC ${cleanLabel(name)} (${state}), in the company ${label}.`,
      safe(() => {
        const settings = services.settings.get();
        return !deviceUseText(settings) && pcUseOf(securityOf(settings)) === 'team';
      }, false) ? "This PC is the team's own machine, ours to set up and clean as the work needs." : '',
      others.length ? `This Autark system holds ${others.length + 1} companies on this PC; the ${others.length > 1 ? 'others are' : 'other is'} ${listed(others, MAX.companies)}.` : '',
      reading ? deviceHint(reading) : '',
    ].filter(Boolean).join(' '),
  ].join('\n');
}

/** "A", "A and B", "A, B and C", "A, B +3 more". */
function listed(items: readonly string[], max: number): string {
  if (items.length > max || items.length < 2) return capped(items, max, ', ');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

// ---- around ----

export interface AroundInput {
  agent: Agent;
  /** The agent's own mode (its tool offer: which connected apps it reaches). */
  mode?: ModeInfo;
  /** A split's turn: never in Full Autark. */
  split?: boolean;
}

/** One reading for both the mode line and the work shown to a lead. */
export function fullHere(services: RuntimeServices, input: AroundInput): boolean {
  return !input.split && safe(() => inFullAutark(services, input.agent.id), false);
}

/** The rest of "# Where I am", one line per subject: nothing here quotes a text somebody else wrote. */
export function aroundSection(services: RuntimeServices, input: AroundInput, selected: string[] = [], full = fullHere(services, input)): string {
  const { agent } = input;
  const security = safe(() => securityOf(services.settings.get()), securityOf(undefined));
  return [
    safe(() => numbersLine(services, agent), ''),
    `Whatever a person sets in the app is a file in the data folder, which I can read ${security.mode === 'trust' ? 'and change there as well' : 'there as well'}.`,
    securityLine({ security, full }, selected),
  ].filter(Boolean).join('\n');
}

/** "# Who and what is here": people and agents, what needs a look, the connected apps; '' when there is none of it. */
export function companySection(services: RuntimeServices, { agent, mode }: Omit<AroundInput, 'split'>): string {
  const offered = mode ? offeredTools(services, agent, mode) : new Set<string>();
  const lines = [
    safe(() => peopleLine(services, agent), ''),
    safe(() => devicesLine(services), ''),
    safe(() => foldersLine(services, agent), ''),
    signInLine(services, offered),
    safe(() => problemLine(services), ''),
    appsLine(services, agent, offered),
  ].filter(Boolean);
  return lines.length ? ['# Who and what is here', ...lines].join('\n') : '';
}

const PHONE_USE: Readonly<Record<NonNullable<LinkedPhone['use']>, string>> = { on: 'phone use on', off: 'phone use off', away: 'not connected' };

/**
 * "PCs: teydra-server (device 1), laptop (device 3, online). Phones: Pixel (device 4, phone use on), one more over ADB on this
 * PC (<serial>). Removed: old phone (device 2)." The removed ones, newest first, because their numbers still stand at older lines.
 */
export function devicesLine(services: RuntimeServices): string {
  const all = services.numbers?.devices({ withRemoved: true }) ?? [];
  const devices = all.filter((device) => device.removedAt === undefined);
  const removed = all.filter((device) => device.removedAt !== undefined).sort((a, b) => b.removedAt! - a.removedAt!)
    .map((device) => `${cleanLabel(device.name)} (device ${device.n})`);
  const self = services.numbers?.self();
  const pcs = safe(() => linkedPcs(services), []);
  const phones = safe(() => linkedPhones(services), []);
  const one = (device: DeviceEntry): string => {
    const states = [`device ${device.n}`, ...stateOf(device)];
    const owner = device.user !== self?.user ? services.numbers?.user(device.user) : undefined;
    if (owner && owner.role !== 'ceo') states.push(`${cleanLabel(owner.name)}'s`);
    if (device.commOnly) states.push('agents off');
    return `${cleanLabel(device.name)} (${states.join(', ')})`;
  };
  const stateOf = (device: DeviceEntry): string[] => {
    if (device.n === self?.device) return [];
    if (device.kind === 'pc') {
      const linked = pcs.find((pc) => pc.n === device.n);
      return linked ? [linked.online ? 'online' : 'offline'] : [];
    }
    const phone = device.kind === 'phone' ? phones.find((entry) => entry.via === 'app' && entry.id === device.ref) : undefined;
    return phone ? [phone.pc ? `on ${cleanLabel(phone.pc)}` : PHONE_USE[phone.use ?? 'away']] : [];
  };
  const kinds = (['pc', 'phone', 'web'] as const).map((kind) => devices.filter((device) => device.kind === kind).map(one));
  const adb = adbPhones(phones.filter((phone) => phone.via === 'adb'), kinds[1].length > 0);
  if (adb) kinds[1].push(adb);
  const titles = ['PCs', 'Phones', 'Browsers', 'Removed'];
  return [...kinds, removed].flatMap((names, i) => (names.length ? [`${titles[i]}: ${capped(names, MAX.devices, ', ', 'devices.list')}.`] : [])).join(' ');
}

/** "one more over ADB on this PC (<serial>)", "2 more over ADB (<serial> on this PC, <serial> on laptop)". */
function adbPhones(phones: readonly LinkedPhone[], beside: boolean): string {
  if (!phones.length) return '';
  const count = `${phones.length === 1 ? 'one' : phones.length}${beside ? ' more' : ''} over ADB`;
  const where = (phone: LinkedPhone) => `on ${phone.pc ? cleanLabel(phone.pc) : 'this PC'}`;
  const places = new Set(phones.map(where));
  if (places.size === 1) return `${count} ${where(phones[0])} (${phones.map((phone) => cleanLabel(phone.name)).join(', ')})`;
  return `${count} (${phones.map((phone) => `${cleanLabel(phone.name)} ${where(phone)}`).join(', ')})`;
}

type Member = Pick<UserEntry, 'n' | 'kind' | 'name' | 'role' | 'manager' | 'ref' | 'title'>;

/** The active users; without the numbers service (a test profile) the person and the agents as the org has them. */
function members(services: RuntimeServices): Member[] {
  const users = services.numbers?.users().filter((user) => user.status === 'active');
  if (users?.length) return users;
  const agents = safe(() => services.org.list(), []);
  const numberOf = (id: string | undefined): number | undefined => (id ? agents.findIndex((agent) => agent.id === id) + 2 || undefined : undefined);
  return [
    { n: 1, kind: 'human', role: 'ceo', ref: 'human', name: safe(() => services.settings.get().profile.name?.trim(), undefined) || 'the person' },
    ...agents.map((agent, i): Member => ({ n: i + 2, kind: 'ai', role: 'member', ref: agent.id, name: agent.name, title: agent.role, manager: numberOf(agent.managerId) })),
  ];
}

/** "People: Noah (user 1), CEO, to whom I report. Agents: Builder (user 3), owns app fixes, reports to me; Ida (user 4), researcher, reports to Noah." */
export function peopleLine(services: RuntimeServices, agent: Pick<Agent, 'id' | 'managerId'>): string {
  const users = members(services);
  const ceo = users.find((user) => user.kind === 'human' && user.role === 'ceo');
  const me = users.find((user) => user.ref === agent.id);
  const byNumber = (n: number | undefined): Member | undefined => users.find((user) => user.n === n);
  const leadOf = (user: Member): Member | undefined => (user === ceo ? undefined : byNumber(user.manager) ?? (user.kind === 'ai' ? ceo : undefined));
  const myLead = me ? leadOf(me) : ceo;
  const tie = (user: Member): string => {
    if (user === myLead) return 'to whom I report';
    const lead = leadOf(user);
    if (!lead) return '';
    return `reports to ${lead === me ? 'me' : lead.name}`;
  };
  const titleOf = (user: Member): string => {
    const title = user.title?.trim() ?? '';
    if (user !== ceo) return inSentence(title);
    return /ceo/i.test(title) || !title ? title || 'CEO' : `CEO, ${inSentence(title)}`;
  };
  const numbered = Boolean(services.numbers?.self());
  const one = (user: Member): string => [`${cleanLabel(user.name)}${numbered ? ` (user ${user.n})` : ''}`, titleOf(user), tie(user)].filter(Boolean).join(', ');
  const near = (user: Member): number => (user === myLead ? 0 : leadOf(user) === me && me ? 1 : 2);
  const of = (kind: UserEntry['kind']): string[] => users.filter((user) => user.kind === kind && user !== me).sort((a, b) => near(a) - near(b) || a.n - b.n).map(one);
  const people = of('human');
  const agents = of('ai');
  return [
    people.length ? `People: ${capped(people, MAX.people, '; ', 'people.list')}.` : '',
    agents.length ? `Agents: ${capped(agents, MAX.agents, '; ', 'agents.list')}.` : '',
  ].filter(Boolean).join(' ');
}

/** The one scheme every id here follows (shared/stamp.ts, message-ref.ts), said once beside the numbers it is made of; '' without the numbers service. */
export function numbersLine(services: RuntimeServices, agent: Pick<Agent, 'id'>): string {
  if (!services.numbers?.self()) return '';
  const me = members(services).find((user) => user.ref === agent.id)?.n;
  return `${me ? `I am user ${me}. ` : ''}An id is user.device.count: 1.3.58 is the 58th thing user 1 made on device 3, 1.3.58 #12 line 12 in it when it is a chat, and 1.3 behind a person's name or after "read" is user 1 on device 3, the device they wrote or read it on.`;
}

/** "Folders here: the company's data in <data> (README.md maps it; workspace holds the team's work, agents\1.1.1 my own files, tmp what I need only for a while …) and the CEO's own files in <home>." files.delete keeps the agent folder and every backup copies it; in tmp neither holds (files/delete-zones.ts, portability/backup.ts). */
export function foldersLine(services: RuntimeServices, agent: Pick<Agent, 'id'>, home: string = os.homedir()): string {
  const { data, workspace, temp } = services.paths;
  const inside = (folder: string): string => {
    const rel = path.relative(data, folder);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : folder;
  };
  const self = safe(() => services.numbers?.self(), undefined);
  const owner = self && services.numbers?.user(self.user);
  const whose = owner && owner.role !== 'ceo' ? `${cleanLabel(owner.name)}'s` : "the CEO's";
  return `Folders here: the company's data in ${data} (${ROOT_README} maps it; ${inside(workspace)} holds the team's work, ${inside(agentFolder(data, agent.id))} my own files, ${inside(temp)} what I need only for a while, such as test runs, downloads and builds: there I can delete it again) and ${whose} own files in ${home}, where what I make for them goes too, beside what it belongs to.`;
}

/** The system's state, only while a part of it is not all right (root/status.ts; the details are in its file). */
function problemLine(services: RuntimeServices): string {
  const line = services.status?.line() ?? '';
  return /^System: all parts ok\b/.test(line) ? '' : line;
}

/** "Accounts needing sign-in: …" (labels only; '' when none). */
export function signInLine(services: RuntimeServices, offered: ReadonlySet<string>): string {
  const waiting = safe(() => services.accounts.list(), []).filter((account) => account.enabled !== false && account.state === 'needs_login');
  const withId = offered.has('accounts.sign_in'); // the tool's accountId
  const names = waiting.map((account) => `${cleanLabel(account.label, account.email)} (${account.provider}${withId ? `, ${account.id}` : ''})`);
  return names.length ? `Accounts needing sign-in: ${capped(names, MAX.signIn, ', ')}.` : '';
}

/** "Connected apps: Notion (app.notion.*), …" – the apps this agent may use now (AppsService.usableBy) whose tools this turn offers. */
export function appsLine(services: RuntimeServices, agent: Agent, offered: ReadonlySet<string>): string {
  const ids = new Set([...offered].map((name) => name.split('.')).filter((parts) => parts[0] === 'app' && parts.length >= 3).map((parts) => parts[1])); // app.status is the app's own tool
  const usable = new Set(ids.size ? safe(() => services.apps?.usableBy(agent.id) ?? [], [] as string[]) : []);
  const apps = usable.size ? safe(() => services.apps?.list() ?? [], []).filter((app) => ids.has(app.id) && usable.has(app.id)) : [];
  return apps.length ? `Connected apps: ${capped(apps.map((app) => `${cleanLabel(app.name)} (app.${app.id}.*)`), MAX.apps, ', ')}.` : '';
}
