// A company of the person's other PC comes here when they tap "Add to this device" (company-offers.ts, CEO 23.12.2026; from
// 21.12.2026 until then it came by itself): it gets a folder bound to the same local profile, started in the background, and
// that new runtime gets its grant over the link of this one (account.grant). The other PC's company of that key admits it by
// its own rules, as its own person's PC (service.ts linkPc) – never an employee's PC or one that was removed. As for a phone
// of the account (profile-phone.ts), a loopback token alone never authorizes anything: each step is a random one-time ticket
// redeemed at its issuer. An unanswered ask keeps the folder for the next tap. The first full pull ends the wait, not
// the grant (loading.ts). While a database here cannot be read nothing is added, so a
// busy folder never gets a second copy. A tap on a company that is being added already waits with the first one. The new folder
// belongs to that add until it ends: nobody sets it up or joins another company in it by hand meanwhile (useByHand), and one
// that holds a company after all is neither used again, joined over nor removed. Another user of this PC (root/local-users.ts
// sameUser) keeps theirs: a folder made for them is never used for this person's add, and no add answers with one of theirs.
// Owns: which linked PC is the person's own (ownPc) and may hear of their other companies (provenPc), the follow of one company (its folder, start and join) and the tickets.
// Never: brings a company nobody asked for, one a folder here holds already (one follow per key at a time), or hands out
// more than a grant for one PC key.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { FOLLOW_FILE, claimStop, dropMark, followMarkAt, loadingOf, mayHavePlace, readMark, unfinishedJoin } from '../../host/company-loading.ts';
import path from 'node:path';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { FIRST_FOLDER, folderOf, isCompanyId, REMOVED_FILE, type CompanyEntry } from '../../shared/model/companies.ts';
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
import { profileEntries, reserveFollow } from '../root/profiles.ts';
import { KvRepo } from '../store/kv.ts';
import { isMark } from '../../shared/company/index.ts';
import { WITH_ANOTHER_USER } from './already-here.ts';
import { heldKey, keysHere, type KeyRead } from './company-keys.ts';
import { NOT_ADDED, followProfile, markedFor, ownReservation, stillEmpty, writeFollowMark } from './follow-folders.ts';
import { START_MS, freeLock, heldSince, lockFree, lockOf, startCompany, takeLock, type Time } from './follow-lock.ts';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;
/** This company among the person's others: the PC's companies and its own numbers. */
export interface Here { app: App; db: Db; numbers?: Numbers }
type MeshCall = (deviceId: string, method: string, params: unknown, signal?: AbortSignal, timeoutMs?: number) => Promise<unknown>;
/** What a sibling here hands its company with a ticket: the PC to admit, its person's name and the mark it is known by (devices/marks.ts). */
export interface PcApproval { pc: JoinerInfo; person: string; mark?: string; repeat?: true }
/** A company's grant for one PC key and the device that signed it (applyGrant's holder). */
export interface PcGrant { grant: object; holder: JoinerInfo }
type Linked = Pick<DeviceRecord, 'kind' | 'publicKey' | 'revokedAt' | 'status'> | undefined;
export interface Checks { read?: (dir: string) => KeyRead; person?: (dir: string) => string | undefined; runs?: (dir: string) => boolean; call?: typeof callCompany }

export { FOLLOW_FILE };
export { addingHere, addingSince, claimByHand, NOT_ADDED, useByHand } from './follow-folders.ts';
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
interface Follow { folder: string; key: string; grant(device: JoinerInfo, half?: unknown): Promise<PcGrant>; granted?: true }
const follows = new Map<string, Follow>();
const deny = (): never => { throw new WorkforceError('forbidden', 'This PC cannot take the account’s companies.'); };
const errorText = (error: unknown) => error instanceof WorkforceError ? error.code : 'unavailable';

/** This company and the others of its local profile here; undefined without a profile. */
export function siblings(app: App): { own: CompanyEntry; others: CompanyEntry[] } | undefined {
  const entries = profileEntries(app, listCompanies(app));
  const own = entries.find((entry) => entry.current);
  if (!own?.profile) return undefined;
  return { own, others: entries.filter((entry) => !entry.current && !entry.loading && entry.profile?.id === own.profile!.id) };
}

