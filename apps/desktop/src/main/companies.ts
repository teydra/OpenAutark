// Several companies on one PC (B-072): a company is one data folder. The first is the app's own (<appData>/Autark, as it
// always was); every other one is "<first> Companies/<id>" beside it, never inside, where the first one's backup and
// watcher would take it in. `--company=<id>` picks one before anything else (index.ts), so each company has its own
// single-instance lock, runtime, tray and window. Opening a company starts this app again with its flag, detached; a
// company that runs already shows its window ('second-instance'). 07.12.2026 (owner: companies side by side): the window it
// was asked from stays open beside it – no more switch that hides it (company-menus.ts lists every company in the
// taskbar, dock and tray). The person's emergency stop reaches the other running companies too (their
// runtime.json, owner token), and an update's relaunch of the company that pressed Update (F25: any company updates
// itself) wakes the other ones the install ended, once its own runtime is up (wakeWhenUp, 20.12.2026). B-075: an
// agent's call into another company goes runtime to runtime (runtime/root/companies.ts callCompany), not through here.
// B-078: a new company from the company menu's "+" starts with `--start=join` (startFlag; Eine-ID 22.11.2026: one way,
// the ID typed decides), so its first run opens at connecting by an ID (AppInfo.start).
// 16.11.2026: a company with the removal mark (shared/model/companies.ts REMOVED_FILE, company-remove.ts) is neither
// opened, woken nor started; a plain start whose first company was removed opens the next one (startingCompany).
// 21.12.2026: neither is a leftover folder that holds a log alone (host/company-folder.ts); "+" writes its creation mark
// into the new folder, and only that mark makes a folder without a company one in creation – never a removed company's id
// made again by whatever wrote there.
// 22.12.2026: the only company may go too; a new empty one in a folder of its own then takes its place (newCompanyFolder).
// 28.12.2026 (behind lastCompany, shared/model/my-id.ts): whoever's last company goes stays the same person. The removal
// mark is the one decision and says for whom; settleRemovals does what follows from it, as often as it is asked, and before
// a plain start picks a folder and before a marked folder goes to the bin it has to have been done.
// Owns: the folder rule, the flags, making a company folder, starting a company, the stop and the wake of the others.
// Never: imports electron, reads a company's settings (the runtime names them: runtime/root/companies.ts), quits
// anything, logs or keeps a token.

import { bindingIn, homeIn, onlyMeant, pendingHome, userOfFolder } from '../host/home-folder.ts';
import { again, homeOf } from '../host/user-home.ts';
import { personId } from '../shared/home-user.ts';
import { staysHome, userHomes } from '../shared/model/my-id.ts';
import { loadingOf } from '../host/company-loading.ts';
import { apart, companyOwnership, startupOwnership } from '../host/company-ownership.ts';
import { CREATING_FILE, holdsCompany, holdsCompanyAt } from '../host/company-folder.ts';
import { spawnDesktopApp } from '../host/child-process.ts';
import { appStart } from '../host/linux-screen.ts';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import path from 'node:path';
import type { HostOps } from '../shared/api/host-bridge.ts';
import { WorkforceError } from '../shared/errors.ts';
import { isCompanyId, isCompanyStart, isReservedFolder, nextCompanyId, parseRuntimeFile, REMOVED_FILE, RUNTIME_FILE, type CompanyStart } from '../shared/model/companies.ts';
import { countRemoval, firstHome, lastPerson, makeHome } from './first-home.ts';
import { startAfterQuit } from './app-relaunch.ts';
import { BACKGROUND_FLAG, REST_ONLY_FLAG, readRunState } from './launcher.ts';

export const COMPANY_FLAG = '--company=';
/** B-078: how a new company from the company menu's "+" starts (shared/model/companies.ts CompanyStart). */
export const START_FLAG = '--start=';
const CALL_TIMEOUT_MS = 5_000;

