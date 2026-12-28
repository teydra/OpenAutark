// Several companies on this PC (B-072, shared/model/companies.ts): companies.list reads each company's data folder, the
// first one and every "<first> Companies/<id>/" (AppInfo.companies from main), and names it from the profile in its
// settings.json. Another company keeps its workspace in its own folder (<data>/workspace), so two companies never share
// projects, downloads or shared skills; the first keeps <home>/Workforce.
// B-075: callCompany reaches another company's running runtime on this PC – its loopback POST /rpc with the owner token
// of its runtime.json – for an agent's tool call there (tools/registry.ts) and for its own facts (tools/builtin/companies.ts).
// 16.11.2026: the plans' homes live once per PC beside the companies, in "<first> Companies/logins" (loginsFolder,
// Paths.accounts – accounts/cli-homes.ts), so every company here uses one login and deleting a company takes none with it.
// 16.11.2026: each entry names its folder ("first", "company-2"); a company with the removal mark (main/company-remove.ts)
// is no longer listed; withOtherFacts asks each other running company for its own role and linked PCs (Settings ›
// the profile menu, the agents' companies.list). 21.12.2026: nor is a leftover folder a wake helper's log line made again
// after its removal (host/company-folder.ts: one that holds nothing but logs/ and no fresh creation mark).
// 24.12.2026 (12.1.21): a company that stood still and ended itself (shared/model/company-rest.ts) looks closed, yet a call
// needs it: callResting has it started in the background and calls again. One a person closed stays closed.
// Owns: the list, a company's folder, the logins folder's place, another company's workspace folder, that loopback call and
// when a call starts a company. Never: writes into a company's folder, starts one itself (main does: main/companies.ts), logs,
// returns or keeps a token.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import path from 'node:path';
import { loadingOf } from '../../host/company-loading.ts';
import { homeIn } from '../../host/home-folder.ts';
import { holdsCompanyAt } from '../../host/company-folder.ts';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { codeLink, type PairCode } from '../../shared/company/index.ts';
import { resting } from '../../shared/model/company-rest.ts';
import { RUN_STATE_FILE, type RunState } from '../../shared/model/launch.ts';
import { WorkforceError, isErrorCode } from '../../shared/errors.ts';
import { blobParts } from '../../shared/files/serving.ts';
import { companyLabel, folderOf, isCompanyId, LOGINS_FOLDER, parseRuntimeFile, PROGRAMS_FOLDER, REMOVED_FILE, RUNTIME_FILE, type CompanyEntry } from '../../shared/model/companies.ts';
import { parseText } from '../settings/schema.ts';
import { ROOT_SETTINGS } from './layout.ts';

type CompanyApp = Pick<AppInfo, 'dataDir' | 'companies'>;

