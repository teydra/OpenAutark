// A company of the person's other PC comes here when they tap "Add to this device" (company-offers.ts, CEO 23.12.2026; from
// 21.12.2026 until then it came by itself): it gets a folder bound to the same local profile, started in the background, and
// that new runtime gets its grant over the link of this one (account.grant). The other PC's company of that key admits it by
// its own rules, as its own person's PC (service.ts linkPc) – never an employee's PC or one that was removed. As for a phone
// of the account (profile-phone.ts), a loopback token alone never authorizes anything: each step is a random one-time ticket
// redeemed at its issuer. A follow that fails before its grant went out takes its new folder off again, so no empty company
// stays; while a database here cannot be read nothing is added, so a busy folder never gets a second copy.
// Owns: which linked PC is the person's own (ownPc), the follow of one company (its folder, start and join) and the tickets.
// Never: brings a company nobody asked for, one a folder here holds already (one follow per key at a time), or hands out
// more than a grant for one PC key.
import { setTimeout as delay } from 'node:timers/promises';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { folderOf, isCompanyId, REMOVED_FILE, type CompanyEntry } from '../../shared/model/companies.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { parseJoiner, type JoinerInfo } from '../devices/pair-proof.ts';
import type { DeviceRecord } from '../devices/repo.ts';
import type { Numbers } from '../numbers/types.ts';
import { DB_FILE } from '../portability/backup.ts';
import { callCompany, companyFolder, companyRuns, listCompanies } from '../root/companies.ts';
import { createForProfile, profileEntries } from '../root/profiles.ts';
import { writeAtomic } from '../root/text-doc.ts';
import { isMark } from '../../shared/company/index.ts';
import { keysHere, storedKey, type KeyRead } from './company-keys.ts';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;
/** This company among the person's others: the PC's companies and its own numbers. */
export interface Here { app: App; db: Db; numbers?: Numbers }
type MeshCall = (deviceId: string, method: string, params: unknown, signal?: AbortSignal, timeoutMs?: number) => Promise<unknown>;
/** What a sibling here hands its company with a ticket: the PC to admit, its person's name and the mark it is known by (devices/marks.ts). */
export interface PcApproval { pc: JoinerInfo; person: string; mark?: string }
/** A company's grant for one PC key and the device that signed it (applyGrant's holder). */
export interface PcGrant { grant: object; holder: JoinerInfo }
type Linked = Pick<DeviceRecord, 'kind' | 'publicKey' | 'revokedAt' | 'status'> | undefined;
export interface Checks { read?: (dir: string) => KeyRead; runs?: (dir: string) => boolean; call?: typeof callCompany }

/** In a folder made for a company of the other PC, until it joined: which company and which sibling brings it. */
export const FOLLOW_FILE = '.follow.json';
const LOCK_STALE_MS = 10 * 60_000;
const pending = new Map<string, PcApproval & { folder: string }>();
/** A follow under way, by its ticket; `granted`: its grant went to the new folder, which may join with it any moment. */
interface Follow { folder: string; key: string; grant(device: JoinerInfo): Promise<unknown>; granted?: true }
const follows = new Map<string, Follow>();
const deny = (): never => { throw new WorkforceError('forbidden', 'This PC cannot take the account’s companies.'); };
const errorText = (error: unknown) => String((error as Error)?.message ?? error);

/** This company and the others of its local profile here; undefined without a profile. */
export function siblings(app: App): { own: CompanyEntry; others: CompanyEntry[] } | undefined {
  const entries = profileEntries(app, listCompanies(app));
  const own = entries.find((entry) => entry.current);
  if (!own?.profile) return undefined;
  return { own, others: entries.filter((entry) => !entry.current && entry.profile?.id === own.profile!.id) };
}

export const dirOf = (app: App, entry: CompanyEntry) => companyFolder(app, entry.id)!;
/** `folder` is another company of this one's local profile here (profiles.standing asks only from there). */
export const isSibling = (app: App, folder: string): boolean => siblings(app)?.others.some((entry) => entry.folder === folder) ?? false;

