// Who signed in to the login a plan home holds: this company's person or somebody else. A plan shared with a company works on
// everyone's PC there, but only the person who signed in to it is offered it in their other companies (adoption.ts). An e-mail
// or a shared PC says nothing about that, so a note carries it (HomeNote.signer) – beside the login in a home of its own, in
// this app's own folder for a CLI's default home. One rule keeps it true: 'own' is written last and on proof, every step
// before it leaves 'open' or 'unclear', and those are never offered. So a crash, a stop or a write that fails takes an offer
// away and never makes one. 'own' takes one of these:
// - a sign-in here ended signed in, only the person's devices took part, and the file is the one its CLI left, with a login
//   other than the one of before (a CLI may renew that one and say it signed in);
// - a login came from one of the person's PCs, which says it was signed in on a device of theirs, and is what lies here now.
// A sign-in that wrote nothing gives the mark of before back, by the file's time and size; where that cannot be told (macOS
// Keychain) the plan stays 'unclear' until the next sign-in. A login that arrives while a sign-in runs waits for its end, and
// so does a sign-in to the same home in another company here.
// Logins travel with the public key of the device they were signed in on (devices/sync/kinds/logins.ts), which each company
// keeps for its own plans. That key is a claim nobody signs, so another user's PC cannot make a login the person's with it.
// Which PCs are the person's the devices list says, until they say "Not mine" about one here: then neither what it sends nor
// what was signed in on it is theirs, and a mark it had goes at once (disown).
// Without a mark (from before this file) a home is offered only where nobody else can have signed in: no company here that
// runs it ever had another user's device, and a home of its own was made on this PC by a company still here.
// Owns: that mark, its key per plan and the answer for a home without one. Never: writes a login, keeps one longer than a sign-in runs, or writes into another company.

import { existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { companyOwnership } from '../../host/company-ownership.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { REMOVED_FILE } from '../../shared/model/companies.ts';
import type { Account, ProviderId } from '../../shared/model/providers.ts';
import type { Db } from '../db/database.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { DB_FILE } from '../portability/backup.ts';
import { homesIn } from '../root/home-owners.ts';
import { bound, recorded, used, type App } from '../root/person.ts';
import { KvRepo } from '../store/kv.ts';
import { loginDir, loginFiles, readNote, writeNote, type HomeNote } from './cli-homes.ts';
import { defaultKey, homeKey, otherCompanies } from './company-homes.ts';
import { knownHomes, ownsDefault, syncedHere } from './home-access.ts';
import { loginIn, refreshToken, sameOwner, type Json } from './login-file.ts';
import { AccountRepo } from './repo.ts';

/** kv namespace: plan id → the public key of the device its login was signed in on. */
const SIGNERS = 'accounts.signer';
/** kv namespace: a PC's public key → the person's word about it here (remote/plan-offers.ts): true "It is mine", false "Not mine". */
export const PC_WORD = 'plan-pc';
/** What travels for a login of somebody else whose device this company does not know, and while a sign-in runs: no device has this key. */
const SOMEBODY = 'other';
/** A new plan's row and its home are made within this time; a plan adopted from another company gets its row after a whole sign-in. */
const MADE_MS = 5000;

type Plan = Pick<Account, 'id' | 'home' | 'provider'>;
type Lists = Pick<Numbers, 'self' | 'device' | 'deviceByKey' | 'deviceByRef'>;
type Whose = 'own' | 'other' | 'unclear';

/** The company the marks are read and written for; `env` and `homeDir`: where the CLIs' default homes lie. */
export interface Here { db: Db; app?: App; numbers?: Lists; env?: NodeJS.ProcessEnv; homeDir?: string }

/** The folder with the note of a plan's home; a CLI's default home is the PC's one, so all companies here share its note. Undefined: without companies a default home needs none. */
export function placeOf(app: App | undefined, { provider, home }: Pick<Plan, 'home' | 'provider'>): string | undefined {
  return home ?? (app?.companies && path.join(app.companies.dir, '.profiles', 'defaults', provider));
}

/** Writes what a plan's note says now; false when it does not say so afterwards. */
function keep(here: Here, plan: Plan, note: HomeNote): boolean {
  const place = placeOf(here.app, plan);
  if (!place) return true;
  try { if (!plan.home) mkdirSync(place, { recursive: true, mode: 0o700 }); } catch { return false; }
  writeNote(place, { was: undefined, stamp: undefined, pid: undefined, by: undefined, ...note, signer: note.signer });
  return readNote(place).signer === note.signer;
}

/** The time and size of a plan's login file, to tell whether anything wrote it since; undefined: its login is in no file known here. */
function stampOf({ env, homeDir }: Here, plan: Plan): string | undefined {
  const dir = loginDir(plan, env, homeDir);
  const file = loginFiles(plan.provider)[0];
  if (!dir || !file) return undefined;
  const info = statSync(path.join(dir, file), { throwIfNoEntry: false });
  return info ? `${info.mtimeMs}:${info.size}` : 'none';
}

const loginOf = ({ env, homeDir }: Here, plan: Plan): Json | undefined => {
  const dir = loginDir(plan, env, homeDir);
  const file = loginFiles(plan.provider)[0];
  return dir && file ? loginIn(plan.provider, dir, file)?.json : undefined;
};

/** A sign-in ended without one that counts: the mark of before holds only for the very file of before. */
function giveBack(here: Here, plan: Plan, { was, stamp, who }: Pick<HomeNote, 'was' | 'stamp' | 'who'>): void {
  const same = stamp !== undefined && stamp === stampOf(here, plan);
  keep(here, plan, { signer: !same || !was ? 'unclear' : was === 'none' ? undefined : was, ...(same && who ? { who } : {}) });
}

function lives(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return (error as { code?: unknown }).code === 'EPERM'; }
}