/**
 * The company this start is for (`--company=<id>`, the last valid one); null = the first company. A reserved folder
 * (logins, person-memory) counts as asked for, so startingCompany starts nothing for it – never the first company in its
 * place (21.12.2026: a wake helper's `--company=person-memory --background` ran a runtime there).
 */
export function companyFlag(argv: readonly string[]): string | null {
  let id: string | null = null;
  for (const arg of argv) {
    const value = arg.startsWith(COMPANY_FLAG) ? arg.slice(COMPANY_FLAG.length) : null;
    if (isCompanyId(value) || isReservedFolder(value)) id = value;
  }
  return id;
}

/** How this start was asked for (`--start=join|new`, the last valid one); undefined for a plain start. */
export function startFlag(argv: readonly string[]): CompanyStart | undefined {
  let start: CompanyStart | undefined;
  for (const arg of argv) {
    const value = arg.startsWith(START_FLAG) ? arg.slice(START_FLAG.length) : null;
    if (isCompanyStart(value)) start = value;
  }
  return start;
}

/** The arguments that start a company (none for the first). */
export function companyArgs(id: string | null | undefined): string[] {
  return id ? [`${COMPANY_FLAG}${id}`] : [];
}

/** Where the other companies live: beside the first one's folder ("…/Autark Companies"). */
export function companiesDir(first: string): string {
  return `${path.resolve(first)} Companies`;
}

export function companyDir(first: string, id: string): string {
  return path.join(companiesDir(first), id);
}

/** Does the company in `dir` carry the removal mark (company-remove.ts)? */
export const isRemoved = (dir: string): boolean => existsSync(path.join(dir, REMOVED_FILE));

/** Does the company folder `dir` hold a company that is not being removed – no leftover that holds a log alone? */
const isCompany = (dir: string): boolean => isDir(dir) && !isRemoved(dir) && holdsCompanyAt(dir);

/** The companies on this PC without the removal mark, the first one (null) first, the others by id. */
type Places = { first: string; dir: string };
const place = (companies: Places, id: string | null) => id === null ? companies.first : path.join(companies.dir, id);

function folderIds(companies: Places): Array<string | null> {
  const ids = folders(companies.dir).filter((id) => isCompanyId(id) && isCompany(path.join(companies.dir, id)));
  ids.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return [...(isRemoved(companies.first) ? [] : [null]), ...ids];
}

/** More than one company here: then every one names itself (desktop.ts). One that is still being added does not count. */
export function severalCompanies(companies: { first: string; dir: string }): boolean {
  return remainingCompanies(companies).filter((id) => !loadingOf(id === null ? companies.first : path.join(companies.dir, id))).length > 1;
}

/** Menus and counts include loading companies, not homes. */
export function remainingCompanies(companies: Places): Array<string | null> {
  const ids = folderIds(companies);
  return userHomes.on ? ids.filter((id) => !homeIn(place(companies, id))) : ids;
}

/** For start and removal only. Do not hand a window over to another user, even a running one. */
export function ourFolders(companies: Places, from: string): Array<string | null> {
  const ids = folderIds(companies);
  if (!userHomes.on) return ids;
  const own = userOfFolder(companies.dir, from);
  return own === undefined ? [] : ids.filter((id) => {
    const dir = place(companies, id);
    return !(id !== null && pendingHome(dir)) && userOfFolder(companies.dir, dir) === own;
  });
}

/** A company that can open now: no home, and none that is still being added. */
export function isReady(companies: Places, id: string | null): boolean {
  const dir = place(companies, id);
  return isCompany(dir) && !homeIn(dir) && !loadingOf(dir) && !(id !== null && pendingHome(dir));
}

/** What this very id has here, lowest first. Stricter than ourFolders, where all ids from before the registrations are one
 * user: My ID follows the id itself. A folder whose binding cannot be read is nobody's. */
export function foldersOf(companies: Places, user: string): { ready: Array<string | null>; homes: Array<string | null> } {
  const theirs = folderIds(companies).filter((id) => {
    try {
      const dir = place(companies, id);
      return bindingIn(dir)?.user === user && !onlyMeant(dir);
    } catch { return false; }
  });
  return { ready: theirs.filter((id) => isReady(companies, id)), homes: theirs.filter((id) => homeIn(place(companies, id))) };
}