export const dirOf = (app: App, entry: CompanyEntry) => companyFolder(app, entry.id)!;
/** `folder` is another company of this one's local profile here (profiles.standing asks only from there). */
export function isSibling(app: App, folder: string): boolean {
  const mine = siblings(app);
  if (!mine) return false;
  const from = mine.others.find((entry) => entry.folder === folder) ?? home(app, folder);
  return !!from?.profile && from.profile.id === mine.own.profile!.id;
}

// A home is listed only in its own window. Resolve a named one, never list the other users' homes.
function home(app: App, folder: string): CompanyEntry | undefined {
  if (folder !== FIRST_FOLDER && !isCompanyId(folder)) return;
  const id = folder === FIRST_FOLDER ? null : folder;
  const dir = companyFolder(app, id);
  if (!dir || path.resolve(dir) === path.resolve(app.dataDir) || !existsSync(path.join(dir, 'user-home.json')) ||
      existsSync(path.join(dir, REMOVED_FILE)) || loadingOf(dir) || !ownReservation(app, id)) return;
  return profileEntries(app, [{ id, folder, current: false, label: '' }])[0];
}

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
export async function grantForPc(here: Here, record: Linked, params: unknown, checks: Checks & { isDevice?(key: string, mark: string): boolean; left?(): number; repeat?: boolean } = {}): Promise<PcGrant> {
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
  pending.set(ticket, { pc: { ...pc, name: own.name }, person: own.person, ...known, ...(checks.repeat ? { repeat: true } : {}), folder: entry.folder, wanted: () => left() > 0 && provenPc(here, record) !== undefined });
  try {
    const method = checks.repeat ? 'profiles.repeatPc' : 'profiles.linkPc';
    return grantOf(await call(dirOf(here.app, entry), method, { folder: mine.own.folder, ticket }, { timeoutMs: Math.min(LINK_MS, left()) }));
  } finally { pending.delete(ticket); }
}

/** profiles.takePc: the ticket this company handed a sibling here, once and for that sibling only. */
export function takePc(ticket: string, folder: string): PcApproval {
  const approval = pending.get(ticket);
  if (!approval || folder !== approval.folder) return deny();
  pending.delete(ticket);
  if (!approval.wanted()) return deny(); // taken out here while that company answered
  const { pc, person, mark, repeat } = approval;
  return { pc, person, ...(mark ? { mark } : {}), ...(repeat ? { repeat } : {}) };
}

/** The approval behind `ticket`, redeemed at the sibling here that issued it (`issuer`, its folder). */
export async function approvedPc(app: App, ticket: string, issuer: string, call = callCompany): Promise<PcApproval> {
  const mine = siblings(app);
  const from = mine?.others.find((entry) => entry.folder === issuer);
  if (!mine || mine.own.loading || !from) return deny();
  const reply = await call(dirOf(app, from), 'profiles.takePc', { ticket, folder: mine.own.folder }, { timeoutMs: TAKE_MS }) as Partial<PcApproval> | null;
  const pc = parseJoiner(reply?.pc);
  return pc?.kind === 'pc' && typeof reply?.person === 'string' ? {
    pc, person: reply.person, ...(isMark(reply.mark) ? { mark: reply.mark } : {}), ...(reply.repeat === true ? { repeat: true } : {}),
  } : deny();
}

