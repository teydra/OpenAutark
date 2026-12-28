// Several companies on one PC (B-072, owner 04.11.2026: "das sind nicht Accounts bei uns, sondern ... einfach neue Firmen"):
// a company is one data folder with its own chats, agents, settings, secrets and linked devices. The first is the app's
// own folder; every other one lies in "<first> Companies/<id>" beside it. companies.list names them; companies.open
// opens one: that company's window opens (it starts when it does not run) beside this one (07.12.2026: side by side, no
// more switch); every company's agents keep working with or without its window. A new company starts with the normal first run; joining another company (Eine-ID: as a new member with its company ID, or as one of my devices with my ID) is connecting
// to that company's PC (remote.connect). B-075 (owner 04.11.2026, an agent could not find the other company): the company
// asked names its own role and linked PCs in companies.list, and companies.tool runs one agent tool in it for an agent of
// another company on this PC (tools.call with company – runtime/tools/placement.ts); both runtimes reach each other over
// loopback with the owner token of the other's runtime.json (parseRuntimeFile, the same rule in main and runtime).
// 16.11.2026 (owner: "die Firmen nur wie Konten ... austreten ... löschen ... exportieren ... importieren"): companies
// are like accounts in one app. Each entry names its folder ("first", "company-2") for the app's own calls; texts never
// show it (CEO 21.12.2026): two of the same name are told apart by when each was made (companyNames). companies.remove takes one off this PC: it stops, its folder goes to the recycle bin and a removal mark
// (REMOVED_FILE) keeps it out of every list and start until then; the first one may go too once another exists – a plain
// start then opens the next one (main/company-remove.ts). companies.export writes a backup plus its secrets file into a
// chosen folder, companies.import makes such an export a new company here (runtime/portability/company.ts).
// Owns: the id and folder rules (the logins and person-memory folders beside the companies are none), the label and name rules, whose profile
// a new company takes, the runtime.json rule, the removal mark's name and the methods' contract. Never: behaviour
// (runtime/root/companies.ts lists and calls, main/companies.ts opens and stops, main/company-remove.ts removes).

import type { Offer } from './remote.ts';

/** A company's folder name: lower-case letters, digits and dashes ("company-2"). */
export const COMPANY_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Windows device names, which no folder may carry ("con", "nul", "com1" …). */
const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)$/;

/** The folder beside the companies that holds this PC's plan logins, shared by all of them (runtime/root/companies.ts loginsFolder): never a company. */
export const LOGINS_FOLDER = 'logins';
/** The folder beside the companies that keeps the person's notes PC-wide (runtime/knowledge/pc-memory.ts): never a company. */
export const PC_MEMORY_FOLDER = 'person-memory';
/** In it, one folder per user added on this PC, by their id, made with the user (runtime/root/local-users.ts). A dot name: nobody's walk over the notes goes in, an earlier version's neither. */
export const USER_NOTES_FOLDER = '.users';
/** The folder beside the companies that holds this PC's own copies of the plan CLIs, shared by all of them (runtime/accounts/programs.ts): never a company. */
export const PROGRAMS_FOLDER = 'programs';
/**
 * 21.12.2026 (a runtime ran in person-memory, listed as "Unnamed company (person-memory)", and its wake helper kept
 * starting it): the folders beside the companies that hold no company. No list, start, wake or sweep takes one for one.
 */
export const RESERVED_FOLDERS: ReadonlySet<string> = new Set([LOGINS_FOLDER, PC_MEMORY_FOLDER, PROGRAMS_FOLDER]);
/** The choice of an account is local to this PC and must never arrive via a restore. */
export const LOCAL_PROFILE_FILE = '.local-profile.json';

/** Whether `value` names one of RESERVED_FOLDERS (case ignored, as Windows does). */
export function isReservedFolder(value: unknown): value is string {
  return typeof value === 'string' && RESERVED_FOLDERS.has(value.toLowerCase());
}

export function isCompanyId(value: unknown): value is string {
  return typeof value === 'string' && COMPANY_ID.test(value) && !DEVICE_NAME.test(value) && !RESERVED_FOLDERS.has(value);
}

/** The first company's folder as lists and agents name it (its data folder is the app's own and has no company id). */
export const FIRST_FOLDER = 'first';

/** What a caller hears about a company that is not theirs to reach: the same as for one that does not exist. */
export const NO_COMPANY = 'There is no such company on this PC (companies.list).';