/** The linked PC `record` when it is this company's own person's – listed under their number, not removed or revoked –, with its name in the list and that person's. */
export function ownPc(here: Here, record: Linked): { pub: string; name: string; person: string } | undefined {
  const { numbers } = here;
  const user = numbers?.self()?.user;
  const pub = record?.publicKey;
  if (!numbers || !user || !pub || record.kind !== 'pc' || record.revokedAt !== undefined || record.status === 'revoked') return undefined;
  const listed = numbers.deviceByKey(pub);
  const owner = numbers.user(user);
  if (!listed || listed.removedAt !== undefined || listed.user !== user || listed.kind !== 'pc' || !owner || owner.status === 'removed') return undefined;
  const person = owner.name.trim();
  return person ? { pub, name: listed.name, person } : undefined;
}

const grantOf = (reply: unknown): PcGrant => {
  const { grant, holder } = (reply ?? {}) as { grant?: unknown; holder?: unknown };
  const from = parseJoiner(holder);
  return grant && typeof grant === 'object' && from?.kind === 'pc' ? { grant, holder: from } : deny();
};

/**
 * account.grant: the grant of this PC's company `company` for the new folder (`device`, its own key) of the person's own PC,
 * through the sibling here that holds the company – it decides by its own rules (service.ts linkPc), by the name this
 * company's list has for that PC and the mark this company knows it by (`isDevice`), never by a name it gives itself.
 */
export async function grantForPc(here: Here, record: Linked, params: unknown, checks: Checks & { isDevice?(key: string, mark: string): boolean } = {}): Promise<PcGrant> {
  const { read = storedKey, runs = companyRuns, call = callCompany } = checks;
  const { company, device, mark } = (params ?? {}) as { company?: unknown; device?: unknown; mark?: unknown };
  const own = ownPc(here, record);
  const pc = parseJoiner(device);
  const mine = own ? siblings(here.app) : undefined;
  if (!own || !mine || typeof company !== 'string' || pc?.kind !== 'pc' || pc.pub === own.pub) return deny();
  const entry = mine.others.find((other) => runs(dirOf(here.app, other)) && read(dirOf(here.app, other)) === company);
  if (!entry) return deny();
  const ticket = randomBytes(32).toString('hex');
  const known = isMark(mark) && checks.isDevice?.(own.pub, mark) ? { mark } : {};
  pending.set(ticket, { pc: { ...pc, name: own.name }, person: own.person, ...known, folder: entry.folder });
  try {
    return grantOf(await call(dirOf(here.app, entry), 'profiles.linkPc', { folder: mine.own.folder, ticket }, { timeoutMs: 20_000 }));
  } finally { pending.delete(ticket); }
}

/** profiles.takePc: the ticket this company handed a sibling here, once and for that sibling only. */
export function takePc(ticket: string, folder: string): PcApproval {
  const approval = pending.get(ticket);
  if (!approval || folder !== approval.folder) return deny();
  pending.delete(ticket);
  const { pc, person, mark } = approval;
  return { pc, person, ...(mark ? { mark } : {}) };
}

/** The approval behind `ticket`, redeemed at the sibling here that issued it (`issuer`, its folder). */
export async function approvedPc(app: App, ticket: string, issuer: string, call = callCompany): Promise<PcApproval> {
  const mine = siblings(app);
  const from = mine?.others.find((entry) => entry.folder === issuer);
  if (!mine || !from) return deny();
  const reply = await call(dirOf(app, from), 'profiles.takePc', { ticket, folder: mine.own.folder }, { timeoutMs: 3000 }) as Partial<PcApproval> | null;
  const pc = parseJoiner(reply?.pc);
  return pc?.kind === 'pc' && typeof reply?.person === 'string' ? { pc, person: reply.person, ...(isMark(reply.mark) ? { mark: reply.mark } : {}) } : deny();
}