/** The profile section of a company's settings.json (none when the file is missing or unreadable). */
export function profileOf(dir: string): Record<string, unknown> | undefined {
  try {
    const profile = parseText(readFileSync(path.join(dir, ROOT_SETTINGS), 'utf8')).data?.profile;
    return profile && typeof profile === 'object' && !Array.isArray(profile) ? profile as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

/** A company's data folder: the first one for id null, else "<first> Companies/<id>"; undefined without AppInfo.companies. */
export function companyFolder(app: CompanyApp, id: string | null): string | undefined {
  const info = app.companies;
  if (!info) return undefined;
  return id === null ? info.first : path.join(info.dir, id);
}

/** This PC's one folder of plan logins, shared by its companies (Paths.accounts); undefined without AppInfo.companies (a test profile, headless). */
export function loginsFolder(app: Pick<AppInfo, 'companies'>): string | undefined {
  return app.companies ? path.join(app.companies.dir, LOGINS_FOLDER) : undefined;
}

/**
 * This PC's one folder of Autark's own CLI copies (accounts/programs.ts), shared by its companies like the logins; the
 * company's own "<data>/programs" without AppInfo.companies (a test profile, headless), so a test never shares one.
 */
export function programsFolder(app: Pick<AppInfo, 'dataDir' | 'companies'>): string {
  return path.join(app.companies ? app.companies.dir : app.dataDir, PROGRAMS_FOLDER);
}

/** When the folder `dir` was made (ms), undefined where the file system cannot say. */
function createdAt(dir: string): number | undefined {
  try { const at = statSync(dir).birthtimeMs; return Number.isFinite(at) && at > 0 ? Math.round(at) : undefined; } catch { return undefined; }
}

/**
 * Every company on this PC, the first one first, the others by id, none being removed and none of the reserved folders
 * beside them (logins, person-memory); empty without AppInfo.companies (a test profile, headless). Texts name them by
 * companyNames, never by folder.
 */
export function allFolders(app: CompanyApp): CompanyEntry[] {
  const info = app.companies;
  if (!info) return [];
  const here = path.resolve(app.dataDir);
  const entry = (id: string | null, dir: string): CompanyEntry => {
    const created = createdAt(dir);
    const loading = loadingOf(dir);
    return { id, ...(homeIn(dir) ? { home: true } : {}), ...(loading ? { loading } : {}), label: companyLabel(profileOf(dir)), folder: folderOf({ id }), current: path.resolve(dir) === here, ...(created ? { created } : {}) };
  };
  let ids: string[] = [];
  try {
    ids = readdirSync(info.dir, { withFileTypes: true }).filter((item) => item.isDirectory() && isCompanyId(item.name)).map((item) => item.name);
  } catch { /* no other company yet */ }
  ids.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const all: Array<[string | null, string]> = [[null, info.first], ...ids.map((id): [string, string] => [id, path.join(info.dir, id)])];
  return all.filter(([id, dir]) => !existsSync(path.join(dir, REMOVED_FILE)) && (id === null || path.resolve(dir) === here || holdsCompanyAt(dir))).map(([id, dir]) => entry(id, dir));
}

/** Ownership uses allFolders. Only this process needs its own home in the company list. */
export function listCompanies(app: CompanyApp): CompanyEntry[] {
  return allFolders(app).filter((entry) => entry.current || !entry.home);
}

/** A picture bigger than this stays out of the list (the menu shows the first letter then). */
const PICTURE_MAX = 2 * 1024 * 1024;
const IMAGE_TYPES: Array<[string, number[]]> = [['image/png', [0x89, 0x50, 0x4e, 0x47]], ['image/jpeg', [0xff, 0xd8, 0xff]], ['image/gif', [0x47, 0x49, 0x46]], ['image/webp', [0x52, 0x49, 0x46, 0x46]]];

/** A picture of the company in `dir` (its logo, or the person's own) as a data URL, read from its own blob store; undefined without one. */
function pictureOf(dir: string, field: 'logoFileId' | 'avatarFileId'): string | undefined {
  const id = profileOf(dir)?.[field];
  if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) return undefined;
  try {
    const bytes = readFileSync(path.join(dir, 'blobs', ...blobParts(id)));
    const type = bytes.length <= PICTURE_MAX ? (IMAGE_TYPES.find(([, magic]) => magic.every((byte, i) => bytes[i] === byte))?.[0] ?? (bytes.subarray(0, 256).toString('utf8').includes('<svg') ? 'image/svg+xml' : undefined)) : undefined;
    return type ? `data:${type};base64,${bytes.toString('base64')}` : undefined;
  } catch {
    return undefined;
  }
}

/**
 * CEO 17.12.2026: the list with each company's logo, for the PC's own menus – two companies of the same name look apart.
 * CEO 18.12.2026: and the person's picture as that company shows it (profile.avatarFileId), else the
 * account's own photo, else the open company's picture where the account is the same one – never another account's.
 */
export function withPictures(app: CompanyApp, entries: CompanyEntry[]): CompanyEntry[] {
  const face = (entry: CompanyEntry) => {
    const dir = companyFolder(app, entry.id);
    return dir ? pictureOf(dir, 'avatarFileId') : undefined;
  };
  const open = entries.find((entry) => entry.current);
  const openFace = open && face(open);
  return entries.map((entry) => {
    const dir = companyFolder(app, entry.id);
    const logo = dir ? pictureOf(dir, 'logoFileId') : undefined;
    const own = entry.profile;
    const photo = own && ((entry.current ? openFace : face(entry)) ?? own.photo ?? (own.id === open?.profile?.id ? openFace : undefined));
    return { ...entry, ...(logo ? { logo } : {}), ...(own && photo ? { profile: { ...own, photo } } : {}) };
  });
}

const ROLES = new Set(['owner', 'employee']);

/**
 * The list with each other company's own facts: whether it runs, and a running one's role and linked PCs as it names
 * them itself (its companies.list over loopback, `timeoutMs` each). The current entry stays as it is (withOwnFacts).
 */
export async function withOtherFacts(app: CompanyApp, entries: CompanyEntry[], options: { signal?: AbortSignal; timeoutMs: number }): Promise<CompanyEntry[]> {
  return Promise.all(entries.map(async (entry): Promise<CompanyEntry> => {
    const dir = entry.current || entry.home ? undefined : companyFolder(app, entry.id);
    if (!dir) return entry;
    try {
      const reply = await callCompany(dir, 'companies.list', undefined, options);
      const own = ((reply as { companies?: unknown } | null)?.companies as Array<Partial<CompanyEntry>> | undefined ?? []).find((item) => item?.current === true);
      const linked: unknown = own?.linkedPcs;
      const pcs = Array.isArray(linked)
        ? (linked as Array<{ name?: unknown; online?: unknown; others?: unknown }>).filter((pc) => typeof pc?.name === 'string' && typeof pc.online === 'boolean').map((pc) => ({ name: (pc.name as string).slice(0, 120), online: pc.online as boolean, ...(pc.others === true ? { others: true as const } : {}) }))
        : undefined;
      const title = typeof own?.title === 'string' ? own.title.slice(0, 160) : '';
      return { ...entry, running: true, ...(own?.role && ROLES.has(own.role) ? { role: own.role } : {}), ...(title ? { title } : {}), ...(pcs ? { linkedPcs: pcs } : {}) };
    } catch {
      return { ...entry, running: companyRuns(dir) };
    }
  }));
}

/**
 * The company running on this PC beside this one whose Company ID or My ID `code` is, as it says itself (remote.qr over
 * loopback, `timeoutMs` each). A code from a link that names its company's key means that company alone: two companies can have the
 * same nine digits. One that does not run cannot say.
 */
export async function companyWithCode(app: CompanyApp, code: PairCode, options: { signal?: AbortSignal; timeoutMs: number }): Promise<CompanyEntry | undefined> {
  type Shown = { code?: unknown; url?: unknown };
  const means = (shown?: Shown) => (code.company ? shown?.url === codeLink(code.digits, code.company) : shown?.code === code.digits);
  const found = await Promise.all(listCompanies(app).map(async (entry) => {
    const dir = entry.current || entry.home ? undefined : companyFolder(app, entry.id);
    if (!dir) return undefined;
    const own = await callCompany(dir, 'remote.qr', undefined, options).catch(() => undefined) as { companyId?: Shown; myId?: Shown } | null | undefined;
    return means(own?.companyId) || means(own?.myId) ? entry : undefined;
  }));
  return found.find((entry) => entry !== undefined);
}

/** Another company's workspace: <data>/workspace; undefined for the first company (the runtime's default). */
export function companyWorkspace(app: CompanyApp): string | undefined {
  const info = app.companies;
  return info && path.resolve(app.dataDir) !== path.resolve(info.first) ? path.join(app.dataDir, 'workspace') : undefined;
}

/** {port, token} of the company runtime in `dir` while its process lives; null when it does not run. */
function endpointOf(dir: string): { port: number; token: string } | null {
  try {
    const found = parseRuntimeFile(readFileSync(path.join(dir, RUNTIME_FILE), 'utf8'));
    if (!found) return null;
    process.kill(found.pid, 0); // throws when that runtime is gone
    return { port: found.port, token: found.token };
  } catch {
    return null;
  }
}

/** Does the company in `dir` run now? By its process alone: an ended one's number can be another program's by now. */
export const companyRuns = (dir: string): boolean => endpointOf(dir) !== null;

/** What the looks of one start share. `ended`: the runtime.json of a run whose port refused, so that run is over. */
export interface StartLook { ended?: string }

/**
 * Whoever would start the company in `dir` asks this: true once its port takes a connection, also while it is busy. No token goes there.
 * The next run mostly takes the same port a moment before it writes its own runtime.json: with the file of the `ended` run
 * it is not up yet, or the call after this would carry the old token.
 */
export function companyAnswers(dir: string, look: StartLook = {}, timeoutMs = 5_000): Promise<boolean> {
  const file = startFile(dir);
  const target = endpointOf(dir);
  if (!target || file === look.ended) return Promise.resolve(false);
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port: target.port });
    const done = (answers: boolean) => { socket.destroy(); resolve(answers); };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.on('error', (error: NodeJS.ErrnoException) => { if (error.code === 'ECONNREFUSED') look.ended = file; done(false); });
  });
}