/** A company's folder as lists and agents name it: its id, or 'first' for the first one. */
export const folderOf = (entry: { id: string | null }): string => entry.id ?? FIRST_FOLDER;

/** The next free id: company-2, company-3, … */
export function nextCompanyId(taken: readonly string[]): string {
  for (let n = 2; ; n += 1) if (!taken.includes(`company-${n}`)) return `company-${n}`;
}

/** 16.11.2026: the mark in a company's folder that it is being removed from this PC ({at, name}); main/company-remove.ts. */
export const REMOVED_FILE = 'company-removed.json';

/** The person's place in a company: its owner (the CEO), or an employee of another firm whose data it holds (it joined that firm's PC as an employee). */
export type CompanyRole = 'owner' | 'employee';

/**
 * B-078: how a new company from the company menu's "+" starts (main passes it as `--start=`): its own first run ('new'),
 * or (Eine-ID 22.11.2026) connecting by an ID ('join') – a company's ID makes it a new member there, a person's ID one
 * of that person's devices; the ID decides, nobody picks a role.
 */
export type CompanyStart = 'new' | 'join';

export function isCompanyStart(value: unknown): value is CompanyStart {
  return value === 'new' || value === 'join';
}

/** A local account, never sent to another device. */
export interface LocalProfile {
  id: string;
  name: string;
  /** The name as a handle, only shown: two profiles of one name share it – `id` tells them apart. */
  username: string;
  /** A small square JPEG (data URL) of the picture – what the PC's lists show for every company of this account. */
  photo?: string;
  /** The company file `photo` was made from: the picture (settings.profile.avatarFileId, one for all the person's companies
   *  of this PC – shared/model/settings-scope.ts) it still shows while they are the same. */
  photoOf?: string;
}

export interface CompanyEntry {
  /** Local only: this user's folder, not a company. Only its own window lists it. */
  home?: true;
  /** A company from another PC: not yet open, counted or offered. */
  loading?: 'asking' | 'filling' | 'busy';
  /** Only the local desktop receives personal profiles. */
  profile?: LocalProfile;
  /** Beside `profile`, where this PC tells its users apart: that profile is a user added here, so another person than everybody
   *  else in the list. No company joins one of these or leaves it for another profile (root/profiles.ts joinProfile). */
  userAdded?: true;
  id: string | null;
  label: string;
  /** 16.11.2026: its folder (folderOf) – tells two companies of the same name apart. */
  folder: string;
  current: boolean;
  /** B-075: the person's role there – on the current entry, and on a running other one where its facts were asked. */
  role?: CompanyRole;
  /**
   * Owner 21.11.2026 ("unten drunter … ob man CEO ist oder … wie man darin heißt"): where the person is an employee, how
   * that company names them – "Designer · Kim", "CEO · Kim" for a CEO member (runtime/devices/company-facts.ts). roleLine reads it.
   */
  title?: string;
  /** B-075: its linked PCs (not removed or half-paired) and whether each is online – where `role` is named. `others`: another person's PC. */
  linkedPcs?: Array<{ name: string; online: boolean; others?: true }>;
  /** 16.11.2026: only where the others' facts were asked – whether this other company runs now. */
  running?: boolean;
  /** B-078: only on the current entry – how it was asked for (devices/connect.ts askedStart; its first run opens that way). */
  start?: CompanyStart;
  /** CEO 17.12.2026: its logo (profile.logoFileId) as a small image data URL, for the PC's own menus – tells two companies of the same name apart. */
  logo?: string;
  /** 21.12.2026: when it was made on this PC (its folder's birth time, ms) – companyNames tells two of the same name apart by it. */
  created?: number;
}

/** This company's first, then the first with an id: the one runtime/root/profiles.ts (chosen) takes for it. */
export function namedProfiles(entries: CompanyEntry[]): Map<string, LocalProfile> {
  const profiles = new Map<string, LocalProfile>();
  for (const profile of [entries.find((entry) => entry.current)?.profile, ...entries.map((entry) => entry.profile)]) {
    if (profile?.name && !profiles.has(profile.id)) profiles.set(profile.id, profile);
  }
  return profiles;
}
/**
 * CEO 20.12.2026: the user a "New company" takes without asking – this company's own when it has a name, else the only
 * named user on this PC. Several others and none of them this company's: the person picks; nobody named yet: a new user.
 */
export function knownUser(entries: CompanyEntry[]): LocalProfile | undefined {
  const own = entries.find((entry) => entry.current)?.profile;
  if (own?.name) return own;
  const named = Array.from(namedProfiles(entries).values());
  return named.length === 1 ? named[0] : undefined;
}
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

