// A company of the person's other PC comes here when they tap "Add to this device" (company-offers.ts, CEO 23.12.2026; from
// 21.12.2026 until then it came by itself): it gets a folder bound to the same local profile, started in the background, and
// that new runtime gets its grant over the link of this one (account.grant). The other PC's company of that key admits it by
// its own rules, as its own person's PC (service.ts linkPc) – never an employee's PC or one that was removed. As for a phone
// of the account (profile-phone.ts), a loopback token alone never authorizes anything: each step is a random one-time ticket
// redeemed at its issuer. A follow that fails before its grant went out takes its new folder off again, so no empty company
// stays (one a restart broke off goes afterwards, tidyFollows); while a database here cannot be read nothing is added, so a
// busy folder never gets a second copy. A tap on a company that is being added already waits with the first one. The new folder
// belongs to that add until it ends: nobody sets it up or joins another company in it by hand meanwhile (useByHand), and one
// that holds a company after all is neither used again, joined over nor removed. Another user of this PC (root/local-users.ts
// sameUser) keeps theirs: a folder made for them is never used for this person's add, and no add answers with one of theirs.
// Owns: which linked PC is the person's own (ownPc) and may hear of their other companies (provenPc), the follow of one company (its folder, start and join) and the tickets.
// Never: brings a company nobody asked for, one a folder here holds already (one follow per key at a time), or hands out
// more than a grant for one PC key.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { folderOf, isCompanyId, REMOVED_FILE, type CompanyEntry } from '../../shared/model/companies.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Logger } from '../contracts.ts';
import { PC_WORD } from '../accounts/signer.ts';
import { isCeo, severalCeos } from '../company/rules.ts';
import type { Db } from '../db/database.ts';
import { parseJoiner, type JoinerInfo } from '../devices/pair-proof.ts';
import type { DeviceRecord } from '../devices/repo.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { DB_FILE } from '../portability/backup.ts';
import { callCompany, companyAnswers, companyFolder, companyRuns, listCompanies } from '../root/companies.ts';
import { sameUser } from '../root/local-users.ts';
import { createForProfile, profileEntries } from '../root/profiles.ts';
import { writeAtomic } from '../root/text-doc.ts';
import { KvRepo } from '../store/kv.ts';
import { isMark } from '../../shared/company/index.ts';
import { WITH_ANOTHER_USER } from './already-here.ts';
import { heldKey, keysHere, storedKey, type KeyRead } from './company-keys.ts';
import { START_MS, freeLock, heldSince, lockFree, lockOf, startCompany, takeLock, type Time } from './follow-lock.ts';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;
/** This company among the person's others: the PC's companies and its own numbers. */
export interface Here { app: App; db: Db; numbers?: Numbers }
type MeshCall = (deviceId: string, method: string, params: unknown, signal?: AbortSignal, timeoutMs?: number) => Promise<unknown>;
/** What a sibling here hands its company with a ticket: the PC to admit, its person's name and the mark it is known by (devices/marks.ts). */
export interface PcApproval { pc: JoinerInfo; person: string; mark?: string }
/** A company's grant for one PC key and the device that signed it (applyGrant's holder). */
export interface PcGrant { grant: object; holder: JoinerInfo }
type Linked = Pick<DeviceRecord, 'kind' | 'publicKey' | 'revokedAt' | 'status'> | undefined;
export interface Checks { read?: (dir: string) => KeyRead; person?: (dir: string) => string | undefined; runs?: (dir: string) => boolean; call?: typeof callCompany }

/** In a folder made for a company of the other PC, until it joined: which company and which sibling brings it. */
export const FOLLOW_FILE = '.follow.json';
/** Each call outlasts the ones inside it: the company on the other PC may have to start first (follow-lock.ts START_MS), and then links the new folder. */
const TAKE_MS = 15_000;
const LINK_MS = 60_000;
export const GRANT_MS = 370_000;
const TAKE_FOLLOW_MS = 380_000;
export const FOLLOW_MS = 400_000;
/** The new folder's call outlasts the grant it waits for by this, also when a tap has less time left. */
const WAY_MS = FOLLOW_MS - GRANT_MS;
/** So much earlier ends a PC that is asked over the link: its answer is back while the one that asked still waits. */
export const BACK_MS = 5_000;
const pending = new Map<string, PcApproval & { folder: string; wanted(): boolean }>();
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