function runState(dir: string): Partial<RunState> | undefined {
  try { return JSON.parse(readFileSync(path.join(dir, RUN_STATE_FILE), 'utf8')); } catch { return undefined; }
}

/** Did the company in `dir` end itself because it stood completely still? One a person closed did not. */
export function companyRests(dir: string): boolean {
  return resting(runState(dir));
}

const closed = (state: Partial<RunState> | undefined): boolean => state?.state === 'quit' && !resting(state);

/** An RPC answer's frame, undefined when the text is none. */
function replyOf(text: string): { result?: unknown; error?: { code?: unknown; message?: unknown } } | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as { result?: unknown; error?: { code?: unknown; message?: unknown } } : undefined;
  } catch {
    return undefined;
  }
}

/** callCompany did not reach that company: it does not run, and nothing happened there. */
export const notThere = (error: unknown): boolean => ((error as WorkforceError | undefined)?.details as { reachable?: boolean } | undefined)?.reachable === false;

/** How long a company that did not run has to start. */
export const START_MS = 90_000;

type Opener = { openCompany?(input: { id: string | null; background: true }): Promise<unknown> };

/** Makes `call` once a company that was just opened answers it, at the latest after `startMs`. */
export async function onceUp<T>(call: () => Promise<T>, startMs: number, signal?: AbortSignal): Promise<T> {
  for (const until = Date.now() + startMs; ;) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    try { return await call(); } catch (again) { if (!notThere(again) || Date.now() > until || signal?.aborted) throw again; }
  }
}