/**
 * CEO 21.12.2026 ("company-3 … soll nirgendswo mal verwendet werden"): how texts for agents and people name the companies
 * on this PC – each by its own name (its label); two of the same name (case ignored) by the day each was made here,
 * "Teydra Lab (created 20 Dec)", with the time where both are of one day and the year where it is not this one; where
 * that cannot tell them apart (no birth time, the same minute), by the order they were made in, "(made second)". Never
 * by the folder, which is this PC's detail. One name per entry, in the order of `entries`. `timeZone` (tests): default
 * this PC's.
 */
export function companyNames(entries: readonly Pick<CompanyEntry, 'label' | 'created'>[], options: { now?: number; timeZone?: string } = {}): string[] {
  const zone = (() => { try { return new Intl.DateTimeFormat('en-GB', { timeZone: options.timeZone }).resolvedOptions().timeZone; } catch { return undefined; } })();
  const format = (ms: number, parts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...parts, timeZone: zone }).format(ms);
  const thisYear = format(options.now ?? Date.now(), { year: 'numeric' });
  const day = (ms: number) => format(ms, { day: 'numeric', month: 'short', ...(format(ms, { year: 'numeric' }) === thisYear ? {} : { year: 'numeric' }) });
  const created = (i: number): number | undefined => { const at = entries[i].created; return typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : undefined; };
  const names = entries.map((entry) => entry.label.trim() || UNNAMED_COMPANY);
  const groups = new Map<string, number[]>();
  names.forEach((name, i) => groups.set(name.toLowerCase(), [...(groups.get(name.toLowerCase()) ?? []), i]));
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const days = group.map((i) => { const at = created(i); return at === undefined ? '' : day(at); });
    const notes = group.map((i, k) => {
      const at = created(i);
      if (at === undefined) return '';
      return `created ${days[k]}${days.filter((other) => other === days[k]).length > 1 ? `, ${format(at, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}` : ''}`;
    });
    const order = [...group].sort((x, y) => (created(x) ?? Infinity) - (created(y) ?? Infinity) || x - y);
    group.forEach((i, k) => {
      const note = notes[k] && notes.filter((other) => other === notes[k]).length === 1 ? notes[k] : `made ${ORDINALS[order.indexOf(i)] ?? `${order.indexOf(i) + 1}th`}`;
      names[i] = `${names[i]} (${note})`;
    });
  }
  return names;
}

/** A company's name with a note beside it: "Teydra Lab (created 20 Dec, this one)", "Acme (this one)". */
export function withNote(name: string, note: string): string {
  return name.endsWith(')') ? `${name.slice(0, -1)}, ${note})` : `${name} (${note})`;
}

/** A company name as a person or an agent may write it, for matching: case, brackets, commas, "created" and a leading "another" / "the other" ignored. */
export function nameKey(value: string): string {
  return value.toLowerCase().replace(/[(),;:]/g, ' ').replace(/\bcreated\b/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(another|the other) /, '');
}

/**
 * The companies `wanted` names among `entries` (`names`: their companyNames): its name as given there ("Teydra Lab
 * (created 20 Dec)", "Teydra Lab, created 20 Dec"), else its own name, where "another …" / "the other …" leaves this
 * one out; a folder ("company-3") still names its company for older callers, though no text offers it.
 */
export function companiesNamed<T extends Pick<CompanyEntry, 'label' | 'folder' | 'current' | 'created'>>(entries: readonly T[], wanted: string, names: readonly string[] = companyNames(entries)): T[] {
  const key = nameKey(wanted);
  if (!key) return [];
  const byName = entries.filter((_, i) => nameKey(names[i] ?? '') === key);
  if (byName.length) return byName;
  const byFolder = entries.filter((entry) => entry.folder === wanted.trim().toLowerCase());
  if (byFolder.length) return byFolder;
  const byLabel = entries.filter((entry) => nameKey(entry.label) === key);
  return /^(another|the other)\s/i.test(wanted.trim()) ? byLabel.filter((entry) => !entry.current) : byLabel;
}

/** The small line under a company in the profile menu: "CEO" where it is the person's own, else how that company names them. */
export function roleLine(entry: Pick<CompanyEntry, 'role' | 'title'>): string {
  if (entry.role === 'owner') return 'CEO';
  if (entry.role === 'employee') return entry.title || 'Employee';
  return '';
}