/** More than ready: a company is there. A folder only meant for one, by its binding or its creation mark, is no place to go to. */
export function isCompanyToOpen(companies: Places, id: string | null): boolean {
  const dir = place(companies, id);
  try { return isReady(companies, id) && !onlyMeant(dir) && holdsCompany(readdirSync(dir), Infinity); } catch { return false; }
}

/** What a removal mark says; undefined: it is there and says nothing (cut off while it was written, or not to be read).
 * Throws when it has just gone, with its folder. */
function markIn(dir: string): { at?: unknown; stop?: unknown; stays?: unknown } | undefined {
  try { return Object(JSON.parse(again(() => readFileSync(path.join(dir, REMOVED_FILE), 'utf8')))); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw error;
    return undefined;
  }
}

/** Whose company the marked folder `dir` was: the mark names whoever stays (company-remove.ts), else its binding does. */
export function removedPerson(dir: string): { user: string; storeId: string } | undefined {
  const user = markIn(dir)?.stays;
  let bound: ReturnType<typeof bindingIn>;
  try { bound = again(() => bindingIn(dir)); } catch { /* no guess */ }
  return personId(user) && bound?.user !== user ? { user, storeId: user } : bound && { user: bound.user, storeId: bound.storeId };
}

/** The removals nobody has looked after yet, oldest first. A stop is decided by its company, which cannot look for homes; an
 * ordinary mark that names nobody left somebody with another company. */
function unsettled(companies: Places): Array<{ key: string; at: number; person: { user: string; storeId: string } }> {
  const { counted } = lastPerson(companies.dir);
  return [null, ...folders(companies.dir).filter(isCompanyId)].flatMap((id) => {
    const dir = place(companies, id);
    if (!isRemoved(dir)) return [];
    const mark = markIn(dir);
    const key = [id ?? 'first', mark?.at, mark?.stop].join(':');
    const person = !mark || mark.stop !== undefined || mark.stays !== undefined ? removedPerson(dir) : undefined;
    return person && !counted.includes(key) ? [{ key, at: Number(mark?.at) || 0, person }] : [];
  }).sort((a, b) => a.at - b.at);
}

/** What follows from the removals here: whoever has no company left has a home, and the note says who was last. Each counts
 * once. The caller holds the lock of all companies. */
export function settleRemovals(companies: Places): void {
  for (const { key, person } of unsettled(companies)) {
    const { ready, homes } = foldersOf(companies, person.user);
    if (!ready.length && !homes.length) makeHome(companies.dir, person);
    countRemoval(companies.dir, key, ready.length ? undefined : person.user);
  }
}

/** The same for who does not hold the lock; it throws while another one does. */
export function settleAlone(companies: Places): void {
  if (!staysHome() || !unsettled(companies).length) return;
  using held = companyOwnership(companies.dir, 'exclusive'); void held;
  settleRemovals(companies);
}

/** Ready in the caller's order, then the user's home, then a loading folder so a plain start still shows a window. */
export function toOpen(companies: Places, ids: Array<string | null>): string | null | undefined {
  const homes: { id: string | null; dir: string; user: string }[] = [];
  let loading: string | null | undefined;
  for (const id of ids) {
    const dir = place(companies, id);
    const mark = homeIn(dir);
    if (mark) homes.push({ id, dir, user: mark.user });
    else if (!loadingOf(dir)) return id;
    else if (loading === undefined) loading = id;
  }
  // ourFolders pins the set of this user's folders. Recheck both the mark and the binding at selection.
  const home = homeOf(homes, (user) => homes.some((folder) => folder.user === user));
  if (home && homeIn(home.dir)?.user === home.user) return home.id;
  return loading;
}