export interface FollowDeps extends Here, Checks {
  /** This company's own key (company/keys.ts pub). */
  ownKey(): string | undefined;
  /** The linked PC's methods (devices/mesh.ts call). */
  mesh: MeshCall;
  /** What this PC says it is (devices/marks.ts), so that the company knows it again. */
  mark?(): string | undefined;
  /** company.open (main/companies.ts): `create` for a folder without a database yet, in the background. */
  open(input: { id: string | null; create?: boolean; start?: 'join'; background?: boolean }): Promise<unknown>;
  log: Pick<Logger, 'info' | 'warn'>;
  /** How long the new company has to start (tests: none). */
  startMs?: number;
  /** company.remove (main/company-remove.ts): a new folder whose follow failed goes again, so no empty company stays. */
  remove?(input: { id: string }): Promise<unknown>;
}

/** The keys the companies here hold; undefined while a folder's database cannot be read: what it holds is unknown then, and a second copy of it could come. */
export function heldHere(app: App, own: string | undefined, read?: (dir: string) => KeyRead): string[] | undefined {
  const here = keysHere(app, own, read);
  return here.some((entry) => entry.unreadable) ? undefined : here.flatMap((entry) => (entry.key ? [entry.key] : []));
}

/** A folder here made for `key` before and not removed (its follow broke off): it is used again, never a second one. */
function markedFor(root: string, key: string): string | undefined {
  let ids: string[];
  try { ids = readdirSync(root).filter(isCompanyId); } catch { return undefined; }
  return ids.find((id) => !existsSync(path.join(root, id, REMOVED_FILE)) && followMarkAt(path.join(root, id))?.key === key);
}

function followMarkAt(dir: string): { key: string; from: string } | undefined {
  try {
    const mark = JSON.parse(readFileSync(path.join(dir, FOLLOW_FILE), 'utf8')) as { key?: unknown; from?: unknown } | null;
    return typeof mark?.key === 'string' && typeof mark.from === 'string' ? { key: mark.key, from: mark.from } : undefined;
  } catch { return undefined; }
}

/**
 * One follow per company key on this PC at a time, across its runtimes: a file beside the folders; an old one is a crash's.
 * Only one runtime breaks an old lock: it renames it away first (one rename wins), and a lock that turns out fresh by then –
 * another runtime broke the old one and took it meanwhile – goes back in place.
 */
export function takeLock(file: string): boolean {
  for (let tries = 0; tries < 2; tries++) {
    try { writeFileSync(file, String(Date.now()), { flag: 'wx' }); return true; } catch { /* held */ }
    try {
      if (Date.now() - statSync(file).mtimeMs < LOCK_STALE_MS) return false;
      const aside = `${file}.${randomBytes(6).toString('hex')}.old`;
      renameSync(file, aside);
      const fresh = Date.now() - statSync(aside).mtimeMs < LOCK_STALE_MS;
      if (fresh) { try { linkSync(aside, file); } catch { /* a newer one is there */ } }
      unlinkSync(aside);
      if (fresh) return false;
    } catch { /* gone meanwhile: the next try takes it */ }
  }
  return false;
}

export const NOT_ADDED = 'This company could not be added now. Try again in a moment.';
const unavailable = (text: string) => new WorkforceError('unavailable', text);

/**
 * One company of the other PC comes here: its folder (marked for it before, else a new one of this profile), started,
 * joined. Answers with the folder's id; a failure is told in words for the person who tapped.
 */
