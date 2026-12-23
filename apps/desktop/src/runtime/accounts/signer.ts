// Who signed in to the login a plan home holds: this company's person or somebody else. A plan shared with a company works on
// everyone's PC there, but only the person who signed in to it is offered it in their other companies (adoption.ts). An e-mail
// or a shared PC says nothing about that, so the home's note carries it (HomeNote.signer): 'own' once the person finished a
// sign-in here, and for a login that came from another PC what that PC's device list entry says – logins travel with the
// public key of the device they were signed in on (devices/sync/kinds/logins.ts), which each company keeps for its own plans.
// That key is a claim nobody signs, so another user's PC cannot make a login the person's with it. 'unclear': the person's own
// PC sent it with an older version, which names nobody.
// A home without a mark (from before this file) counts as the person's own only where nobody else can have signed in: a
// company still here made it on this PC, and no company here that runs it ever had another user's device. Everything else is
// not offered until the person signs in to it once more. A CLI's default home gets no note: this PC's record says whether
// it may be offered (home-access.ts markDefault).
// Owns: that mark, its key per plan and the answer for a home without one. Never: reads a login, or writes into another company.

import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { companyOwnership } from '../../host/company-ownership.ts';
import { REMOVED_FILE } from '../../shared/model/companies.ts';
import type { Account } from '../../shared/model/providers.ts';
import type { Db } from '../db/database.ts';
import type { Numbers } from '../numbers/types.ts';
import { DB_FILE } from '../portability/backup.ts';
import { bound, used, type App } from '../root/person.ts';
import { KvRepo } from '../store/kv.ts';
import { loginFiles, readNote, writeNote } from './cli-homes.ts';
import { homeKey, otherCompanies } from './company-homes.ts';
import { knownHomes, markDefault, syncedHere } from './home-access.ts';

/** kv namespace: plan id → the public key of the device its login was signed in on. */
const SIGNERS = 'accounts.signer';
/** What travels for a login of somebody else whose device this company does not know, and while a sign-in runs: no device has this key. */
const SOMEBODY = 'other';
/** A new plan's row and its home are made within this time; a plan adopted from another company gets its row after a whole sign-in. */
const MADE_MS = 5000;

type Plan = Pick<Account, 'id' | 'home' | 'provider'>;
type Lists = Pick<Numbers, 'self' | 'device' | 'deviceByKey' | 'deviceByRef'>;
type Whose = 'own' | 'other' | 'unclear';

/** The state of a plan's login file, to tell whether a sign-in cut off by a crash wrote one; undefined: it cannot be told. */
function stampOf({ provider, home }: Plan): string | undefined {
  const file = home && loginFiles(provider)[0];
  if (!file) return undefined;
  const info = statSync(path.join(home, file), { throwIfNoEntry: false });
  return info ? `${info.mtimeMs}:${info.size}` : 'none';
}

/** The sign-ins running here. While one runs the mark says 'open', so no login leaves this PC under the name of the one before; the note keeps what it said (`was`). */
export class SignerMarks {
  private readonly running = new Map<string, string>();

  /** For the sign-ins (sign-in.ts); `again`: a finished one's login travels once more, now with who signed in. */
  hooks(deps: { db: Db; app?: App; numbers?: Lists; now(): number; stopped(): boolean; again(id: string): void }) {
    return {
      signing: (account: Plan): void => this.start(account),
      signed: (account: Plan, done: boolean, device?: string): void => {
        if (!done || deps.stopped()) return this.stopped(account.id);
        const own = this.done(deps.db, deps.numbers, account, device, deps.now());
        if (!account.home) markDefault(deps.app, account.provider, own);
        deps.again(account.id);
      },
    };
  }

  /** After a crash during a sign-in: the login that is still the one of before gets its mark back, any other stays open. */
  recover(accounts: Plan[]): void {
    for (const account of accounts) if (account.home && readNote(account.home).signer === 'open') { this.leftOver(account); restore(account.home); }
  }

  start(account: Plan): void {
    if (!account.home) return;
    const { signer } = readNote(account.home);
    if (signer !== 'open') writeNote(account.home, { signer: 'open', was: signer ?? 'none', stamp: stampOf(account) });
    else if (!this.running.has(account.id)) this.leftOver(account);
    this.running.set(account.id, account.home);
  }

  private leftOver(account: Plan): void {
    const { stamp } = readNote(account.home!);
    if (!stamp || stamp !== stampOf(account)) writeNote(account.home!, { was: undefined, stamp: undefined });
  }

  /** It ended without a sign-in: the login of before is still there. */
  stopped(id: string): void {
    const home = this.running.get(id);
    this.running.delete(id);
    if (home) restore(home);
  }

  /** Signed in: by the person at this PC, or by whoever holds the device it was finished on (`device`: its id; one this company does not know is not theirs). Answers whether it was the person. */
  done(db: Db, numbers: Lists | undefined, account: Plan, device: string | undefined, now: number): boolean {
    this.running.delete(account.id);
    const self = numbers?.self();
    const by = device === undefined ? undefined : numbers?.deviceByRef(device);
    const own = device === undefined || (self !== undefined && by?.user === self.user);
    mark(db, account, own ? 'own' : 'other', own ? self && numbers?.device(self.device)?.key : by?.key, now);
    return own;
  }
}