/**
 * The company this start opens (16.11.2026): the flagged one, else the first. A removed first company hands a plain start
 * to the next one left; undefined – a flagged company that is gone or being removed (its own start at sign-in, say), or
 * a reserved folder beside the companies (logins, person-memory), whatever it holds – means nothing to start.
 */
export function startingCompany(flag: string | null, companies: Places, restOnly = false, automatic = false): string | null | undefined {
  const wake = restOnly || (userHomes.on && automatic);
  if (flag !== null) {
    if (!isCompanyId(flag)) return;
    const dir = place(companies, flag);
    return isCompany(dir) && !(wake && (pendingHome(dir) || homeIn(dir))) ? flag : undefined;
  }
  const first = companies.first;
  const removed = isRemoved(first);
  const home = !removed && homeIn(first);
  if (wake) return removed || home ? undefined : null; // never redirect an automatic wake
  if (!removed && !home && !loadingOf(first)) return null;
  const ours = ourFolders(companies, first);
  const next = toOpen(companies, ours);
  const last = staysHome() ? lastPerson(companies.dir).user : undefined;
  if (last === undefined) return next ?? null;
  const theirs = foldersOf(companies, last); // no company to open: whoever took their last one off this PC is back in their own place
  return [...ours.filter((id) => isCompanyToOpen(companies, id)), ...theirs.ready, ...theirs.homes, next ?? null][0]!;
}

/** Complete the choice before Electron takes the lock: a removed first folder must not itself open again. */
export function launchCompany(flag: string | null, companies: Places, flags: { restOnly?: boolean; launcher: boolean; signIn: boolean }): string | null | undefined {
  let unsure: unknown;
  if (flag === null && !flags.restOnly && !flags.launcher && !flags.signIn) {
    for (let left = 20; ; left -= 1) { // others hold the lock only for moments
      try { settleAlone(companies); break; } catch (error) {
        if (left <= 1) { unsure = error; break; }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, apart(100));
      }
    }
  }
  const picked = startingCompany(flag, companies, flags.restOnly, flags.launcher || flags.signIn);
  // Somebody's last company went and their home is not certain: say so, rather than open another person's place or make a new one.
  if (unsure && (picked === undefined || !isReady(companies, picked))) {
    if ((unsure as WorkforceError).code !== 'conflict') throw unsure;
    throw new WorkforceError('unavailable', 'Autark is busy with another company. Please try again in a moment.');
  }
  if (picked !== null || !isRemoved(companies.first)) return picked;
  if (flags.launcher || flags.restOnly) return;
  return userHomes.on ? firstHome(companies) : newCompanyFolder(companies.dir);
}

/** What starts this app again: the AppImage itself on Linux (execPath lies in this process's own mount, which ends with
 *  it – as launcher-tasks.ts), electron <app> in development, else the executable. */
export function appCommand(args: string[], self: { execPath: string; appImage?: string; defaultApp?: boolean; argv: readonly string[] }): [string, string[]] {
  if (self.appImage) return [self.appImage, args];
  return [self.execPath, [...(self.defaultApp ? self.argv.slice(1, 2) : []), ...args]];
}

/** This app's own command with `args` (appCommand for this process) – spawnApp's, and the taskbar list's (company-menus.ts); bare: who starts it goes through appStart. */
export function selfCommand(args: string[]): [string, string[]] {
  return appCommand(args, { execPath: process.execPath, appImage: process.env.APPIMAGE || undefined, defaultApp: process.defaultApp, argv: process.argv });
}

/** Starts this app again, detached. Throws only when the OS refuses at once. */
export function spawnApp(args: string[]): void {
  const child = spawnDesktopApp(...appStart(...selfCommand(args)), { detached: true, stdio: 'ignore' });
  child.on('error', () => {}); // ENOENT/EACCES arrive as an event: unhandled, main would show an error dialog
  child.unref();
}