/** Share only the start, not a call or its signal. The child can still say "rest" long after openCompany returns. */
const starting = new Map<string, Promise<void>>();

/** runtime.json as it stands: each start writes its own pid and time into it, and it stays when the company ends. */
function startFile(dir: string): string | undefined {
  try { return readFileSync(path.join(dir, RUNTIME_FILE), 'utf8'); } catch { return undefined; }
}

/** `before`: startFile of the run that ended. Its pid can be another program's by now, so only a new file says "up". */
function startCompany(dir: string, before: string | undefined, open: () => Promise<unknown>): Promise<void> {
  const until = Date.now() + START_MS;
  let timer: ReturnType<typeof setInterval>;
  const ready = new Promise<void>((resolve, reject) => {
    timer = setInterval(() => {
      if (closed(runState(dir)) || Date.now() >= until) reject(notReached('That company did not start, so nothing ran there.'));
      else if (companyRuns(dir) && startFile(dir) !== before) resolve(); // runtime/main.ts writes runtime.json after listen()
    }, 1_000);
    open().catch(reject);
  }).finally(() => {
    clearInterval(timer);
    starting.delete(dir);
  });
  starting.set(dir, ready);
  return ready;
}

/** One caller can leave the wait without stopping it for another. */
function waitForStart(ready: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return ready;
  return new Promise<void>((resolve, reject) => {
    const stop = () => reject(notReached('Stopped before the call was sent.'));
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    ready.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** callCompany for a company that may rest: one that does starts without a window first, because this call needs it. */
export async function callResting(host: Opener, company: { id: string | null; dir: string }, method: string, params: unknown, options: { signal?: AbortSignal } = {}): Promise<unknown> {
  const { id, dir } = company;
  const call = () => callCompany(dir, method, params, options);
  const before = startFile(dir); // before the call: read after it, this could already be the new run's
  try { return await call(); } catch (error) {
    if (!notThere(error) || !host.openCompany || options.signal?.aborted) throw error;
    const state = runState(dir);
    if (closed(state)) throw error;
    let ready = starting.get(dir);
    if (!ready) {
      if (!resting(state)) throw error;
      ready = startCompany(dir, before, () => host.openCompany!({ id, background: true }));
    }
    await waitForStart(ready, options.signal);
    if (closed(runState(dir))) throw error;
  }
  return call();
}

const notReached = (message: string): WorkforceError => new WorkforceError('unavailable', message, { details: { reachable: false } });

/**
 * One owner call into the company runtime in `dir` over its loopback POST /rpc; resolves with the result. Rejects with a
 * WorkforceError: details.reachable false when nothing reached it (it does not run, the connection was refused, stopped
 * before sending); that runtime's own error as it answered it; 'unavailable' when the answer broke off (what ran there is
 * then unknown). No timeout unless `timeoutMs`: a tool's own limits and the caller's signal bound it.
 */
export function callCompany(dir: string, method: string, params: unknown, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<unknown> {
  const target = endpointOf(dir);
  if (!target) return Promise.reject(notReached('That company does not run right now, so nothing ran there. It runs once it is opened (profile menu).'));
  if (options.signal?.aborted) return Promise.reject(notReached('Stopped before the call was sent.'));
  const body = JSON.stringify({ id: 1, method, ...(params === undefined ? {} : { params }) });
  return new Promise((done, fail) => {
    // The caller's signal lives as long as its turn: its listener goes once this call settles.
    const onAbort = () => req.destroy(new WorkforceError('cancelled', 'Stopped.'));
    const resolve = (value: unknown) => { options.signal?.removeEventListener('abort', onAbort); done(value); };
    const reject = (error: WorkforceError) => { options.signal?.removeEventListener('abort', onAbort); fail(error); };
    const req = request({
      host: '127.0.0.1', port: target.port, path: '/rpc', method: 'POST', agent: false, ...(options.timeoutMs ? { timeout: options.timeoutMs } : {}),
      headers: { Authorization: `Bearer ${target.token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => { text += chunk; });
      res.on('error', () => reject(new WorkforceError('unavailable', 'The answer from that company broke off.')));
      res.on('end', () => {
        const reply = replyOf(text);
        if (reply && 'result' in reply) return resolve(reply.result);
        const code = typeof reply?.error?.code === 'string' && isErrorCode(reply.error.code) ? reply.error.code : 'internal';
        reject(new WorkforceError(code, typeof reply?.error?.message === 'string' ? reply.error.message : 'That company sent no readable answer.'));
      });
    });
    req.on('timeout', () => req.destroy(new WorkforceError('timeout', 'That company did not answer in time.')));
    req.on('error', (error: Error & { code?: unknown }) => {
      if (error instanceof WorkforceError) reject(error);
      else reject(error.code === 'ECONNREFUSED' ? notReached('That company does not take calls right now, so nothing ran there.') : new WorkforceError('unavailable', 'The call into that company broke off.'));
    });
    options.signal?.addEventListener('abort', onAbort, { once: true });
    req.end(body);
  });
}