/** Whether a sign-in to this plan's home runs now, in any company here. One a crash cut off is ended first; `fresh`: none of this company's own can run yet. */
function signsIn(here: Here, plan: Plan, fresh = false): boolean {
  const place = placeOf(here.app, plan);
  const note = place ? readNote(place) : {};
  if (note.signer !== 'open') return false;
  if (lives(note.pid) && !(fresh && note.by === here.app?.dataDir)) return true;
  giveBack(here, plan, note);
  return false;
}

const tokenOf = (here: Here, plan: Plan): string | undefined => refreshToken(plan.provider, loginOf(here, plan) ?? {});

/** One sign-in: what the note (`was`, `who`), the file and its token were before it, whether another login came under it (from a PC, or from the sign-in it replaced), and the file its CLI left. */
interface SignIn { plan: Plan; was: HomeNote['was']; who?: string; stamp?: string; token?: string; arrived?: boolean; left?: string; login?: Json }

/** The sign-ins running in this company. While one runs the mark says 'open', so no login leaves this PC under the name of the one before. */
export class SignerMarks {
  private readonly running = new Map<string, SignIn>();
  private readonly here: Here & { now(): number; stopped(): boolean; again(id: string): void };

  /** `again`: a finished sign-in's login travels once more, now with who signed in; `stopped`: the app shuts down. */
  constructor(here: SignerMarks['here']) { this.here = here; }

  /** For the sign-ins (sign-in.ts). */
  readonly hooks = {
    signing: (plan: Plan): void => this.start(plan),
    exited: (plan: Plan): void => {
      const entry = this.running.get(plan.id);
      if (entry) Object.assign(entry, { left: stampOf(this.here, plan), login: loginOf(this.here, plan) });
    },
    /** `told`: the CLI's own end says it signed in; the end of a terminal window does not, nor an ACP agent's, which may have used the login it had. */
    signed: (plan: Plan, done: boolean, devices: ReadonlyArray<string | undefined>, told = true): void => {
      const entry = this.running.get(plan.id);
      this.running.delete(plan.id);
      const { stamp, was } = entry ? readNote(placeOf(this.here.app, entry.plan)!) : {};
      // What the note says by now: a login that was on its way when it began counts as before it (takeArrived), and "Not mine" said meanwhile holds (disown).
      if (entry) Object.assign(entry, { stamp, was: was ?? entry.was, arrived: entry.arrived || stamp !== entry.stamp });
      const ended = done && !this.here.stopped();
      if (entry) { if (ended) this.done(entry, devices, told); else giveBack(this.here, entry.plan, entry); }
      if (ended) this.here.again(plan.id);
    },
  };

