// Taking a company off this PC (owner 16.11.2026: "die Firmen nur wie Konten ... austreten ... einfach löschen, mit dann
// noch mehrmals Abfrage"). company.remove writes the removal mark (shared/model/companies.ts REMOVED_FILE) – from then on
// no list, open, wake or start takes the company (companies.ts) – lets the company end and moves its folder to the
// recycle bin, never a hard delete: Electron's trashItem aborts what the bin cannot take, and the folder then stays,
// marked, for the next start to try again. The company open here may go too: when its window shows, the next company
// opens (a running one shows itself, else the first one left starts) and this one quits; that company's sweep – at its
// start or at the second start that showed it (desktop.ts) – moves this folder once this app has ended. Another running
// company is asked to remove itself over loopback (its companies.remove: hidden, it just quits) and moved once it ended.
// The first company's folder is the app's own: its data moves into one folder beside the companies ("first – removed
// <time>") that goes to the bin, while Electron's own entries (shared/model/electron-profile.ts) and the mark stay, so
// a plain start opens the next company from then on (companies.ts startingCompany). Its workspace (<home>/Workforce)
// stays where it is, and so does this PC's logins folder beside the companies (no company). Its start at sign-in goes
// before the bin.
// Owns: the mark, the order of these steps, the sweep and the way back. Never: imports electron (desktop.ts passes the
// bin, the start registration and the notice), deletes a company's data itself, or moves a company that still runs.
// 21.12.2026: before the bin its wake helper ends too (unwake, wake-cleanup.ts): a helper still running made the folder
// again for its log, and the company came back in the list as "Unnamed company".
// 22.12.2026: the only company on this PC goes like any other; a new empty one, in a folder of its own, takes its place –
// for the same user where that one was added on this PC (root/profiles.ts ownUser does so for every other new company).
// And the bin can be undone: which folder went with which mark is kept beside the companies (BINNED_FILE), so one the
// person put back is no removal left to do – it loses its mark and is a company again (returnedCompanies, at every start
// before a company is picked, and before every sweep); the first company's data returns to the app's own folder.
// 27.12.2026: an add that is stopped while it fills is asked before it is marked: only the company can say its goodbye, and it
// decides its own removal together with that (host/stop-mark.ts). What it could not tell yet is written down beside the
// companies before its folder goes to the bin.
// 28.12.2026 (behind lastCompany, shared/model/my-id.ts): whoever's last company goes stays the same person. Under one lock of
// all companies it is looked at whether this is still the folder that was meant, whose it is and what else that very id has
// here; with no company left their home is made, and then the mark appears in one step, naming them. The mark is the decision,
// also a stop's, which the company takes by itself: what follows from it (companies.ts settleRemovals) is done here, at the
// next plain start or before the bin, whichever comes first. So a cut leaves the company or the home, never neither.

import { commitStop } from '../host/company-loading.ts';
import { bindingIn, homeIn, removedUser } from '../host/home-folder.ts';
import { apart, companyOwnership } from '../host/company-ownership.ts';
import { withdrawBeforeBin } from '../host/leave-withdrawal.ts';
import { persistChanges } from '../host/replacement-durability.ts';
import { again } from '../host/user-home.ts';
import { handOver, LEAVING_DIR, stopWaits } from '../host/stop-mark.ts';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { HostOps } from '../shared/api/host-bridge.ts';
import { WorkforceError } from '../shared/errors.ts';
import { timersOf, type TimerHooks } from './timers.ts';
import { FIRST_FOLDER, folderOf, isCompanyId, LOCAL_PROFILE_FILE, REMOVED_FILE } from '../shared/model/companies.ts';
import { LOCAL_USERS_ON } from '../shared/model/local-user-picker.ts';
import { isElectronProfileEntry } from '../shared/model/electron-profile.ts';
import { staysHome } from '../shared/model/my-id.ts';
import { companyArgs, folders, foldersOf, isCompanyToOpen, isRemoved, newCompanyFolder, ourFolders, removedPerson, runtimeOf, settleAlone, settleRemovals, toOpen } from './companies.ts';
import { makeHome, stamp as folderStamp } from './first-home.ts';
import { BACKGROUND_FLAG } from './launcher.ts';