/**
 * The linked PC `record` as the devices list has it: this company's own person's PC, listed, not removed or revoked, with
 * its name there and that person's (it may be empty). The list alone proves nothing (a member's PC can add an entry to it):
 * what tells of the person's other companies, their plans among it, also needs a proof kept here (proven).
 */
export function listedAsOwn({ numbers }: Pick<Here, 'numbers'>, record: Linked): { pub: string; name: string; person: string } | undefined {
  const user = numbers?.self()?.user;
  const pub = record?.publicKey;
  if (!numbers || !user || !pub || record.kind !== 'pc' || record.revokedAt !== undefined || record.status === 'revoked') return undefined;
  const listed = numbers.deviceByKey(pub);
  const owner = numbers.user(user);
  if (!listed || listed.removedAt !== undefined || listed.user !== user || listed.kind !== 'pc' || !owner || owner.status === 'removed') return undefined;
  return { pub, name: listed.name, person: owner.name.trim() };
}

/** That PC, when its person has a name: a company here is asked for them by it. */
export function ownPc(here: Here, record: Linked): { pub: string; name: string; person: string } | undefined {
  const own = listedAsOwn(here, record);
  return own?.person ? own : undefined;
}

/**
 * Devices of this PC's person that they let in themselves on it, by key: their Accept here, or their tap on one that another
 * company of theirs here has proven. A version before 23.12.2026 kept an Accept for the whole account in the same place.
 */
const HAND = { pc: 'profile-pc', phone: 'profile-phone' } as const;
/** How that device came in (accept.ts): `byHand` as above; a new one that came any other way (another device's Accept, an agent's, a join code) has no proof. */
export function keepHand(db: Db, { kind, key, addedAt }: Pick<DeviceEntry, 'kind' | 'key' | 'addedAt'>, byHand: boolean): void {
  const ns = HAND[kind === 'pc' ? 'pc' : 'phone'];
  const kv = new KvRepo(db);
  if (byHand) kv.set(ns, key, [], addedAt); else kv.delete(ns, key);
}

/**
 * Whether a device the list has as this person's really is, so that it may hear of their other companies. For the only CEO
 * the list is enough: it takes a device of theirs from their own devices alone (company/rules.ts mayPlace). For a member, or
 * beside another CEO, a CEO's device can bring one in this person's name: then it takes "It is mine", said here about that
 * PC, or their own Accept on this PC. "Not mine" always refuses.
 */
export function proven({ db, numbers }: Pick<Here, 'db' | 'numbers'>, kind: 'pc' | 'phone', pub: string): boolean {
  const kv = new KvRepo(db);
  const word = kind === 'pc' ? kv.get<boolean>(PC_WORD, pub) : undefined;
  if (word !== undefined) return word;
  const onlyCeo = numbers !== undefined && isCeo(numbers.user(numbers.self()?.user ?? 0)) && !severalCeos(numbers);
  return onlyCeo || kv.has(HAND[kind], pub);
}