  /** At the start: ends what a crash left open. */
  recover(plans: Plan[]): void { for (const plan of plans) signsIn(this.here, plan, true); }

  private start(plan: Plan): void {
    const place = placeOf(this.here.app, plan);
    const earlier = this.running.get(plan.id);
    if (earlier && earlier.plan.home !== plan.home) giveBack(this.here, earlier.plan, earlier); // it moved to another home meanwhile
    this.running.delete(plan.id);
    if (!place) return;
    const runs = signsIn(this.here, plan);
    const note = readNote(place);
    if (runs && note.by !== this.here.app?.dataDir) throw new WorkforceError('conflict', 'A sign-in to this plan already runs in another of your companies. Finish or close it there first.');
    // It replaces one of this company: what was before that one still counts, as far as the file tells whether that one wrote a login.
    const entry: SignIn = runs ? { plan, was: note.stamp === undefined ? 'unclear' : note.was, who: earlier?.who, stamp: note.stamp } : { plan, was: note.signer as HomeNote['was'] ?? 'none', who: note.who, stamp: stampOf(this.here, plan) };
    const open = keep(this.here, plan, { who: undefined, signer: 'open', was: entry.was, stamp: entry.stamp, pid: process.pid, by: this.here.app?.dataDir });
    if (!open && existsSync(place)) throw new WorkforceError('unavailable', 'The sign-in could not start: Autark cannot write into this plan\'s folder.');
    // What a replaced one wrote is not the login of before, and this one's CLI may only renew it.
    this.running.set(plan.id, { ...entry, token: runs ? earlier?.token : tokenOf(this.here, plan), arrived: runs && entry.stamp !== stampOf(this.here, plan) });
  }

  /** Signed in: by the person when every device that took part is theirs (undefined: this PC; one this company does not know is not), as far as the file is still the one the CLI left. */
  private done({ plan, was, who, stamp, token, arrived, left, login }: SignIn, devices: ReadonlyArray<string | undefined>, told: boolean): void {
    const { here } = this;
    const now = stampOf(here, plan);
    if (now !== undefined && now === stamp) return giveBack(here, plan, { was, stamp, who }); // it wrote no login
    if (token && token === tokenOf(here, plan)) return void keep(here, plan, { ...(who ? { who } : {}), signer: was === 'none' ? undefined : was ?? 'unclear' }); // the CLI only renewed the login of before
    const self = here.numbers?.self();
    const by = [...new Set(devices)].map((id) => (id === undefined ? undefined : { device: here.numbers?.deviceByRef(id) }));
    if (by.some((other) => other && !isMine(here, other.device))) mark(here, plan, 'other', by.length === 1 ? by[0]?.device?.key : undefined, here.now());
    else if (now === undefined && !told) keep(here, plan, { signer: was === 'none' ? undefined : was ?? 'unclear' }); // closed at this PC, signed in or not: what held before still does
    else if (by.length && (told || !arrived) && (now === undefined || now === left || sameOwner(plan.provider, login, loginOf(here, plan)) === true)) mark(here, plan, 'own', self && here.numbers?.device(self.device)?.key, here.now());
    else keep(here, plan, { signer: 'unclear' });
  }
}

/** What goes with this plan's login to another PC: the key of the device it was signed in on; undefined: this PC does not know. */
export function signerOf(here: Here, plan: Plan): string | undefined {
  const { db, app, numbers } = here;
  const place = placeOf(app, plan);
  const signer = place && readNote(place).signer;
  if (!signer || signer === 'unclear') return undefined;
  if (signer === 'open') return SOMEBODY;
  const key = new KvRepo(db).get<string>(SIGNERS, plan.id);
  if (key && isMine(here, numbers?.deviceByKey(key)) === (signer === 'own')) return key;
  const self = numbers?.self();
  return signer === 'other' ? SOMEBODY : self && numbers?.device(self.device)?.key;
}