export interface FollowDeps extends Here, Checks {
  /** The key of the company this folder holds (company/keys.ts heldPub). */
  ownKey(): string | undefined;
  /** The linked PC's methods (devices/mesh.ts call). */
  mesh: MeshCall;
  /** A press on our own screen. Only this process can send the signed request. */
  tap?: {
    person: string; agent?: string; pressed: number; resume?: string;
    current(): boolean;
    close(peer: string): void;
    grant(device: JoinerInfo, half: unknown, signal: AbortSignal, ms: number): Promise<PcGrant | { refused: true; retire: boolean }>;
  };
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
  remove?(input: { id: string; stop?: string }): Promise<unknown>;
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
  if (here.some(unknown)) return;
  try {
    return here.flatMap(({ folder, key }) => {
      if (!key) return [];
      if (app.companies && isCompanyId(folder) && ownReservation(app, folder)) {
        const dir = path.join(app.companies.dir, folder);
        if (followMarkAt(dir)?.key === key && loadingOf(dir) === 'asking' && unfinishedJoin(dir)) return [];
      }
      return [key];
    });
  } catch { return; }
}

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
  const stopping = () => heldSince(lock + '.stop') !== undefined;
  if (stopping()) throw unavailable(NOT_ADDED);
  if (!takeLock(lock)) return followedBy(deps, key);
  const ticket = randomBytes(32).toString('hex');
  let made: { id: string; dir: string } | undefined;
  let follow: Follow | undefined;
  let uncertain = false;
  let active = true;
  try {
    const held = heldHere(deps.app, deps.ownKey(), deps.read, key); // never a second copy
    if (!held) throw unavailable('A company on this PC is busy. Try again in a moment.');
    if (held.includes(key)) {
      const there = holding(deps, key);
      throw there && !sameUser(deps.app, there.id) ? withAnotherUser() : new WorkforceError('conflict', 'This company is on this PC already.');
    }
    const { tap } = deps;
    let reuse = markedFor(deps.app, root, key, deps.read);
    let previous = reuse ? followMarkAt(path.join(root, reuse)) : undefined;
    if ((reuse && (!previous || previous.stop || previous.person !== tap?.person)) || (tap && !tap.current())) throw unavailable(NOT_ADDED);
    if (tap?.resume && (previous?.operation !== tap.resume || previous.pressed !== tap.pressed ||
        previous.asked !== peer || previous.retired)) throw unavailable(NOT_ADDED);
    if (!tap && previous?.asked && (previous.from !== mine.own.folder || previous.asked !== peer)) throw unavailable(NOT_ADDED);
    // The first holder may have given this key a place. Close its line and retire the
    // empty folder under the same writer as Stop. Never give that key to the next holder.
    if (tap && reuse && previous && (previous.retired || (previous.asked !== peer && mayHavePlace(previous)))) {
      if (!previous.asked || !deps.remove || stopping()) throw unavailable(NOT_ADDED);
      tap.close(previous.asked);
      const dir = path.join(root, reuse);
      const write = (value: typeof previous) => writeFollowMark(dir, value!);
      if (!previous.operation) {
        previous.operation = randomBytes(16).toString('hex');
        previous.unanswered = true;
        write(previous);
      }
      const claim = claimStop(dir, key, previous.operation, write, tap.person);
      if (!claim || claim === 'paused') throw unavailable(NOT_ADDED);
      try { await deps.remove({ id: reuse, stop: claim.nonce }); } finally { claim.release(); }
      if (!tap.current() || stopping() || (existsSync(dir) && !existsSync(path.join(dir, REMOVED_FILE))) ||
          heldHere(deps.app, deps.ownKey(), deps.read, key)?.includes(key) !== false ||
          markedFor(deps.app, root, key, deps.read)) throw unavailable(NOT_ADDED);
      previous = undefined;
      reuse = undefined;
    }
    const outstanding = !!previous && mayHavePlace(previous);
    uncertain = outstanding;
    const old = reuse ? unfinishedJoin(path.join(root, reuse)) : undefined;
    if (old?.onboard || (previous?.recover && !old)) throw unavailable(NOT_ADDED);
    // A repeat cannot register a PC. If that reply too was interrupted, the same saved
    // place may be confirmed by another holder, never by falling back to an admission.
    const reservation = {
      ...previous, ...(outstanding ? { unanswered: true as const } : {}),
      ...(old ? { device: old.device, recover: true as const, holder: undefined } : {}),
      ...(tap ? { person: tap.person, agent: tap.agent } : {}),
      key, from: mine.own.folder, asked: old ? previous?.asked : peer, pressed: tap?.pressed ?? Date.now(), operation: randomBytes(16).toString('hex'),
    };
    const reserve = (folder: string) => writeFollowMark(folder, reservation);
    const id = reuse ?? reserveFollow(deps.app, mine.own, reserve);
    const dir = path.join(root, id);
    if (reuse) reserve(dir);
    made = { id, dir };
    const open = () => deps.open({ id, ...(existsSync(path.join(dir, DB_FILE)) ? {} : { create: true, start: 'join' as const }), background: true });
    await startCompany(dir, { runs, open, startMs: Math.min(startMs, left() - 2 * WAY_MS), time, stopping });
    if (left() < 2 * WAY_MS) throw unavailable(NOT_ADDED); // too late for a grant and the way back
    const current = () => {
      const now = followMarkAt(dir);
      if (!active || stopping() || (tap && !ownReservation(deps.app, id)) || existsSync(path.join(dir, REMOVED_FILE)) || !now || now.stop ||
          now.operation !== reservation.operation || now.key !== key || now.from !== reservation.from ||
          now.pressed !== reservation.pressed || now.asked !== reservation.asked || now.device !== reservation.device ||
          now.holder !== reservation.holder || now.person !== tap?.person || (tap && !tap.current())) throw unavailable(NOT_ADDED);
    };
    const grant = async (device: JoinerInfo, half?: unknown): Promise<PcGrant> => { // the other PC hears how long this one waits and ends before it: nothing is granted to a tap that is over
      const ms = Math.min(GRANT_MS, left() - WAY_MS), mark = deps.mark?.();
      current();
      if (ms <= BACK_MS) throw unavailable(NOT_ADDED);
      if (reservation.device && reservation.device !== device.pub) throw unavailable(NOT_ADDED);
      reservation.device = device.pub;
      uncertain = true; // on a storage failure keep the previous reservation intact for retry
      reserve(dir); // durable before the other PC can register us
      const controller = new AbortController();
      const timer = setInterval(() => { if (stopping()) controller.abort(); }, 500);
      let reply: unknown;
      // Separate methods at both hops: an older peer cannot ignore a flag and register a new PC.
      try {
        if (tap) {
          const answer = await tap.grant(device, half, controller.signal, ms - BACK_MS);
          current();
          if ('refused' in answer) {
            // A no answers this request, not an earlier unanswered one. A removed key stays retired.
            const next = { ...reservation, pressed: undefined, ...(answer.retire ? { retired: true as const } : {}) };
            if (!outstanding && !answer.retire) delete next.device;
            writeFollowMark(dir, next);
            throw unavailable(NOT_ADDED);
          }
          reply = answer;
        } else reply = await deps.mesh(peer, old ? 'account.repeatPc' : 'account.grant', { company: key, device, ms: ms - BACK_MS, ...(mark ? { mark } : {}) }, controller.signal, ms);
      } catch (error) {
        if (error instanceof WorkforceError && error.code === 'forbidden') uncertain = outstanding;
        throw error;
      } finally { clearInterval(timer); }
      // Only the lock owner writes the holder. A delayed loopback answer cannot restore a stopped
      // operation after its caller timed out, or overwrite the next tap's reservation.
      current();
      const got = grantOf(reply);
      if ((got.grant as { company?: { key?: { pub?: unknown } } }).company?.key?.pub !== key ||
          (reservation.holder && reservation.holder !== got.holder.id)) return deny();
      const me = (got.grant as { me?: { user?: unknown; device?: unknown } }).me;
      if (old?.place && (me?.user !== old.place.user || me.device !== old.place.device)) return deny();
      reservation.holder = got.holder.id;
      reserve(dir);
      return got;
    };
    follow = { folder: folderOf({ id }), key, grant };
    follows.set(ticket, follow);
    const joined = await call(dir, 'profiles.followPc', { ticket, folder: mine.own.folder }, { timeoutMs: Math.min(FOLLOW_MS, left()) });
    if (!follow.granted || (joined as { ok?: unknown } | null)?.ok !== true) throw unavailable(NOT_ADDED);
    deps.log.info('a company of the person came here', { folder: folderOf({ id }) });
    return id;
  } catch (error) {
    active = false;
    deps.log.warn('a company of the person did not come here', { reason: error instanceof WorkforceError ? error.code : 'unavailable' });
    follows.delete(ticket); // from here on the ticket gets no grant: the folder cannot join with it any more
    if (stopping()) throw new WorkforceError('conflict', 'You stopped adding this company.', { details: { stopped: true } });
    // Never discard an unanswered ask. The other PC may already have given this device its place.
    if (!deps.tap && made && !uncertain && !follow?.granted && followMarkAt(made.dir)?.key === key && deps.remove && stillEmpty(made.dir, deps.read)) {
      await deps.remove({ id: made.id }).catch((failed: unknown) => deps.log.warn('the folder of a company that did not come stays', { folder: folderOf({ id: made!.id }), error: errorText(failed) }));
    }
    throw isWithAnotherUser(error) ? error : unavailable(NOT_ADDED); // that one does not change in a moment
  } finally {
    active = false;
    follows.delete(ticket);
    freeLock(lock);
  }
}