type Companies = { first: string; dir: string };

export interface RemoveDeps extends TimerHooks {
  companies: Companies;
  current: string | null; // this process's company
  now(): number;
  visible(): boolean; // this company's window shows: the person removed it from here
  spawn(args: string[]): void; // starts another company, or shows it where it runs
  quit(): void; // this app; called on the next tick, after the answer went out
  call(dir: string, id: string | null, stop?: string): Promise<boolean>; // asks another running company to remove itself (companies.ts callCompany); stop: only as this stopped add
  sweep(): void; // sweepRemoved in the background
  usersOn?: boolean; // LOCAL_USERS_ON, a test sets it
}

/** A removal asked for this recently is told when it fails; an older mark's next try only goes into the log. */
const TOLD_MS = 10 * 60_000;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const isDir = (dir: string): boolean => { try { return statSync(dir).isDirectory(); } catch { return false; } };
const folderFor = (companies: Companies, id: string | null): string => (id === null ? companies.first : path.join(companies.dir, id));

/** The new company in the last one's place, bound to that one's user if they were added here; else it names nobody, as ever. */
function inItsPlace(dir: string, gone: string, usersOn: boolean): string {
  const next = newCompanyFolder(dir);
  if (!usersOn) return next;
  try {
    const { id, storeId } = JSON.parse(readFileSync(path.join(gone, LOCAL_PROFILE_FILE), 'utf8')) as { id?: unknown; storeId?: unknown };
    if (typeof id === 'string' && UUID.test(id) && typeof storeId === 'string' && isDir(path.join(dir, '.profiles', 'local', id))) {
      writeFileSync(path.join(dir, next, LOCAL_PROFILE_FILE), JSON.stringify({ id, storeId }), { flag: 'wx' });
    }
  } catch { /* nobody it can name */ }
  return next;
}

const BUSY_MS = 100;
/** How long the decision waits for its turn: a full disk queue held the lock up to 2.7 s (measured 29.12.2026). With all
 * that follows it stays under the 15 s after which the runtime takes the company for one that stays. */
const DECIDE_MS = 4_500;
/** What the next start does as well waits less: another company that is asked to go has 5 s to answer (callCompany). */
const SETTLE_MS = 2_000;

/** One decision at a time over all companies here. Others hold this lock only for moments. */
async function alone<T>(deps: RemoveDeps, patience: number, decide: () => T): Promise<T> {
  mkdirSync(deps.companies.dir, { recursive: true, mode: 0o700 });
  let root: ReturnType<typeof companyOwnership> | undefined;
  for (let waited = 0; !root;) {
    try { root = companyOwnership(deps.companies.dir, 'exclusive'); } catch (cause) {
      if (waited >= patience) throw new WorkforceError('unavailable', 'Autark is busy with another company. Please try again in a moment.', { cause });
      const pause = apart(BUSY_MS);
      await new Promise<void>((resolve) => { timersOf(deps).set(resolve, pause); });
      waited += pause;
    }
  }
  using held = root; void held;
  return decide();
}

/** Before the company `id` is marked: who stays without one, their home made. Undefined: they have a company left.
 * Only the very same id is the same person. Who cannot be told from the folder is asked, in a home of nobody yet. */
function keepPerson(companies: Companies, id: string | null): string | undefined {
  const dir = folderFor(companies, id);
  let person: { user: string; storeId: string } | undefined;
  try { person = again(() => bindingIn(dir)); } catch { /* unreadable: no guess */ }
  if (person) {
    const theirs = foldersOf(companies, person.user);
    if (theirs.ready.some((other) => other !== id)) return;
    if (!theirs.homes.length) makeHome(companies.dir, person);
    return person.user;
  }
  if (ourFolders(companies, dir).some((other) => other !== id && isCompanyToOpen(companies, other))) return;
  const user = randomUUID();
  makeHome(companies.dir, { user, storeId: user });
  return user;
}

