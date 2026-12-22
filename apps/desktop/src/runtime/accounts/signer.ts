// Who signed in to the login a plan home holds: this company's person or somebody else. A plan shared with a company works on
// everyone's PC there, but only the person who signed in to it is offered it in their other companies (adoption.ts). An e-mail
// or a shared PC says nothing about that, so the home's note carries it (HomeNote.signer): 'own' once the person finished a
// sign-in here, and for a login that came from another PC what that PC's device list entry says – logins travel with the
// public key of the device they were signed in on (devices/sync/kinds/logins.ts), which each company keeps for its own plans.
// A home without a mark (from before this file, or from a PC with an older version) counts as the person's own only where
// nobody else can have signed in: this PC made it for a sign-in, or the company that made it never had another user's PC.
// Everything else is not offered until the person signs in to it once more.
// Owns: that mark, its key per plan and the answer for a home without one. Never: reads a login, or writes into another company.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { companyOwnership } from '../../host/company-ownership.ts';
import { REMOVED_FILE } from '../../shared/model/companies.ts';
import type { Account } from '../../shared/model/providers.ts';
import type { Db } from '../db/database.ts';
import type { Numbers } from '../numbers/types.ts';
import { DB_FILE } from '../portability/backup.ts';
import { bound, type App } from '../root/person.ts';
import { KvRepo } from '../store/kv.ts';
import { readNote, writeNote } from './cli-homes.ts';
import { homeKey, otherCompanies } from './company-homes.ts';
import { exclusiveHome } from './home-access.ts';

/** kv namespace: plan id → the public key of the device its login was signed in on. */
const SIGNERS = 'accounts.signer';
/** What travels for a login of somebody else whose device this company does not know, and while a sign-in runs: no device has this key. */
const SOMEBODY = 'other';

type Plan = Pick<Account, 'id' | 'home'>;
type Lists = Pick<Numbers, 'self' | 'device' | 'deviceByKey' | 'deviceByRef'>;

/** The sign-ins running here: what each home's mark said before. While one runs the mark says neither, so no login leaves this PC under the name of the one before. */
export class SignerMarks {
  private readonly before = new Map<string, { home: string; signer?: 'own' | 'other' }>();

  /** For the sign-ins (sign-in.ts); `again`: a finished one's login travels once more, now with who signed in. */
  hooks(deps: { db: Db; numbers?: Lists; now(): number; stopped(): boolean; again(id: string): void }) {
    return {
      signing: (account: Plan): void => this.start(account),
      signed: (account: Plan, done: boolean, device?: string): void => {
        if (!done || deps.stopped()) return this.stopped(account.id);
        this.done(deps.db, deps.numbers, account, device, deps.now());
        deps.again(account.id);
      },
    };
  }

  start(account: Plan): void {
    if (!account.home) return;
    const { signer } = readNote(account.home);
    const earlier = this.before.get(account.id);
    if (earlier?.home !== account.home || signer !== 'open') this.before.set(account.id, { home: account.home, ...(signer && signer !== 'open' ? { signer } : {}) });
    writeNote(account.home, { signer: 'open' });
  }

  /** It ended without a sign-in: the login of before is still there. */
  stopped(id: string): void {
    const earlier = this.before.get(id);
    this.before.delete(id);
    if (earlier && readNote(earlier.home).signer === 'open') writeNote(earlier.home, { signer: earlier.signer });
  }

  /** Signed in: by the person at this PC, or by whoever holds the phone it was asked for on (`device`: its id). */
  done(db: Db, numbers: Lists | undefined, account: Plan, device: string | undefined, now: number): void {
    this.before.delete(account.id);
    const self = numbers?.self();
    const by = device === undefined ? undefined : numbers?.deviceByRef(device);
    if (by && self && by.user !== self.user) mark(db, account, 'other', by.key, now);
    else mark(db, account, 'own', self && numbers?.device(self.device)?.key, now);
  }
}

/** What goes with this plan's login to another PC: the key of the device it was signed in on; undefined: this PC does not know. */
export function signerOf(db: Db, numbers: Lists | undefined, account: Plan): string | undefined {
  const signer = account.home ? readNote(account.home).signer : undefined;
  if (!signer) return undefined;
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
 * person's own leaves the question open.
 */
export function markArrived(db: Db, numbers: Lists | undefined, account: Plan, { signer, from }: Arrived, same: boolean, now: number): void {
  if (!account.home) return;
  if (signer !== undefined) mark(db, account, isMine(numbers, signer) ? 'own' : 'other', signer, now);
  else if (same && readNote(account.home).signer) return;
  else if (numbers?.self()?.user !== from) mark(db, account, 'other', undefined, now);
  else if (readNote(account.home).signer) writeNote(account.home, { signer: undefined });
}

/** The very login that is here already came again: the person's own PC may correct the mark, anybody else only fill in or confirm it. */
export function markAgain(db: Db, numbers: Lists | undefined, account: Plan, { signer, from }: Arrived, now: number): void {
  if (!account.home || signer === undefined) return;
  const mine = isMine(numbers, signer) ? 'own' : 'other';
  const here = readNote(account.home).signer;
  if (here !== 'open' && (!here || here === mine || numbers?.self()?.user === from)) mark(db, account, mine, signer, now);
}

function mark(db: Db, account: Plan, signer: 'own' | 'other', key: string | undefined, now: number): void {
  if (!account.home) return;
  const kv = new KvRepo(db);
  if (key === undefined || key === SOMEBODY) kv.delete(SIGNERS, account.id);
  else if (kv.get<string>(SIGNERS, account.id) !== key) kv.set(SIGNERS, account.id, key, now);
  if (readNote(account.home).signer !== signer) writeNote(account.home, { signer });
}

/** Whether nobody but this company's person can have signed in to a home without a mark. Not known is no. */
export function surelyOwn(app: App, home: string): boolean {
  const kept = exclusiveHome(app, home);
  if (kept && !kept.synced) return true; // made here for a sign-in, and only ever this person's
  try {
    const me = bound(app)!.id;
    const key = homeKey(home);
    using leases = new DisposableStack();
    const companies = [app.dataDir, ...otherCompanies(app)].flatMap((folder) => {
      if (folder !== app.dataDir) leases.use(companyOwnership(folder, 'shared'));
      if (existsSync(path.join(folder, REMOVED_FILE)) || !existsSync(path.join(folder, DB_FILE)) || bound({ ...app, dataDir: folder })?.id !== me) return [];
      return [factsOf(folder, key)];
    });
    const [maker] = companies.filter((company) => company.since !== undefined).sort((a, b) => a.since! - b.since!);
    return maker ? maker.alone : companies.every((company) => company.alone); // no company names it any more: it may be from any of them
  } catch { return false; }
}

/** Since when a company runs the home, and whether no other user's PC ever belonged to it (removed ones stay in its list). */
function factsOf(folder: string, key: string): { since?: number; alone: boolean } {
  using db = new DatabaseSync(path.join(folder, DB_FILE), { readOnly: true });
  const since = db.prepare("SELECT home, created_at FROM accounts WHERE auth = 'cli' AND home IS NOT NULL").all()
    .filter((row) => homeKey(String(row.home)) === key).map((row) => Number(row.created_at));
  const others = db.prepare("SELECT 1 FROM devices WHERE self = 0 AND kind = 'pc' AND user_n IS NOT (SELECT user_n FROM devices WHERE self = 1) LIMIT 1").get();
  return { ...(since.length ? { since: Math.min(...since) } : {}), alone: others === undefined };
}