/** This company's person has that device: the list says so, and they did not say "Not mine" about it here. One that is not known is not theirs. */
const isMine = ({ db, numbers }: Here, device: DeviceEntry | undefined): boolean =>
  device?.user !== undefined && numbers?.self()?.user === device.user && new KvRepo(db).get<boolean>(PC_WORD, device.key) !== false;

/** What a login from another PC says about who signed in: `signer` as it came, `from` the sending PC's own key. */
export interface Arrived { signer: string | undefined; from: string }

/**
 * Puts a login from another PC into this plan's home (`put`) and notes whose it is, once `stands` finds it there. `same`: it is
 * provably the login that was here. A PC with an older version names nobody: then a mark stays only for the same login,
 * another user's PC counts as somebody else, and one of the person's own leaves it unclear. Throws, with nothing put, while a
 * sign-in runs there or the note cannot be written: the login is asked for again (the sync's retry).
 */
export async function takeArrived(here: Here, plan: Plan, { signer, from }: Arrived, same: boolean, now: number, put: () => Promise<void>, stands: () => Promise<boolean>): Promise<void> {
  const place = placeOf(here.app, plan);
  if (!place) return put();
  if (signsIn(here, plan)) throw new Error('a sign-in to this plan runs here');
  const was = readNote(place).signer;
  if (!keep(here, plan, { signer: 'unclear', ...(same ? {} : { who: undefined }) })) throw new Error('the note of this plan\'s home cannot be written'); // first: a crash leaves no workspace of the login before
  await put();
  const there = await stands();
  if (readNote(place).signer === 'open') { writeNote(place, { was: 'unclear', stamp: stampOf(here, plan) }); return; } // a sign-in began: it says whose it is, by what it writes from here on
  if (!there) return; // another login lies there by now
  const mine = isMine(here, here.numbers?.deviceByKey(from));
  const hers = signer !== undefined && isMine(here, here.numbers?.deviceByKey(signer));
  if (signer === undefined) keep(here, plan, { signer: same && was ? was : mine ? 'unclear' : 'other' });
  else if (hers && (mine || (same && was === 'own'))) mark(here, plan, 'own', signer, now);
  else mark(here, plan, 'other', hers ? undefined : signer, now);
  if (readNote(place).signer === 'own' && !(await stands()) && readNote(place).signer === 'own') keep(here, plan, { signer: 'unclear' }); // another company here put its own there meanwhile
}

/** The very login that is here already came again: the person's own PC may correct the mark, anybody else only confirm it or say it is not the person's. */
export function markAgain(here: Here, plan: Plan, { signer, from }: Arrived, now: number): void {
  const place = placeOf(here.app, plan);
  if (!place || signer === undefined || signsIn(here, plan)) return;
  const says = isMine(here, here.numbers?.deviceByKey(signer)) ? 'own' : 'other';
  const was = readNote(place).signer;
  if (isMine(here, here.numbers?.deviceByKey(from)) || was === says || (was !== 'own' && says === 'other')) mark(here, plan, says, signer, now);
}

/** "Not mine" about a PC: the logins signed in on it are somebody else's from now on, also one a running sign-in would give back. */
export function disown(here: Here, key: string, now: number): void {
  for (const { key: id, value } of new KvRepo(here.db).list<string>(SIGNERS)) {
    const plan = value === key ? new AccountRepo(here.db).get(id) : undefined;
    const place = plan && placeOf(here.app, plan);
    if (!place) continue;
    const { signer, was } = readNote(place);
    if (signer === 'own') mark(here, plan, 'other', key, now);
    else if (signer === 'open' && was === 'own') writeNote(place, { was: 'other' });
  }
}