const gone = () => new WorkforceError('not_found', 'There is no company with this id on this PC (companies.list).');
/** `moves`: `born` may be no creation time; `binding` then tells more. */
interface Generation { at: string; born: bigint; moves: boolean; binding?: string }
/** Which folder it is, not just its name, which a new company can get again. Undefined: there is none. */
function generation(dir: string): Generation | undefined {
  try {
    const { dev, ino, birthtimeNs: born, ctimeNs } = lstatSync(dir, { bigint: true });
    const found = { at: `${dev}:${ino}`, born, moves: born === ctimeNs };
    try { return found.moves ? { ...found, binding: folderStamp(path.join(dir, LOCAL_PROFILE_FILE)) } : found; } catch { return found; }
  } catch { return undefined; }
}
/** Some systems keep no creation time: Node then gives the last change, which our own file in the folder moves. The
 * binding, which a new company writes anew, tells the two apart there. */
function isStill(dir: string, meant: Generation | undefined): boolean {
  const now = generation(dir);
  return !!now && !!meant && now.at === meant.at
    && (now.born === meant.born || (now.moves && meant.moves && now.binding === meant.binding));
}

/** Before it is linked as the mark. The sweep takes one that a cut left behind: the mark must be a file with one name. */
const REMOVING = '.removing-';

/** The mark, whole and in one step, in the very folder that was meant: linking a file that lies in it finds no other one. A
 * mark that is there already, such as a stop's with what it still owes, stays as it is. Throws only while there is none. */