/** The person's own PC that may hear of their other companies here, and get one. */
export function provenPc(here: Here, record: Linked): ReturnType<typeof ownPc> {
  const own = ownPc(here, record);
  return own && proven(here, 'pc', own.pub) ? own : undefined;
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
 * Once nobody waits for it any more (`left`), nothing is granted: the company would keep a PC whose folder is gone.
 */
export async function grantForPc(here: Here, record: Linked, params: unknown, checks: Checks & { isDevice?(key: string, mark: string): boolean; left?(): number } = {}): Promise<PcGrant> {
  const { read = heldKey, runs = companyRuns, call = callCompany, left = () => Infinity } = checks;
  const { company, device, mark } = (params ?? {}) as { company?: unknown; device?: unknown; mark?: unknown };
  const own = provenPc(here, record);
  const pc = parseJoiner(device);
  const mine = own ? siblings(here.app) : undefined;
  if (!own || !mine || typeof company !== 'string' || pc?.kind !== 'pc' || pc.pub === own.pub) return deny();
  const entry = mine.others.find((other) => runs(dirOf(here.app, other)) && read(dirOf(here.app, other)) === company);
  if (!entry) return deny();
  if (left() <= 0) throw unavailable(NOT_ADDED);
  const ticket = randomBytes(32).toString('hex');
  const known = isMark(mark) && checks.isDevice?.(own.pub, mark) ? { mark } : {};
  pending.set(ticket, { pc: { ...pc, name: own.name }, person: own.person, ...known, folder: entry.folder, wanted: () => left() > 0 && provenPc(here, record) !== undefined });
  try {
    return grantOf(await call(dirOf(here.app, entry), 'profiles.linkPc', { folder: mine.own.folder, ticket }, { timeoutMs: Math.min(LINK_MS, left()) }));
  } finally { pending.delete(ticket); }
}

/** profiles.takePc: the ticket this company handed a sibling here, once and for that sibling only. */
export function takePc(ticket: string, folder: string): PcApproval {
  const approval = pending.get(ticket);
  if (!approval || folder !== approval.folder) return deny();
  pending.delete(ticket);
  if (!approval.wanted()) return deny(); // taken out here while that company answered
  const { pc, person, mark } = approval;
  return { pc, person, ...(mark ? { mark } : {}) };
}

/** The approval behind `ticket`, redeemed at the sibling here that issued it (`issuer`, its folder). */
export async function approvedPc(app: App, ticket: string, issuer: string, call = callCompany): Promise<PcApproval> {
  const mine = siblings(app);
  const from = mine?.others.find((entry) => entry.folder === issuer);
  if (!mine || !from) return deny();
  const reply = await call(dirOf(app, from), 'profiles.takePc', { ticket, folder: mine.own.folder }, { timeoutMs: TAKE_MS }) as Partial<PcApproval> | null;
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
  /** How long a company has to start, and the clock (tests). */
  startMs?: number;
  time?: Time;
  /** What is left of the tap's time (company-offers.ts addHere): no wait takes longer. */
  left?(): number;
  /** company.remove (main/company-remove.ts): a new folder whose follow failed goes again, so no empty company stays. */
  remove?(input: { id: string }): Promise<unknown>;
}

/**
 * The keys the companies here hold; undefined while a folder's database cannot be read: what it holds is unknown then, and a
 * second copy of it could come. A folder that is being added hinders no other company: its mark names the only one it can
 * hold. `adding`: the company asked for, whose own folder does count.
 */
export function heldHere(app: App, own: string | undefined, read?: (dir: string) => KeyRead, adding?: string): string[] | undefined {
  const here = keysHere(app, own, read);
  const unknown = ({ folder, unreadable }: (typeof here)[number]): boolean => {
    if (!unreadable) return false;
    const made = app.companies && followMarkAt(path.join(app.companies.dir, folder))?.key;
    return !made || made === adding;
  };
  return here.some(unknown) ? undefined : here.flatMap((entry) => (entry.key ? [entry.key] : []));
}

/** For how long this PC has been adding the company `key` now; undefined: it is not. */
export function addingSince(app: App, key: string): number | undefined {
  return app.companies ? heldSince(lockOf(app.companies.dir, key)) : undefined;
}

/** A folder of this company's user made for `key` before and not removed (its follow broke off): it is used again, never a second one. */
function markedFor(app: App, root: string, key: string, read?: (dir: string) => KeyRead): string | undefined {
  let ids: string[];
  try { ids = readdirSync(root).filter(isCompanyId); } catch { return undefined; }
  return ids.find((id) => !existsSync(path.join(root, id, REMOVED_FILE)) && followMarkAt(path.join(root, id))?.key === key && sameUser(app, id) && stillEmpty(path.join(root, id), read));
}

/** A marked folder that holds no company yet, by its own database: only such a one is used again or removed. One that has a company is its own and loses the mark. */
function stillEmpty(dir: string, read: (dir: string) => KeyRead = storedKey): boolean {
  const key = read(dir);
  if (key) dropMark(dir);
  return key === undefined;
}

const BEING_ADDED = 'A company from your other device is being added here right now. This can take a few minutes.';
const WAS_REMOVED = 'This company was removed from this PC. Close this window and open Autark again.';
/** With its mark left the folder would still count as one being added, and could be removed as such. */
const MARK_STAYS = 'Another program is using this company\'s folder right now. Please try again in a moment.';

/** This folder is made for a company that is being added to it right now (remote.state `adding`). */
export function addingHere(app: App): boolean {
  const mark = followMarkAt(app.dataDir);
  return mark !== undefined && addingSince(app, mark.key) !== undefined;
}

/**
 * The person is about to set this company up, or to join one in it, by hand: why that cannot be now – the add this folder
 * was made for still runs, or the folder was removed while it started (tidyFollows: it goes to the bin once it ends) –, else
 * undefined, and what is left of an add that broke off is off it: the folder is theirs.
 */
export function useByHand(app: App): string | undefined {
  const refusal = () => (existsSync(path.join(app.dataDir, REMOVED_FILE)) ? WAS_REMOVED : undefined);
  const mark = readMark(app.dataDir);
  if (mark === 'held') return refusal() ?? MARK_STAYS; // an add may still run for it
  if (!mark || !app.companies) return refusal();
  const lock = lockOf(app.companies.dir, mark.key);
  if (!takeLock(lock)) return BEING_ADDED;
  try {
    const removed = refusal(); // looked at under the lock: the tidying removes under it too
    return removed ?? (dropMark(app.dataDir) ? undefined : MARK_STAYS); // the add may have ended before the lock was held: its mark is gone then
  } finally { freeLock(lock); }
}

/** The same before the person's own first run goes on here (settings.update, onboarding.start): refused while the add runs. */
export function claimByHand(app: App): void {
  const refusal = useByHand(app);
  if (refusal) throw new WorkforceError('conflict', refusal);
}

function followMarkAt(dir: string): { key: string; from: string } | undefined {
  const mark = readMark(dir);
  return mark === 'held' ? undefined : mark;
}

/** The mark in `dir`; 'held': there is one, and it cannot be read now (another program has the file). */
function readMark(dir: string): { key: string; from: string } | 'held' | undefined {
  let text: string;
  try { text = readFileSync(path.join(dir, FOLLOW_FILE), 'utf8'); } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : 'held'; }
  try {
    const mark = JSON.parse(text) as { key?: unknown; from?: unknown } | null;
    return typeof mark?.key === 'string' && typeof mark.from === 'string' ? { key: mark.key, from: mark.from } : undefined;
  } catch { return undefined; }
}