function restore(home: string): void {
  const { signer, was } = readNote(home);
  if (signer === 'open' && was) writeNote(home, { signer: was === 'none' ? undefined : was, was: undefined, stamp: undefined });
}

/** What goes with this plan's login to another PC: the key of the device it was signed in on; undefined: this PC does not know. */
export function signerOf(db: Db, numbers: Lists | undefined, account: Plan): string | undefined {
  const signer = account.home ? readNote(account.home).signer : undefined;
  if (!signer || signer === 'unclear') return undefined;
  if (signer === 'open') return SOMEBODY;
  const key = new KvRepo(db).get<string>(SIGNERS, account.id);
  if (key && isMine(numbers, key) === (signer === 'own')) return key;
  const self = numbers?.self();
  return signer === 'other' ? SOMEBODY : self && numbers?.device(self.device)?.key;
}

const isMine = (numbers: Lists | undefined, key: string): boolean => {
  const me = numbers?.self()?.user;
  return me !== undefined && numbers?.deviceByKey(key)?.user === me;
};

/** What a login from another PC says about who signed in: `signer` as it came, `from` the sending device's user. */
export interface Arrived { signer: string | undefined; from: number }

/**
 * A login from another PC goes into this plan's home. `same`: it is provably the login that was here. A PC with an older
 * version names nobody: then a mark stays only for the same login, another user's PC counts as somebody else, and one of the
 * person's own leaves it unclear. Answers whose it is now; undefined: as before.
 */
export function markArrived(db: Db, numbers: Lists | undefined, account: Plan, { signer, from }: Arrived, same: boolean, now: number): Whose | undefined {
  const here = account.home ? readNote(account.home).signer : undefined;
  if (signer === undefined && same && (here || !account.home)) return undefined;
  const mine = numbers?.self()?.user === from;
  const whose = signer === undefined ? (mine ? 'unclear' : 'other') : isMine(numbers, signer) && (mine || (same && here === 'own')) ? 'own' : 'other';
  mark(db, account, whose, whose === 'other' && signer !== undefined && isMine(numbers, signer) ? undefined : signer, now);
  return whose;
}

/** The very login that is here already came again: the person's own PC may correct the mark, anybody else only confirm it or say it is not the person's. */
export function markAgain(db: Db, numbers: Lists | undefined, account: Plan, { signer, from }: Arrived, now: number): void {
  if (!account.home || signer === undefined) return;
  const says = isMine(numbers, signer) ? 'own' : 'other';
  const here = readNote(account.home).signer;
  if (here === 'open') return;
  const known = here === 'own' || here === 'other';
  if (numbers?.self()?.user === from || here === says || (!known && says === 'other')) mark(db, account, says, signer, now);
}

function mark(db: Db, account: Plan, signer: Whose, key: string | undefined, now: number): void {
  if (!account.home) return;
  const kv = new KvRepo(db);
  if (key === undefined || key === SOMEBODY) kv.delete(SIGNERS, account.id);
  else if (kv.get<string>(SIGNERS, account.id) !== key) kv.set(SIGNERS, account.id, key, now);
  const note = readNote(account.home);
  if (note.signer !== signer || note.was) writeNote(account.home, { signer, was: undefined, stamp: undefined });
}

/** Whether nobody but this company's person can have signed in to a home without a mark. Not known is no. */
export function surelyOwn(app: App, home: string): boolean {
  try {
    if (!knownHomes(app).mine.has(homeKey(home)) || syncedHere(app, home)) return false;
    const me = bound(app)!.id;
    const made = statSync(home).birthtimeMs;
    const key = homeKey(home);
    using leases = new DisposableStack();
    const runs = [app.dataDir, ...otherCompanies(app)].flatMap((folder) => {
      if (folder !== app.dataDir) leases.use(companyOwnership(folder, 'shared'));
      const removed = existsSync(path.join(folder, REMOVED_FILE));
      if (!removed && (!used(folder) || bound({ ...app, dataDir: folder })?.id !== me)) return [];
      const facts = factsOf(folder, key); // throws for a removed company whose plans are gone: it may have run this home
      return facts.since === undefined ? [] : [{ since: facts.since, alone: facts.alone }];
    });
    // The company that made it is here: its row is as old as the home. Later ones only use it; the one before them may be gone.
    return runs.some(({ since }) => made > 0 && since <= made + MADE_MS) && runs.every(({ alone }) => alone);
  } catch { return false; }
}

/** Since when a company runs the home, and whether no other user's device ever belonged to it (removed ones stay in its list). */
function factsOf(folder: string, key: string): { since?: number; alone: boolean } {
  using db = new DatabaseSync(path.join(folder, DB_FILE), { readOnly: true });
  const since = db.prepare("SELECT home, created_at FROM accounts WHERE auth = 'cli' AND home IS NOT NULL").all()
    .filter((row) => homeKey(String(row.home)) === key).map((row) => Number(row.created_at));
  const others = db.prepare('SELECT 1 FROM devices WHERE self = 0 AND user_n IS NOT (SELECT user_n FROM devices WHERE self = 1) LIMIT 1').get();
  return { ...(since.length ? { since: Math.min(...since) } : {}), alone: others === undefined };
}