/** Resume a first pull even if its original window is gone. Only an unused reservation expires. True: a folder could not be
 *  read now or still fills, so another look is needed. */
export async function tidyFollows(deps: Pick<FollowDeps, 'app' | 'read' | 'remove' | 'log' | 'runs'> & Partial<Pick<FollowDeps, 'open'>>): Promise<boolean> {
  const { app, read, runs = companyAnswers } = deps;
  const root = app.companies?.dir;
  const own = siblings(app)?.own.folder;
  let again = false;
  if (!root || !own || !existsSync(root)) return again;
  for (const id of readdirSync(root).filter(isCompanyId)) {
    const dir = path.join(root, id);
    const mark = readMark(dir);
    if (!mark || dir === app.dataDir || existsSync(path.join(dir, REMOVED_FILE)) || !ownReservation(app, id)) continue;
    const named = typeof mark === 'object' ? mark : undefined; // a broken one names no company, so no add can run for it
    const lock = named && lockOf(root, named.key);
    if (mark === 'held' || (lock && !takeLock(lock))) { again = true; continue; }
    try {
      const still = followMarkAt(dir); // read again: until the lock was held the person may have taken the folder (useByHand)
      if (still?.key !== named?.key || still?.from !== named?.from || !ownReservation(app, id)) continue;
      const stage = loadingOf(dir);
      if (stage === 'busy' || stage === 'filling') again = true;
      if (stage === 'filling' && !(await runs(dir))) await deps.open?.({ id, background: true });
      if (stage !== 'asking' || !still || mayHavePlace(still) || !stillEmpty(dir, read)) continue;
      const last = still.pressed ?? statSync(path.join(dir, FOLLOW_FILE)).mtimeMs;
      if (Date.now() - last >= 7 * 24 * 60 * 60_000) await deps.remove?.({ id });
    } catch (error) {
      again = true;
      deps.log.warn('a folder whose add broke off stays', { folder: folderOf({ id }), error: errorText(error) });
    } finally { if (lock) freeLock(lock); }
  }
  return again;
}