/** Starts this process's own company again once this process has ended (shutdown.ts `again`). Throws when that could not be prepared. */
export function startCompanyAfterQuit(id: string | null, window: boolean | 'rest', relaunch: Parameters<typeof startAfterQuit>[1], after: typeof startAfterQuit = startAfterQuit): void {
  const [execPath, args] = selfCommand([...companyArgs(id), ...(window === true ? [] : [BACKGROUND_FLAG]), ...(window === 'rest' ? [REST_ONLY_FLAG] : [])]);
  after({ platform: process.platform, pid: process.pid, execPath, args, appImage: process.env.APPIMAGE || undefined }, relaunch);
}

export interface CompanyOpenDeps {
  dir: string; // companiesDir of the first company
  current: string | null; // this process's company
  spawn(args: string[]): void;
  show(): void; // this company's window
}

/** The folder names inside `dir` (none when it is missing). */
export function folders(dir: string): string[] {
  try { return readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name); } catch { return []; }
}

function isDir(dir: string): boolean {
  try { return statSync(dir).isDirectory(); } catch { return false; }
}

/** Makes the folder of a new company (`id`: that one) and returns its id. */
export function newCompanyFolder(dir: string, id: string = nextCompanyId(folders(dir))): string {
  const folder = path.join(dir, id);
  using startup = startupOwnership(folder);
  mkdirSync(folder, { recursive: true });
  // the creation mark: without it the new app's start would take the folder for a leftover (host/company-folder.ts)
  try { writeFileSync(path.join(folder, CREATING_FILE), `${JSON.stringify({ at: Date.now() })}\n`); } catch { throw new WorkforceError('unavailable', 'The new company\'s folder could not be prepared.'); }
  return id;
}

/** Host op company.open: a new company (create; with an id that folder), the first one (no id) or one by id. */
export function openCompany(args: HostOps['company.open']['args'], deps: CompanyOpenDeps): HostOps['company.open']['result'] {
  const raw = args as { id?: unknown; create?: unknown; start?: unknown; background?: unknown };
  if (raw.create !== undefined && typeof raw.create !== 'boolean') throw new WorkforceError('bad_request', 'Invalid create.');
  if (raw.background !== undefined && typeof raw.background !== 'boolean') throw new WorkforceError('bad_request', 'Invalid background.');
  if (raw.start !== undefined && !isCompanyStart(raw.start)) throw new WorkforceError('bad_request', 'Invalid start: new or join.');
  const start = raw.create === true ? raw.start as CompanyStart | undefined : undefined; // CEO 17.12.2026 (#281): 'new' too – it skips the choice card
  if (raw.id !== undefined && raw.id !== null && !isCompanyId(raw.id)) throw new WorkforceError('bad_request', 'Invalid company id.');
  let id = (raw.id ?? null) as string | null;
  if (raw.create === true) {
    id = newCompanyFolder(deps.dir, id ?? undefined);
  } else if (id !== null && !isCompany(path.join(deps.dir, id))) {
    throw new WorkforceError('not_found', 'There is no company with this id on this PC (companies.list).');
  }
  if (id !== null && raw.background !== true && loadingOf(path.join(deps.dir, id))) throw new WorkforceError('unavailable', 'This company is still loading.');
  if (id === deps.current) {
    if (raw.background !== true) deps.show();
    return { ok: true, id };
  }
  // 07.12.2026: this window stays open – the other company's window opens beside it (or comes to the front when it runs)
  // background: a company of the person's other PC that they add to this one (runtime/remote/profile-pc.ts) – tray and runtime, no window
  try { deps.spawn([...companyArgs(id), ...(start ? [`${START_FLAG}${start}`] : []), ...(raw.background === true ? [BACKGROUND_FLAG] : [])]); } catch { throw new WorkforceError('unavailable', 'The company could not be started.'); }
  return { ok: true, id };
}

/**
 * After an update install – it ends every company, its relaunch starts only the company that pressed Update (`current`;
 * null = the first) – the other companies that were running (run-state 'running': no deliberate quit; or quit by 'update':
 * the installer's close of a company while the install ran, launcher.ts quitBy), the first one included, start again in the
 * background; one the person quit stays off. A company that still runs only gets a start
 * that quits at once (its lock). Returns the ids it started (null = the first company).
 */