export async function followCompany(deps: FollowDeps, peer: string, key: string): Promise<string> {
  const { runs = companyRuns, call = callCompany, startMs = 30_000 } = deps;
  const root = deps.app.companies?.dir;
  const mine = siblings(deps.app);
  if (!root || !mine?.own.profile) throw unavailable('This PC cannot add a company now.');
  mkdirSync(root, { recursive: true }); // a PC with its first company only may have no folder for more yet
  const lock = path.join(root, `.follow-${createHash('sha256').update(key).digest('hex').slice(0, 16)}.lock`);
  if (!takeLock(lock)) throw unavailable('This company is being added already.');
  const ticket = randomBytes(32).toString('hex');
  let made: { id: string; dir: string } | undefined;
  let follow: Follow | undefined;
  try {
    const held = heldHere(deps.app, deps.ownKey(), deps.read); // never a second copy
    if (!held) throw unavailable('A company on this PC is busy. Try again in a moment.');
    if (held.includes(key)) throw new WorkforceError('conflict', 'This company is on this PC already.');
    const id = markedFor(root, key) ?? createForProfile(deps.app, profileEntries(deps.app, listCompanies(deps.app)), { start: 'join', profileId: mine.own.profile.id });
    const dir = path.join(root, id);
    made = { id, dir };
    writeAtomic(path.join(dir, FOLLOW_FILE), JSON.stringify({ key, from: mine.own.folder }));
    if (!runs(dir)) {
      await deps.open({ id, ...(existsSync(path.join(dir, DB_FILE)) ? {} : { create: true, start: 'join' as const }), background: true });
      for (let waited = 0; waited < startMs && !runs(dir); waited += 250) await delay(250);
    }
    follow = { folder: folderOf({ id }), key, grant: (device) => { const mark = deps.mark?.(); return deps.mesh(peer, 'account.grant', { company: key, device, ...(mark ? { mark } : {}) }, undefined, 40_000); } };
    follows.set(ticket, follow);
    await call(dir, 'profiles.followPc', { ticket, folder: mine.own.folder }, { timeoutMs: 60_000 });
    deps.log.info('a company of the person came here', { folder: folderOf({ id }) });
    return id;
  } catch (error) {
    deps.log.warn('a company of the person did not come here', { error: errorText(error) });
    follows.delete(ticket); // from here on the ticket gets no grant: the folder cannot join with it any more
    // a folder that never joined and got no grant goes again: no empty company stays in the menu or runs in the background
    if (made && !follow?.granted && existsSync(path.join(made.dir, FOLLOW_FILE)) && deps.remove) {
      await deps.remove({ id: made.id }).catch((failed: unknown) => deps.log.warn('the folder of a company that did not come stays', { folder: folderOf({ id: made!.id }), error: errorText(failed) }));
    }
    throw unavailable(NOT_ADDED);
  } finally {
    follows.delete(ticket);
    try { unlinkSync(lock); } catch { /* gone */ }
  }
}

/** profiles.takeFollow: the grant for the new folder `folder` (its `device`), asked for over this PC's link – once, for it only. */
export async function takeFollow(ticket: string, folder: string, device: unknown): Promise<PcGrant> {
  const follow = follows.get(ticket);
  const pc = parseJoiner(device);
  if (!follow || folder !== follow.folder || pc?.kind !== 'pc') return deny();
  follows.delete(ticket);
  const got = grantOf(await follow.grant(pc));
  follow.granted = true;
  return got;
}

/**
 * profiles.followPc, in the new folder: its own mark names the company it was made for and the sibling that brings it.
 * The ticket is redeemed there, and only a grant for that company is taken.
 */
export async function followHere(app: App, ticket: string, issuer: string, device: JoinerInfo, call = callCompany): Promise<PcGrant> {
  const mark = followMarkAt(app.dataDir);
  const mine = siblings(app);
  const from = mine?.others.find((entry) => entry.folder === issuer);
  if (!mark || !mine || !from || mark.from !== issuer) return deny();
  const got = grantOf(await call(dirOf(app, from), 'profiles.takeFollow', { ticket, folder: mine.own.folder, device }, { timeoutMs: 50_000 }));
  return (got.grant as { company?: { key?: { pub?: unknown } } }).company?.key?.pub === mark.key ? got : deny();
}

/** The new folder joined: its mark goes. */
export function dropFollowMark(app: App): void {
  try { unlinkSync(path.join(app.dataDir, FOLLOW_FILE)); } catch { /* none */ }
}