/** profiles.takeFollow: the grant for the new folder `folder` (its `device`), asked for over this PC's link – once, for it only. */
export async function takeFollow(ticket: string, folder: string, device: unknown, half?: unknown): Promise<PcGrant> {
  const follow = follows.get(ticket);
  const pc = parseJoiner(device);
  if (!follow || folder !== follow.folder || pc?.kind !== 'pc') return deny();
  follows.delete(ticket);
  const got = await follow.grant(pc, half);
  follow.granted = true;
  return got;
}

/**
 * profiles.followPc, in the new folder: its own mark names the company it was made for and the sibling that brings it.
 * The ticket is redeemed there, and only a grant for that company is taken.
 */
export async function followHere(app: App, ticket: string, issuer: string, device: JoinerInfo, call = callCompany, half?: (key: string) => object | undefined): Promise<PcGrant> {
  const mark = followMarkAt(app.dataDir);
  const entries = profileEntries(app, listCompanies(app));
  const own = entries.find((entry) => entry.current);
  const from = entries.find((entry) => !entry.current && !entry.loading && entry.folder === issuer) ?? home(app, issuer);
  if (!mark || !own || !from || mark.from !== issuer || (mark.person && own.profile?.id !== from.profile?.id) || !followProfile(app, from.id, own.profile?.id, from.profile?.id)) return deny();
  const proof = mark.person ? half?.(mark.key) : undefined;
  if (mark.person && !proof) return deny();
  const got = grantOf(await call(dirOf(app, from), 'profiles.takeFollow', { ticket, folder: own.folder, device, ...(proof ? { half: proof } : {}) }, { timeoutMs: TAKE_FOLLOW_MS }));
  const still = followMarkAt(app.dataDir);
  if ((got.grant as { company?: { key?: { pub?: unknown } } }).company?.key?.pub !== mark.key ||
      still?.key !== mark.key || still.person !== mark.person || still.from !== issuer || still.pressed !== mark.pressed || still.asked !== mark.asked || still.operation !== mark.operation ||
      !mark.operation || still.stop || still.device !== device.pub || still.holder !== got.holder.id ||
      !followProfile(app, from.id, own.profile?.id, from.profile?.id) || existsSync(path.join(app.dataDir, REMOVED_FILE))) return deny();
  return got;
}

/** For a completed first pull in the in-memory rig. */
export const dropFollowMark = (app: App): void => { dropMark(app.dataDir); };