function mark(here: Here, plan: Plan, signer: Whose, key: string | undefined, now: number): void {
  const kv = new KvRepo(here.db);
  if (key === undefined || key === SOMEBODY) kv.delete(SIGNERS, plan.id);
  else if (kv.get<string>(SIGNERS, plan.id) !== key) kv.set(SIGNERS, plan.id, key, now);
  keep(here, plan, { signer });
}

/** Whether nobody but this company's person can have signed in to a home without a mark. Not known is no. */
export function surelyOwn(app: App, home: string): boolean {
  try {
    const key = homeKey(home);
    if (!knownHomes(app).mine.has(key) || syncedHere(app, home)) return false;
    const made = statSync(home).birthtimeMs;
    const runs = companiesOf(app, (row) => row.home !== null && homeKey(String(row.home)) === key).filter(({ since }) => since !== undefined);
    // The company that made it is here: its row is as old as the home. Later ones only use it; the one before them may be gone.
    return runs.some(({ since }) => made > 0 && since! <= made + MADE_MS) && runs.every(({ alone }) => alone);
  } catch { return false; }
}

/** Whether the login in a CLI's default home may be offered to this person's companies and other PCs: the home is theirs alone, and so is that login by its mark, or by the companies that run it. */
export function offersDefault(app: App | undefined, provider: ProviderId): boolean {
  if (!ownsDefault(app, provider)) return false;
  if (!app?.companies) return true;
  const { signer } = readNote(placeOf(app, { provider })!);
  if (signer) return signer === 'own';
  try {
    const ran = recorded(app, homesIn).has(defaultKey(provider));
    const all = companiesOf(app, (row) => row.provider === provider && (row.home === null || (provider === 'codex' && row.detected === 1)), ran);
    const runs = all.filter(({ since }) => since !== undefined);
    if (!ran && !runs.length) return true; // no plan here ever ran on it: only this PC's own person can have signed in
    return (runs.length ? runs : all).every(({ alone }) => alone); // it ran in a company that is not known any more: any may have been it
  } catch { return false; }
}

/** Whether this PC's person signed in to a plan: by its note, and where it has none, because nobody else can have; undefined: not known. While a sign-in runs, what was before it counts. */
export function signedByMe(app: App, plan: Pick<Plan, 'home' | 'provider'>): boolean | undefined {
  const place = placeOf(app, plan);
  const { signer, was } = place ? readNote(place) : {};
  const who = signer === 'open' ? was : signer;
  if (who === 'own' || who === 'other') return who === 'own';
  if (who === 'unclear') return undefined;
  return (plan.home ? surelyOwn(app, plan.home) : offersDefault(app, plan.provider)) || undefined;
}

/** What each company of this person here says about a home (factsOf); `gone`: also the removed ones, of which one without its plans throws, as it may have run it. */
function companiesOf(app: App, runs: (row: Record<string, unknown>) => boolean, gone = true): Array<{ since?: number; alone: boolean }> {
  const me = bound(app)!.id;
  using leases = new DisposableStack();
  return [app.dataDir, ...otherCompanies(app)].flatMap((folder) => {
    if (folder !== app.dataDir) leases.use(companyOwnership(folder, 'shared'));
    const removed = existsSync(path.join(folder, REMOVED_FILE));
    if (removed ? !gone : !used(folder) || bound({ ...app, dataDir: folder })?.id !== me) return [];
    return [factsOf(folder, runs)];
  });
}

/** Since when a company runs a home, and whether no other user's device ever belonged to it: removed ones stay in its list, one whose user is not known counts as another's. */
function factsOf(folder: string, runs: (row: Record<string, unknown>) => boolean): { since?: number; alone: boolean } {
  using db = new DatabaseSync(path.join(folder, DB_FILE), { readOnly: true });
  const since = db.prepare("SELECT provider, home, detected, created_at FROM accounts WHERE auth = 'cli'").all().filter(runs).map((row) => Number(row.created_at));
  const others = db.prepare('SELECT 1 FROM devices WHERE self = 0 AND COALESCE(user_n <> (SELECT user_n FROM devices WHERE self = 1), 1) LIMIT 1').get();
  return { ...(since.length ? { since: Math.min(...since) } : {}), alone: others === undefined };
}