/** What a company is called while nobody named it: the folder's own name ("company-3", "first"), as this PC once saved it.
 *  "Company 2" with a space is a name an owner can give (S9 16.12.2026: it showed as "Unnamed company"). */
const PLACEHOLDER_NAME = /^(company-\d+|first( company)?|unnamed company)$/i;

/**
 * The name a company's owner gave it (profile.company), cut to 80, or '' where there is none: empty, or only what this
 * PC called it before a name was set ("company-3" – older builds sent the folder, or the person's name, as the company's
 * name). Never the person's name and never the folder: this is what a joining device may take as the employer's name.
 */
export function explicitCompanyName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim().slice(0, 80) : '';
  return PLACEHOLDER_NAME.test(name) ? '' : name;
}

/**
 * CEO 17.12.2026: what a company without a name of its own is called – one neutral line, never numbered. The folder
 * (company-3) is this PC's detail and differs per device, so it never becomes a name; companies are told apart by their
 * id (the folder on this PC, the company key across devices) and, for the eye, by their logo.
 */
export const UNNAMED_COMPANY = 'Unnamed company';

/** A company's name as lists and the head show it: its own name (explicitCompanyName), else UNNAMED_COMPANY – never the person's name or the folder. */
export function companyLabel(profile: { company?: unknown } | null | undefined): string {
  return explicitCompanyName(profile?.company) || UNNAMED_COMPANY;
}

/** A display-only label: the name, or UNNAMED_COMPANY for none, a folder or an old placeholder. */
export function companyMenuName(label: string | null | undefined, folder?: string): string {
  return label !== folder && explicitCompanyName(label) || UNNAMED_COMPANY;
}

/** The line under a company in the menu: the person's role there. Two companies of the same name get no number – their logos tell them apart. */
export function companyDetail(entry: Pick<CompanyEntry, 'role' | 'title'>): string {
  return roleLine(entry);
}

/** The file a company's runtime writes once it listens: {port, token, pid} (runtime/main.ts). */
export const RUNTIME_FILE = 'runtime.json';

/** runtime.json's text as {port, token, pid} – a port in range and a header-safe token –, else null. */
export function parseRuntimeFile(text: string): { port: number; token: string; pid: number } | null {
  try {
    const { port, token, pid } = JSON.parse(text) as { port?: unknown; token?: unknown; pid?: unknown };
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65_535) return null;
    if (typeof token !== 'string' || !/^[\x21-\x7e]{1,512}$/.test(token) || typeof pid !== 'number' || !Number.isInteger(pid)) return null;
    return { port, token, pid };
  } catch {
    return null;
  }
}

/** B-075: one agent tool call another company on this PC sends here (its registry checked it there; `from` is its name;
 *  `callId`, Einfach-Runde 2 point 24: its call id there – a resend gets its result here; `folder` and `proof`, on a PC with
 *  several users: which company sends it, signed – runtime/root/company-caller.ts). */
export interface CompanyToolCall {
  name: string;
  args?: Record<string, unknown>;
  agentId: string;
  agentName?: string;
  runId: string;
  callId?: string;
  mode?: string;
  from?: string;
  folder?: string;
  proof?: string;
}

/** Pick a profile before opening either a named company or the join screen (`code`: the other side's or its QR's link, handed to its Connect card).
 * `own`: for the user of the company this is asked in, never a new one – a profileId or name then only says how they are known. */
export type ProfileCompanyInput = ({ company: string; start?: never; code?: never } | { start: 'join'; company?: never; code?: string })
  & { profileId?: string; name?: string; photo?: string; own?: boolean };

/** Main's local picker. No store, company folder, picture source or current-company state. */
export type LocalUserCard = Pick<LocalProfile, 'id' | 'name' | 'photo'>;
export interface LocalUserHome {
  profile: LocalUserCard;
  home?: string | null;
  companies: Pick<CompanyEntry, 'id' | 'label' | 'created'>[];
}
export type LocalUserStart = { profileId: string; company: string } | { profileId: string; start: 'join'; code: string };