export const NOT_ADDED = 'This company could not be added now. Try again in a moment.';
const unavailable = (text: string) => new WorkforceError('unavailable', text);

/** The folder here that holds the company `key`; undefined: none, or it cannot be read now. */
function holding({ app, ownKey, read }: Pick<FollowDeps, 'app' | 'ownKey' | 'read'>, key: string): CompanyEntry | undefined {
  const folder = keysHere(app, ownKey(), read).find((entry) => entry.key === key)?.folder;
  return listCompanies(app).find((entry) => entry.folder === folder);
}

const withAnotherUser = () => new WorkforceError('conflict', WITH_ANOTHER_USER, { details: { anotherUser: true } });
const isWithAnotherUser = (error: unknown) => error instanceof WorkforceError && error.details?.anotherUser === true;

/** Somebody here adds this company already: waits for that add and answers with its folder's id. */
export async function followedBy(deps: Pick<FollowDeps, 'app' | 'ownKey' | 'read' | 'time'>, key: string): Promise<string> {
  const { app } = deps;
  if (app.companies) await lockFree(lockOf(app.companies.dir, key), deps.time);
  const id = holding(deps, key)?.id;
  if (!id) throw unavailable(NOT_ADDED);
  if (!sameUser(app, id)) throw withAnotherUser();
  return id;
}

/**
 * One company of the other PC comes here: its folder (marked for it before, else a new one of this profile), started,
 * joined. Answers with the folder's id; a failure is told in words for the person who tapped.
 */