export function wakeCompanies(companies: { first: string; dir: string }, current: string | null, start: (args: string[]) => void = spawnApp): Array<string | null> {
  const running = (dir: string) => { const state = readRunState(dir); return (state?.state === 'running' || state?.by === 'update') && !isRemoved(dir); };
  const woken: Array<string | null> = [
    ...(current !== null && running(companies.first) ? [null] : []),
    ...folders(companies.dir).filter(id => isCompanyId(id) && id !== current && running(path.join(companies.dir, id))),
  ];
  for (const id of woken) {
    try { start([...companyArgs(id), BACKGROUND_FLAG]); } catch { /* the next sign-in or the person starts it */ }
  }
  return woken;
}

/** How long the other companies wait after an update for the runtime of the company that pressed Update. */
export const WAKE_AFTER_UPDATE_MS = 60_000;

/**
 * 20.12.2026 (0.3.71 on studio-server): after the install all six companies started at the same moment, each copying and
 * updating its data, and the window of the company that pressed Update stood empty for a minute (its own copy took 4 s
 * alone, 26 s beside the others). The others start once this company's runtime is up – or after `limitMs`, so a runtime
 * that does not come up keeps none of them off – or when this company quits before that (`onQuit`: the next start of it
 * is no update start, so nothing would wake them later).
 */
export function wakeWhenUp(up: Promise<unknown>, wake: () => void, options: { limitMs?: number; onQuit?: (listener: () => void) => void } = {}): void {
  let woken = false;
  const once = (): void => {
    if (woken) return;
    woken = true;
    clearTimeout(limit);
    wake();
  };
  const limit = setTimeout(once, options.limitMs ?? WAKE_AFTER_UPDATE_MS);
  void up.then(once, once);
  options.onQuit?.(once);
}

/** {port, token} of a company's runtime that still runs; null otherwise (the token never goes to whatever listens on that port now). */
export function runtimeOf(dir: string): { port: number; token: string } | null {
  try {
    const found = parseRuntimeFile(readFileSync(path.join(dir, RUNTIME_FILE), 'utf8')); // a port in range and a header-safe token: request() below then never throws
    if (!found) return null;
    process.kill(found.pid, 0); // throws when that runtime is gone
    return { port: found.port, token: found.token };
  } catch { return null; }
}

/**
 * One owner call into another company's running runtime over its loopback `POST /rpc` – the emergency stop, or (16.11.2026)
 * its own removal, which ends it (company-remove.ts); true when it answered with a result. Never throws.
 */
export function callCompany(dir: string, method: 'work.stop'): Promise<boolean>;
export function callCompany(dir: string, method: 'companies.remove', params: { id: string | null; stop?: string }): Promise<boolean>;
export function callCompany(dir: string, method: string, params?: object): Promise<boolean> {
  const target = runtimeOf(dir);
  if (!target) return Promise.resolve(false);
  const body = JSON.stringify({ id: 1, method, ...(params ? { params } : {}) });
  return new Promise(resolve => {
    const req = request({
      host: '127.0.0.1', port: target.port, path: '/rpc', method: 'POST', timeout: CALL_TIMEOUT_MS, agent: false, // one-shot: no pooled socket
      headers: { Authorization: `Bearer ${target.token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => { text += chunk; });
      res.on('end', () => { try { resolve(res.statusCode === 200 && 'result' in JSON.parse(text)); } catch { resolve(false); } });
      res.on('error', () => resolve(false));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
    req.end(body);
  });
}

/** The person's emergency stop (tray, the one global shortcut) for every other company on this PC; `current` is this one's folder. */
export async function stopOtherCompanies(companies: { first: string; dir: string }, current: string): Promise<void> {
  const own = path.resolve(current);
  const all = [companies.first, ...folders(companies.dir).filter(isCompanyId).map(id => path.join(companies.dir, id))];
  await Promise.all(all.filter(dir => path.resolve(dir) !== own).map(dir => callCompany(dir, 'work.stop')));
}
