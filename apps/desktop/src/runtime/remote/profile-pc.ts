// The person's companies follow between their own PCs (CEO 21.12.2026: "dass die Firmen direkt mit allen Geräten, wo der
// gleiche Benutzer drin ist, synchronisiert werden"). A PC that joined with this company's own person's My ID and was
// accepted for the account (requests.ts `account`, Accept "Link profile") is covered: both sides keep that per PC key
// (keepPcScope) – the accepting side with the companies the Accept left out, the joining side, told by the grant's
// `account`, with none left out. Each time two covered PCs link up, each asks the other for the account's companies it
// lacks (account.companies, by company key). One it lacks gets a folder here bound to the same local profile, started in
// the background, and that new runtime gets its grant over this link (account.grant): the other PC's company of that key
// admits it by its own rules, as its own person's PC (service.ts linkPc). As for a phone of the account (profile-phone.ts),
// a loopback token alone never authorizes anything: each step is a random one-time ticket redeemed at its issuer.
// Fable's review of #901: a company is offered only when its holder here would admit the PC now (profiles.mayLinkPc) –
// a refusal after the other PC made its folder left an empty company running there – and a follow that fails before its
// grant went out takes its new folder off again. A company the person removed on the asking PC stays out (company-keys.ts
// removedKeys), and while a database there cannot be read nothing follows, so a busy folder never gets a second copy.
// Owns: the scope per PC, what is offered and asked for, the follow of one company (its folder, start and join) and the
// tickets. Never: offers a company to a PC it does not cover (an employee's, a removed one, "This company only", a Company
// ID join, a PC linked before 0.3.74), brings a company a folder here holds already (one follow per key at a time) or the
// person removed here, restarts a company the person quit there, or hands out more than a grant for one PC key.
import { setTimeout as delay } from 'node:timers/promises';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { folderOf, isCompanyId, REMOVED_FILE, type CompanyEntry } from '../../shared/model/companies.ts';
import type { Device } from '../../shared/model/devices.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Bus } from '../bus.ts';
import type { Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { parseJoiner, type JoinerInfo } from '../devices/pair-proof.ts';
import type { DeviceRecord } from '../devices/repo.ts';
import type { PeerHandler } from '../devices/rpc-peer.ts';
import type { Numbers } from '../numbers/types.ts';
import { DB_FILE } from '../portability/backup.ts';
import { callCompany, companyFolder, companyRuns, listCompanies } from '../root/companies.ts';
import { createForProfile, profileEntries } from '../root/profiles.ts';
import { writeAtomic } from '../root/text-doc.ts';
import { KvRepo } from '../store/kv.ts';
import { keysHere, removedKeys, storedKey, type KeyRead } from './company-keys.ts';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;
/** This company as the account sees it: the PC's companies, its own numbers and the scopes it keeps. */
export interface Here { app: App; db: Db; numbers?: Numbers }
type MeshCall = (deviceId: string, method: string, params: unknown, signal?: AbortSignal, timeoutMs?: number) => Promise<unknown>;
/** What a sibling here hands its company with a ticket: the PC to admit, its person's name, the folders the Accept left out. */
export interface PcApproval { pc: JoinerInfo; person: string; except: string[] }
/** A company's grant for one PC key and the device that signed it (applyGrant's holder). */
export interface PcGrant { grant: object; holder: JoinerInfo }
type Linked = Pick<DeviceRecord, 'kind' | 'publicKey' | 'revokedAt' | 'status'> | undefined;
interface Checks { read?: (dir: string) => KeyRead; runs?: (dir: string) => boolean; call?: typeof callCompany }

const SCOPE = 'profile-pc';
/** In a folder made for a company of the other PC, until it joined: which company and which sibling brings it. */
export const FOLLOW_FILE = '.follow.json';
const KEYS_MAX = 100;
const FOLLOW_MAX = 20;
const LOCK_STALE_MS = 10 * 60_000;
const pending = new Map<string, PcApproval & { folder: string }>();
/** A follow under way, by its ticket; `granted`: its grant went to the new folder, which may join with it any moment. */
interface Follow { folder: string; key: string; grant(device: JoinerInfo): Promise<unknown>; granted?: true }
const follows = new Map<string, Follow>();
const deny = (): never => { throw new WorkforceError('forbidden', 'This PC cannot take the account’s companies.'); };
const errorText = (error: unknown) => String((error as Error)?.message ?? error);

/** The newest Accept of this PC (its key) for the account except these folders; undefined – this company only, or none. */
export function keepPcScope(db: Db, key: string, except: string[] | undefined, at: number): void {
  const kv = new KvRepo(db);
  if (except) kv.set(SCOPE, key, except, at); else kv.delete(SCOPE, key);
}
export const pcScopeOf = (db: Db, key: string): string[] | undefined => new KvRepo(db).get<string[]>(SCOPE, key) ?? undefined;

/** This company and the others of its local profile here; undefined without a profile. */
function siblings(app: App): { own: CompanyEntry; others: CompanyEntry[] } | undefined {
  const entries = profileEntries(app, listCompanies(app));
  const own = entries.find((entry) => entry.current);
  if (!own?.profile) return undefined;
  return { own, others: entries.filter((entry) => !entry.current && entry.profile?.id === own.profile!.id) };
}

const dirOf = (app: App, entry: CompanyEntry) => companyFolder(app, entry.id)!;
/** `folder` is another company of this one's local profile here (profiles.mayLinkPc asks only from there). */
export const isSibling = (app: App, folder: string): boolean => siblings(app)?.others.some((entry) => entry.folder === folder) ?? false;
const keyList = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.length <= KEYS_MAX && value.every((key) => typeof key === 'string' && key.length > 0 && key.length <= 100) ? value as string[] : undefined;

/**
 * The linked PC `record` as the devices list has it: this company's own person's PC, listed, not removed or revoked. The
 * list alone proves nothing (a member's PC can add an entry to it): what goes beyond this company also needs a word kept
 * here – the Accept (covered) or the person's own (plan-offers.ts).
 */
export function listedAsOwn({ numbers }: Pick<Here, 'numbers'>, record: Linked): { pub: string; person: string } | undefined {
  const user = numbers?.self()?.user;
  const pub = record?.publicKey;
  if (!numbers || !user || !pub || record.kind !== 'pc' || record.revokedAt !== undefined || record.status === 'revoked') return undefined;
  const listed = numbers.deviceByKey(pub);
  const owner = numbers.user(user);
  if (!listed || listed.removedAt !== undefined || listed.user !== user || listed.kind !== 'pc' || !owner || owner.status === 'removed') return undefined;
  return { pub, person: owner.name.trim() };
}

/** That PC as the account's: accepted for the account (a scope kept here), with a person that has a name. Else undefined. */
export function covered(here: Here, record: Linked): { pub: string; except: string[]; person: string } | undefined {
  const own = listedAsOwn(here, record);
  const except = own && pcScopeOf(here.db, own.pub);
  return own?.person && except ? { ...own, except } : undefined;
}
/** An Accept for a PC chose these siblings: they run (in the background), so the PC's first ask is offered them. */
export async function wakeSiblings(app: App, folders: string[], open: (id: string | null) => Promise<unknown>, runs = companyRuns): Promise<void> {
  const mine = siblings(app);
  const chosen = mine?.others.filter((entry) => folders.includes(entry.folder)) ?? [];
  if (!mine || chosen.length !== folders.length) return deny();
  await Promise.all(chosen.map(async (entry) => {
    const dir = dirOf(app, entry);
    if (runs(dir)) return;
    try {
      await open(entry.id);
      for (let i = 0; i < 80 && !runs(dir); i++) await delay(250);
    } catch { /* it is offered at the next link-up it runs at */ }
  }));
}

/**
 * account.companies: the keys of the account's companies running here that the covered PC lacks (`have`: the keys it
 * holds) – each only when its company here would admit that person's PC now (profiles.mayLinkPc, its linkPc rules), so
 * the other PC never makes a folder for a company that then refuses it.
 */
export async function offered(here: Here, record: Linked, have: unknown, checks: Checks = {}): Promise<string[]> {
  const { read = storedKey, runs = companyRuns, call = callCompany } = checks;
  const scope = covered(here, record);
  const held = keyList(have);
  const mine = scope && held ? siblings(here.app) : undefined;
  if (!scope || !held || !mine) return [];
  const candidates = mine.others.filter((entry) => !scope.except.includes(entry.folder) && runs(dirOf(here.app, entry)))
    .flatMap((entry) => { const key = read(dirOf(here.app, entry)); return typeof key === 'string' && !held.includes(key) ? [{ entry, key }] : []; })
    .filter((candidate, i, all) => all.findIndex((other) => other.key === candidate.key) === i).slice(0, FOLLOW_MAX);
  const admits = await Promise.all(candidates.map(async ({ entry }) => {
    try {
      const reply = await call(dirOf(here.app, entry), 'profiles.mayLinkPc', { folder: mine.own.folder, person: scope.person }, { timeoutMs: 5000 }) as { ok?: unknown } | null;
      return reply?.ok === true;
    } catch { return false; } // an older company there, or one busy now: it is offered at a later link-up
  }));
  return candidates.filter((_, i) => admits[i]).map((candidate) => candidate.key);
}

/** The two methods a covered PC asks this company over the link (devices/connect.ts): this person's own PCs only. */
export function servePcAccount(mesh: { register(method: string, handler: PeerHandler, kinds: readonly 'ceo'[]): void }, here: () => Here, linked: (deviceId: string) => Linked, checks: Checks = {}): void {
  mesh.register('account.companies', async (params, from) => ({ companies: await offered(here(), linked(from), (params as { have?: unknown } | null)?.have, checks) }), ['ceo']);
  mesh.register('account.grant', (params, from) => grantForPc(here(), linked(from), params, checks), ['ceo']);
}

const grantOf = (reply: unknown): PcGrant => {
  const { grant, holder } = (reply ?? {}) as { grant?: unknown; holder?: unknown };
  const from = parseJoiner(holder);
  return grant && typeof grant === 'object' && from?.kind === 'pc' ? { grant, holder: from } : deny();
};

/**
 * account.grant: the grant of this PC's company `company` for the covered PC's new folder (`device`, its own key), through
 * the sibling here that holds the company – it decides by its own rules (service.ts linkPc).
 */
export async function grantForPc(here: Here, record: Linked, params: unknown, checks: Checks = {}): Promise<PcGrant> {
  const { read = storedKey, runs = companyRuns, call = callCompany } = checks;
  const { company, device } = (params ?? {}) as { company?: unknown; device?: unknown };
  const scope = covered(here, record);
  const pc = parseJoiner(device);
  const mine = scope ? siblings(here.app) : undefined;
  if (!scope || !mine || typeof company !== 'string' || pc?.kind !== 'pc' || pc.pub === scope.pub) return deny();
  const entry = mine.others.find((other) => !scope.except.includes(other.folder) && runs(dirOf(here.app, other)) && read(dirOf(here.app, other)) === company);
  if (!entry) return deny();
  const ticket = randomBytes(32).toString('hex');
  pending.set(ticket, { pc, person: scope.person, except: scope.except, folder: entry.folder });
  try {
    return grantOf(await call(dirOf(here.app, entry), 'profiles.linkPc', { folder: mine.own.folder, ticket }, { timeoutMs: 20_000 }));
  } finally { pending.delete(ticket); }
}

/** profiles.takePc: the ticket this company handed a sibling here, once and for that sibling only. */
export function takePc(ticket: string, folder: string): PcApproval {
  const approval = pending.get(ticket);
  if (!approval || folder !== approval.folder) return deny();
  pending.delete(ticket);
  const { pc, person, except } = approval;
  return { pc, person, except };
}

/** The approval behind `ticket`, redeemed at the sibling here that issued it (`issuer`, its folder). */
export async function approvedPc(app: App, ticket: string, issuer: string, call = callCompany): Promise<PcApproval> {
  const mine = siblings(app);
  const from = mine?.others.find((entry) => entry.folder === issuer);
  if (!mine || !from) return deny();
  const reply = await call(dirOf(app, from), 'profiles.takePc', { ticket, folder: mine.own.folder }, { timeoutMs: 3000 }) as Partial<PcApproval> | null;
  const pc = parseJoiner(reply?.pc);
  const except = keyList(reply?.except);
  return pc?.kind === 'pc' && typeof reply?.person === 'string' && except ? { pc, person: reply.person, except } : deny();
}

export interface FollowDeps extends Here, Checks {
  /** This company's own key (company/keys.ts pub). */
  ownKey(): string | undefined;
  /** The linked PC's methods (devices/mesh.ts call). */
  mesh: MeshCall;
  /** company.open (main/companies.ts): `create` for a folder without a database yet, in the background. */
  open(input: { id: string; create?: boolean; start?: 'join'; background?: boolean }): Promise<unknown>;
  log: Pick<Logger, 'info' | 'warn'>;
  /** How long the new company has to start (tests: none). */
  startMs?: number;
  /** company.remove (main/company-remove.ts): a new folder whose follow failed goes again, so no empty company stays. */
  remove?(input: { id: string }): Promise<unknown>;
}

/**
 * The keys the companies here hold, and those the person removed here – undefined while a folder's database cannot be
 * read: what it holds is unknown then, and a follow could bring a second copy of it.
 */
function heldHere(deps: FollowDeps): { have: string[]; removed: string[] } | undefined {
  const here = keysHere(deps.app, deps.ownKey(), deps.read);
  if (here.some((entry) => entry.unreadable)) return undefined;
  return { have: here.flatMap((entry) => (entry.key ? [entry.key] : [])), removed: removedKeys(deps.app) };
}

/** A covered PC is linked: the account's companies it runs that no folder here holds follow, one after the other. */
export async function followAccount(deps: FollowDeps, peer: string, record: Linked): Promise<number> {
  if (!covered(deps, record)) return 0;
  const held = heldHere(deps);
  if (!held) { deps.log.info('the account’s companies follow at a later link-up: a company here could not be read'); return 0; }
  const { have, removed } = held; // the removed ones stay on this PC: the other side never learns them
  const reply = await deps.mesh(peer, 'account.companies', { have }, undefined, 10_000) as { companies?: unknown } | null;
  let count = 0;
  for (const key of (keyList(reply?.companies) ?? []).filter((key) => !have.includes(key) && !removed.includes(key)).slice(0, FOLLOW_MAX)) {
    if (await followCompany(deps, peer, key)) count++;
  }
  return count;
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

/** One company of the other PC follows here: its folder (marked for it before, else a new one of this profile), started, joined. */
async function followCompany(deps: FollowDeps, peer: string, key: string): Promise<boolean> {
  const { runs = companyRuns, call = callCompany, startMs = 30_000 } = deps;
  const root = deps.app.companies?.dir;
  const mine = siblings(deps.app);
  if (!root || !mine?.own.profile) return false;
  mkdirSync(root, { recursive: true }); // a PC with its first company only may have no folder for more yet
  const lock = path.join(root, `.follow-${createHash('sha256').update(key).digest('hex').slice(0, 16)}.lock`);
  if (!takeLock(lock)) return false; // another company here brings it now
  const ticket = randomBytes(32).toString('hex');
  let made: { id: string; dir: string } | undefined;
  let follow: Follow | undefined;
  try {
    const held = heldHere(deps);
    if (!held || held.have.includes(key) || held.removed.includes(key)) return false; // never a second copy, never one removed here
    const id = markedFor(root, key) ?? createForProfile(deps.app, profileEntries(deps.app, listCompanies(deps.app)), { start: 'join', profileId: mine.own.profile.id });
    const dir = path.join(root, id);
    made = { id, dir };
    writeAtomic(path.join(dir, FOLLOW_FILE), JSON.stringify({ key, from: mine.own.folder }));
    if (!runs(dir)) {
      await deps.open({ id, ...(existsSync(path.join(dir, DB_FILE)) ? {} : { create: true, start: 'join' as const }), background: true });
      for (let waited = 0; waited < startMs && !runs(dir); waited += 250) await delay(250);
    }
    follow = { folder: folderOf({ id }), key, grant: (device) => deps.mesh(peer, 'account.grant', { company: key, device }, undefined, 40_000) };
    follows.set(ticket, follow);
    await call(dir, 'profiles.followPc', { ticket, folder: mine.own.folder }, { timeoutMs: 60_000 });
    deps.log.info('a company of the account followed here', { folder: folderOf({ id }) });
    return true;
  } catch (error) {
    deps.log.warn('a company of the account did not follow here', { error: errorText(error) });
    follows.delete(ticket); // from here on the ticket gets no grant: the folder cannot join with it any more
    // a folder that never joined and got no grant goes again: no empty company stays in the menu or runs in the background
    if (made && !follow?.granted && existsSync(path.join(made.dir, FOLLOW_FILE)) && deps.remove) {
      await deps.remove({ id: made.id }).catch((failed: unknown) => deps.log.warn('a folder for a company of the account stays', { folder: folderOf({ id: made!.id }), error: errorText(failed) }));
    }
    return false;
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

/** Each time a PC of mine comes online, the account's companies it runs that are not here follow (one round per PC at a time). */
export function startPcAccount(deps: { bus: Bus; follow(peer: string): Promise<unknown>; log: Pick<Logger, 'warn'> }): () => void {
  const online = new Set<string>();
  const running = new Set<string>();
  return deps.bus.on('device.upserted', (device: Device) => {
    if (!device || device.self || device.kind !== 'pc') return;
    if (device.status !== 'online') { online.delete(device.id); return; }
    if (online.has(device.id) || running.has(device.id)) return;
    online.add(device.id);
    running.add(device.id);
    void deps.follow(device.id).catch((error: unknown) => deps.log.warn('the account’s companies were not asked for', { error: errorText(error) }))
      .finally(() => running.delete(device.id));
  });
}