export async function followCompany(deps: FollowDeps, peer: string, key: string): Promise<string> {
  const { runs = companyAnswers, call = callCompany, startMs = START_MS, time, left = () => Infinity } = deps;
  const root = deps.app.companies?.dir;
  const mine = siblings(deps.app);
  if (!root || !mine?.own.profile) throw unavailable('This PC cannot add a company now.');
  mkdirSync(root, { recursive: true }); // a PC with its first company only may have no folder for more yet
  const lock = lockOf(root, key);
  if (!takeLock(lock)) return followedBy(deps, key);
  const ticket = randomBytes(32).toString('hex');
  let made: { id: string; dir: string } | undefined;
  let follow: Follow | undefined;
  try {
    const held = heldHere(deps.app, deps.ownKey(), deps.read, key); // never a second copy
    if (!held) throw unavailable('A company on this PC is busy. Try again in a moment.');
    if (held.includes(key)) {
      const there = holding(deps, key);
      throw there && !sameUser(deps.app, there.id) ? withAnotherUser() : new WorkforceError('conflict', 'This company is on this PC already.');
    }
    const id = markedFor(deps.app, root, key, deps.read) ?? createForProfile(deps.app, [mine.own], { start: 'join', profileId: mine.own.profile.id }); // for the user of the company that asks, or not at all
    const dir = path.join(root, id);
    made = { id, dir };
    writeAtomic(path.join(dir, FOLLOW_FILE), JSON.stringify({ key, from: mine.own.folder }));
    const open = () => deps.open({ id, ...(existsSync(path.join(dir, DB_FILE)) ? {} : { create: true, start: 'join' as const }), background: true });
    await startCompany(dir, { runs, open, startMs: Math.min(startMs, left() - 2 * WAY_MS), time });
    if (left() < 2 * WAY_MS) throw unavailable(NOT_ADDED); // too late for a grant and the way back
    const grant = async (device: JoinerInfo): Promise<unknown> => { // the other PC hears how long this one waits and ends before it: nothing is granted to a tap that is over
      const ms = Math.min(GRANT_MS, left() - WAY_MS), mark = deps.mark?.();
      if (ms <= BACK_MS) throw unavailable(NOT_ADDED);
      return deps.mesh(peer, 'account.grant', { company: key, device, ms: ms - BACK_MS, ...(mark ? { mark } : {}) }, undefined, ms);
    };
    follow = { folder: folderOf({ id }), key, grant };
    follows.set(ticket, follow);
    await call(dir, 'profiles.followPc', { ticket, folder: mine.own.folder }, { timeoutMs: Math.min(FOLLOW_MS, left()) });
    deps.log.info('a company of the person came here', { folder: folderOf({ id }) });
    return id;
  } catch (error) {
    deps.log.warn('a company of the person did not come here', { error: errorText(error) });
    follows.delete(ticket); // from here on the ticket gets no grant: the folder cannot join with it any more
    // a folder that never joined and got no grant goes again: no empty company stays in the menu or runs in the background
    if (made && !follow?.granted && existsSync(path.join(made.dir, FOLLOW_FILE)) && deps.remove && stillEmpty(made.dir, deps.read)) {
      await deps.remove({ id: made.id }).catch((failed: unknown) => deps.log.warn('the folder of a company that did not come stays', { folder: folderOf({ id: made!.id }), error: errorText(failed) }));
    }
    throw isWithAnotherUser(error) ? error : unavailable(NOT_ADDED); // that one does not change in a moment
  } finally {
    follows.delete(ticket);
    freeLock(lock);
  }
}

/**
 * After a restart in the middle of an add: the folder this company's runtime made for it and that never joined goes again,
 * so no empty company stays; one that did join only loses its mark. One that is being added now, or cannot be read, stays.
 */
export async function tidyFollows(deps: Pick<FollowDeps, 'app' | 'read' | 'remove' | 'log'>): Promise<void> {
  const { app, read } = deps;
  const root = app.companies?.dir;
  const own = siblings(app)?.own.folder;
  if (!root || !own || !existsSync(root)) return;
  for (const id of readdirSync(root).filter(isCompanyId)) {
    const dir = path.join(root, id);
    const mark = followMarkAt(dir);
    if (mark?.from !== own || existsSync(path.join(dir, REMOVED_FILE))) continue;
    const lock = lockOf(root, mark.key);
    if (!takeLock(lock)) continue;
    try {
      const still = followMarkAt(dir); // read again: until the lock was held the person may have taken the folder (useByHand)
      if (still?.key === mark.key && still.from === own && stillEmpty(dir, read)) await deps.remove?.({ id });
    } catch (error) {
      deps.log.warn('a folder whose add broke off stays', { folder: folderOf({ id }), error: errorText(error) });
    } finally { freeLock(lock); }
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
  const got = grantOf(await call(dirOf(app, from), 'profiles.takeFollow', { ticket, folder: mine.own.folder, device }, { timeoutMs: TAKE_FOLLOW_MS }));
  return (got.grant as { company?: { key?: { pub?: unknown } } }).company?.key?.pub === mark.key ? got : deny();
}

/** The new folder joined: its mark goes. */
export const dropFollowMark = (app: App): void => { dropMark(app.dataDir); };

/** Whether no mark is left. */
function dropMark(dir: string): boolean {
  try { unlinkSync(path.join(dir, FOLLOW_FILE)); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT'; }
}