declare module '../api/methods.ts' {
  interface Methods {
    /**
     * B-072: the companies on this PC, the first one first; empty where there are none (a test profile, headless). B-075:
     * the current one with its role and linked PCs. 16.11.2026: `facts` – each other company says whether it runs, and a
     * running one its own role and linked PCs (asked from it over loopback). `photoOf`: the company file a `photo`
     * thumbnail was made from (taken only while that is still this company's picture). Without `name` the name stays:
     * a window that saves only the picture must not write back the name it last read.
     */
    'profiles.save': { params: { name?: string; photo?: string | null; photoOf?: string }; result: LocalProfile };
    /** This company is the person's too: it goes to their other profile on this PC; its accounts stay where they are. */
    'profiles.join': { params: { profileId: string }; result: LocalProfile };
    'profiles.createCompany': { params: ProfileCompanyInput; result: { ok: true; id: string | null } };
    /** Main's own port only. Each action names the selection again; no global current user. */
    'localUsers.list': { params: Record<string, never>; result: { users: LocalUserCard[] } };
    'localUsers.create': { params: { name: string; photo?: string }; result: LocalUserHome };
    'localUsers.link': { params: { setup: boolean } | { profileId: string; home: string | null; setup?: true }; result: { ok: true; id: string | null } };
    'localUsers.home': { params: { profileId: string }; result: LocalUserHome };
    'localUsers.open': { params: { profileId: string; id: string | null }; result: { ok: true; id: string | null } };
    'localUsers.start': { params: LocalUserStart; result: { ok: true; id: string | null } };
    'companies.list': { params: { facts?: boolean } | void; result: { companies: CompanyEntry[] } };
    /** Stop an unfinished add here, never a finished company. */
    'myId.stopLoad': { params: { id: string; key: string; operation: string }; result: { ok: true } };
    /**
     * 23.12.2026: the companies the person has on their other devices and not on this PC (the profile menu's tiles).
     * Nothing of a company but its name and picture is here before the tap (runtime/remote/company-offers.ts).
     */
    'companies.offers': { params: void; result: { offers: Offer[] } };
    /** "Add to this device": the company is on this PC then, in the background; `ask`: it was taken out on another device, so it asks there with this code (remote.connect). */
    'companies.addHere': { params: { key: string }; result: { ok: true; id: string; loading?: true } | { ask: true; code: string } };
    /**
     * 16.11.2026: takes a company off this PC – id from companies.list, null = the first one. It stops, its start at
     * sign-in goes, and its folder moves to the recycle bin (the first one's: its data, not the app's own profile; its
     * workspace folder stays); linked PCs and phones keep their copy. The company open here goes too: the next one opens
     * and this one quits; after the only one a new, empty one does. 20.11.2026: a running company leaves first – its live
     * linked PCs drop this PC (device.bye 'left', runtime/devices/away.ts).
     */
    'companies.remove': { params: { id: string | null; stop?: string }; result: { ok: true } }; // stop: from main, for an add that is stopped (host/stop-mark.ts)
    /**
     * 21.12.2026: the person leaves a company on all their devices – id as in companies.remove; one that does not run is
     * started for it. A member leaves it (their access ends); the owner takes it off every device of theirs and the members
     * keep theirs. It goes off this PC as with companies.remove; the person's devices that are off hear it when they come
     * back, from any PC that keeps the leave or from this one (runtime/company/leaving.ts, parcels.ts).
     */
    'companies.leave': { params: { id: string | null }; result: { ok: true } };
    /**
     * 16.11.2026: exports a company (none = this one; another one exports itself while it runs or rests) into a new folder inside
     * `dir`: a backup (system.backup) plus secrets.csv with the secrets' values readable (secrets.export), so another
     * Autark opens it with companies.import. `dir` is absolute and outside the company's data folder.
     */
    'companies.export': { params: { id?: string | null; dir?: string }; result: { path: string; bytes: number; secrets: number } };
    /** 16.11.2026: makes an export (or any backup folder) a new company on this PC; its window opens and its first start puts the data in. */
    'companies.import': { params: { path: string }; result: { ok: true; id: string } };
    /**
     * B-072: opens a company – id from companies.list, null or none = the first one – or starts a new one (create: true;
     * with an id: that folder name). Its window opens beside this one, which stays open (07.12.2026). B-078: `start` with
     * create – 'join' opens the new company's first run at connecting by an ID.
     */
    'companies.open': { params: { id?: string | null; create?: boolean; start?: CompanyStart }; result: { ok: true; id: string | null } };
    /**
     * B-075: runs one agent tool here for an agent of another company on this PC (tools.call with company) and returns its
     * output, values of this company's secrets masked; refused where the person is an employee of another firm.
     */
    'companies.tool': { params: CompanyToolCall; result: { content: Array<Record<string, unknown>>; isError?: boolean; effect?: { status: 'confirmed' | 'unknown' | 'failed'; externalId?: string } } };
  }
}