function publishMark(dir: string, meant: Generation, text: string): void {
  const file = path.join(dir, REMOVED_FILE);
  const temp = path.join(dir, REMOVING + randomUUID());
  const whole = { flag: 'wx', mode: 0o600, flush: true };
  try {
    writeFileSync(temp, text, whole);
    if (!isStill(dir, meant) || homeIn(dir)) throw gone();
    try { linkSync(temp, file); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw gone();
      if (!existsSync(file)) writeFileSync(file, text, whole); // a drive without hard links
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw gone();
    if (!isStill(dir, meant) || !isRemoved(dir)) throw error;
  } finally { try { rmSync(temp, { force: true }); } catch { /* the sweep takes it */ } }
  try { persistChanges([], [dir]); } catch { /* it is decided: from now on every app here reads it */ }
}

/** Where the window of the removed company `dir` goes, looked up only now: a company of the very same person, else one of
 * the same local user (ourFolders), a running one first; else that person's home. Undefined: a plain start has to find out. */
function whereNext(companies: Companies, dir: string): string | null | undefined {
  try {
    const person = removedPerson(dir);
    const theirs = person ? foldersOf(companies, person.user) : { ready: [], homes: [] };
    const runs = (id: string | null) => runtimeOf(folderFor(companies, id)) !== null;
    const runningFirst = (ids: Array<string | null>) => [...ids.filter(runs), ...ids.filter((id) => !runs(id))];
    return [...runningFirst(theirs.ready), ...runningFirst(ourFolders(companies, dir)).filter((id) => isCompanyToOpen(companies, id)), ...theirs.homes][0];
  } catch { return undefined; }
}

/** Host op company.remove: marks the company, then it ends (this one: after the answer) and the sweep moves its folder. */
export async function removeCompany(args: HostOps['company.remove']['args'], deps: RemoveDeps): Promise<HostOps['company.remove']['result']> {
  const raw = args as { id?: unknown; name?: unknown };
  if (raw.id !== null && !isCompanyId(raw.id)) throw new WorkforceError('bad_request', 'Invalid company id: one from companies.list, or null for the first company.');
  const id = raw.id as string | null;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : '';
  const dir = folderFor(deps.companies, id);
  const self = id === deps.current;
  const meant = generation(dir);
  if (!self && (!isDir(dir) || isRemoved(dir))) throw gone();
  const left = ourFolders(deps.companies, dir).filter((other) => other !== id);
  if (homeIn(dir)) throw new WorkforceError('bad_request', 'This is not a company yet.');
  const mark = (user?: string) => `${JSON.stringify({ at: deps.now(), ...(id === null ? removedUser(dir) : {}), ...(name ? { name } : {}), ...(user ? { stays: user } : {}) })}\n`;
  const stays = staysHome();
  if ('stop' in raw) {
    if (!self && typeof raw.stop === 'string' && runtimeOf(dir)) await deps.call(dir, id, raw.stop);
    const goes = (!self || stays) && (!isDir(dir) || isRemoved(dir)); // it decided by itself, and another sweep may have been faster
    if (!goes && !commitStop(dir, raw.stop)) {
      if (stopWaits(dir, raw.stop)) throw new WorkforceError('unavailable', 'This company is busy. Please try again in a moment.');
      throw new WorkforceError('conflict', 'This company is no longer being added.');
    }
  } else if (stays) {
    if (!isRemoved(dir)) await alone(deps, DECIDE_MS, () => {
      if (!meant || !isStill(dir, meant) || isRemoved(dir)) {
        if (self) return; // another window was faster: this one still goes
        throw gone();
      }
      if (homeIn(dir)) throw new WorkforceError('bad_request', 'This is not a company yet.');
      publishMark(dir, meant, mark(keepPerson(deps.companies, id)));
    });
  } else if (!isRemoved(dir)) writeFileSync(path.join(dir, REMOVED_FILE), mark());
  if (stays) { // it is decided: nothing holds it up any more, and what fails here the next start or the sweep does
    try { await alone(deps, SETTLE_MS, () => settleRemovals(deps.companies)); } catch { /* as above */ }
  }
  if (self) {
    const visible = deps.visible();
    const ours = stays && isStill(dir, meant) ? whereNext(deps.companies, dir) : undefined;
    const last = stays ? ours === undefined || !isCompanyToOpen(deps.companies, ours) : !left.length;
    if (visible || last) {
      try {
        const running = stays ? [] : left.filter((other) => runtimeOf(folderFor(deps.companies, other)) !== null);
        const picked = stays ? ours : toOpen(deps.companies, [...running, ...left]);
        const next = picked !== undefined || stays ? picked : inItsPlace(deps.companies.dir, dir, deps.usersOn ?? LOCAL_USERS_ON); // the first company's id is null: no ?? here
        deps.spawn([...companyArgs(next), ...(visible ? [] : [BACKGROUND_FLAG])]);
      } catch { /* the person opens it from the tray; this one still goes */ }
    }
    timersOf(deps).set(() => deps.quit(), 0);
    return { ok: true };
  }
  if (!('stop' in raw) && runtimeOf(dir)) await deps.call(dir, id);
  deps.sweep();
  return { ok: true };
}

export interface SweepDeps {
  companies: Companies;
  now(): number;
  trash(folder: string): Promise<void>; // shell.trashItem
  unregister(id: string | null, dir: string): Promise<void>; // its start at sign-in off (launcher-tasks.ts applyLauncher)
  /** 21.12.2026: its wake helper ends and the broker's registration of it goes (wake-cleanup.ts unwake) – else it makes the folder again. */
  unwake?(dir: string): Promise<void>;
  notify(title: string, body: string): void;
  log(line: string): void;
  /** How long a company may take to end and its folder to move (default 2 min), the pause between tries, the pause after its runtime ended. */
  waitMs?: number;
  pollMs?: number;
  graceMs?: number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** The mark's name (else the folder) and when it was written. */
function markOf(dir: string, id: string | null): { name: string; at?: number } {
  let mark: { name?: unknown; at?: unknown } = {};
  try { mark = JSON.parse(readFileSync(path.join(dir, REMOVED_FILE), 'utf8')) as typeof mark; } catch { /* the folder names it */ }
  const name = typeof mark.name === 'string' && mark.name.trim() ? mark.name.trim().slice(0, 80) : id ?? FIRST_FOLDER;
  return { name, ...(typeof mark.at === 'number' ? { at: mark.at } : {}) };
}

/** The first company's own entries: all but Electron's and the mark. */
const firstData = (first: string): string[] => {
  try { return readdirSync(first).filter((entry) => entry !== REMOVED_FILE && !isElectronProfileEntry(entry)); } catch { return []; }
};

/** Local time as "2026-11-16 1530" (a file name: no colon). */
function stamp(now: number): string {
  const d = new Date(now);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}${two(d.getMinutes())}`;
}

/** Beside the companies: which folder went to the bin with which mark, so one the person put back is told from one still to go. */
const BINNED_FILE = '.binned-companies.json';
const BINNED_MAX = 100;
interface Binned { folder: string; at: number }

function readBinned(dir: string): Binned[] {
  try {
    const list: unknown = JSON.parse(readFileSync(path.join(dir, BINNED_FILE), 'utf8'));
    return Array.isArray(list) ? list.filter((entry): entry is Binned => typeof entry?.folder === 'string' && path.basename(entry.folder) === entry.folder && typeof entry.at === 'number') : [];
  } catch { return []; }
}

function writeBinned(dir: string, list: Binned[]): void {
  try { writeFileSync(path.join(dir, BINNED_FILE), `${JSON.stringify(list.slice(-BINNED_MAX))}\n`); } catch { /* one put back is swept again, as before this list */ }
}

/**
 * The companies the person put back from the recycle bin: a folder with the very mark it went with loses that mark and is
 * a company again; the first company's data goes back into the app's own folder. What cannot move now is tried at the
 * next start. Never throws.
 */
export function returnedCompanies(companies: Companies, log: (line: string) => void = () => {}): void {
  for (const entry of readBinned(companies.dir)) {
    const dir = path.join(companies.dir, entry.folder);
    if (markOf(dir, entry.folder).at !== entry.at) continue; // still in the bin, or another company by now
    try {
      if (isCompanyId(entry.folder)) unlinkSync(path.join(dir, REMOVED_FILE));
      else {
        using ownership = companyOwnership(companies.first, 'exclusive');
        for (const name of firstData(dir)) renameSync(path.join(dir, name), path.join(companies.first, name));
        rmSync(path.join(companies.first, REMOVED_FILE), { force: true });
        unlinkSync(path.join(dir, REMOVED_FILE));
        rmdirSync(dir);
      }
      writeBinned(companies.dir, readBinned(companies.dir).filter((other) => other.folder !== entry.folder || other.at !== entry.at));
      log(`company ${entry.folder} is back from the recycle bin`);
    } catch (error) { log(`company ${entry.folder} from the recycle bin is not back yet: ${(error as Error)?.message ?? 'error'}`); }
  }
}

/** Moves the first company's data and a copy of its mark into "<companies>/first – removed <time>" (no company id); all or nothing. */
export function moveFirstData(companies: Companies, now: number): string {
  let holder = path.join(companies.dir, `${FIRST_FOLDER} – removed ${stamp(now)}`);
  for (let n = 2; existsSync(holder); n += 1) holder = path.join(companies.dir, `${FIRST_FOLDER} – removed ${stamp(now)} (${n})`);
  mkdirSync(holder, { recursive: true });
  const moved: string[] = [];
  try {
    for (const entry of firstData(companies.first)) {
      renameSync(path.join(companies.first, entry), path.join(holder, entry));
      moved.push(entry);
    }
    if (isRemoved(companies.first)) copyFileSync(path.join(companies.first, REMOVED_FILE), path.join(holder, REMOVED_FILE)); // it tells one put back
  } catch (error) {
    for (const entry of moved.reverse()) { try { renameSync(path.join(holder, entry), path.join(companies.first, entry)); } catch { /* it stays in the holder */ } }
    try { rmdirSync(holder); } catch { /* not empty: what could not go back stays there */ }
    throw error;
  }
  return holder;
}

/** One marked company: waits until it ended, takes its start at sign-in off, moves its folder to the bin. True when it went. */
async function sweepOne(id: string | null, deps: SweepDeps): Promise<boolean> {
  const dir = folderFor(deps.companies, id);
  const { name, at } = markOf(dir, id);
  const told = at !== undefined && deps.now() - at < TOLD_MS;
  const until = Date.now() + (deps.waitMs ?? 120_000);
  const poll = deps.pollMs ?? 1_000;
  const fail = (body: string, line: string): false => {
    deps.log(`company ${folderOf({ id })} not removed: ${line}`);
    if (told) deps.notify('Company not removed', body);
    return false;
  };
  while (runtimeOf(dir)) {
    if (Date.now() >= until) return fail(`${name} did not end, so its folder stays here. It goes to the recycle bin at the next start.`, 'it still runs');
    await sleep(poll);
  }
  await sleep(deps.graceMs ?? 3_000); // its app closes after its runtime
  for (;;) { // whose company it was is only in this folder: first that person has their place, then it goes
    try { settleAlone(deps.companies); break; } catch (error) {
      if (Date.now() >= until) return fail(`Your place without ${name} is not ready yet, so its folder stays here. Autark tries again at the next start.`, `its person is not looked after: ${(error as Error)?.message ?? 'error'}`);
      await sleep(apart(poll));
    }
  }
  const leaving = path.join(deps.companies.dir, LEAVING_DIR);
  // A sibling inspecting this very fence may briefly have a reader. Retry ownership too,
  // and retain it from the final handoff until the folder has actually moved.
  let lease: ReturnType<typeof companyOwnership> | undefined;
  for (;;) {
    try {
      lease = companyOwnership(dir, 'exclusive');
      if (!isRemoved(dir) || markOf(dir, id).at !== at) { lease.close(); return !existsSync(dir); }
      if (lease.files.includes('workforce.db')) withdrawBeforeBin(dir, leaving);
      handOver(dir, leaving);
      for (const entry of readdirSync(dir)) if (entry.startsWith(REMOVING)) rmSync(path.join(dir, entry), { force: true });
      break;
    } catch (error) {
      lease?.close();
      lease = undefined;
      if (Date.now() >= until) return fail(`Your other devices could not be told that ${name} is gone from here, so its folder stays. Autark tries again at the next start.`, `could not finish the handoff: ${(error as Error)?.message ?? 'error'}`);
      await sleep(apart(poll));
    }
  }
  using ownership = lease;
  await deps.unregister(id, dir).catch((error: unknown) => deps.log(`company ${folderOf({ id })}: start at sign-in not removed: ${(error as Error)?.message ?? 'error'}`));
  try { await deps.unwake?.(dir); } catch (error) { deps.log(`company ${folderOf({ id })}: wake helper not ended: ${(error as Error)?.message ?? 'error'}`); }
  let holder: string | undefined;
  for (;;) {
    try {
      if (id === null) holder ??= moveFirstData(deps.companies, deps.now());
      await deps.trash(holder ?? dir);
      if (at !== undefined) writeBinned(deps.companies.dir, [...readBinned(deps.companies.dir), { folder: path.basename(holder ?? dir), at }]);
      deps.log(`company ${folderOf({ id })} moved to the recycle bin`);
      deps.notify('Company removed', `${name} is in the recycle bin.`);
      return true;
    } catch (error) {
      if (id !== null && !existsSync(dir)) return true; // another start moved it meanwhile
      if (Date.now() >= until) {
        const place = holder ?? dir;
        return fail(`The recycle bin did not take ${name}. Its folder stays in ${place}.`, `${(error as Error)?.message ?? 'error'} (${place})`);
      }
      await sleep(poll);
    }
  }
}

let sweeping: Promise<unknown> = Promise.resolve();

/**
 * Moves every marked company to the recycle bin once it has ended – one sweep at a time in this app (at its start, after
 * a removal, at a second start). The person hears of each one that went, and of a failure where the removal was asked
 * for in the last minutes; an older mark's failure only goes into the log. Never throws.
 */
export function sweepRemoved(deps: SweepDeps): Promise<Array<{ id: string | null; removed: boolean }>> {
  const run = sweeping.then(async () => {
    const { first, dir } = deps.companies;
    returnedCompanies(deps.companies, deps.log);
    const marked: Array<string | null> = [
      ...(isRemoved(first) && firstData(first).length ? [null] : []),
      ...folders(dir).filter((id) => isCompanyId(id) && isRemoved(path.join(dir, id))),
    ];
    return Promise.all(marked.map(async (id) => ({ id, removed: await sweepOne(id, deps).catch(() => false) })));
  });
  sweeping = run.catch(() => undefined);
  return run.catch(() => []);
}
