// A plan that arrives from another PC of the person runs in the home here that has a login of its address (cli-homes.ts
// arrivingHome). Its row names no workspace, so that home can be the one of their other plan at the same address: their own
// plan beside a team's seat, mostly in another company here. Until its login comes and shows that it belongs there, the plan
// is marked. While it is, the login in that home does not go out as this plan's, the arriving one replaces it only when both
// are one login or for one workspace, and a sign-in or sign-out of this plan leaves that home first (cli-homes.ts leave). A
// login that does not belong there goes into the home here that is that login's, else into a new one of the plan's own
// (devices/sync/kinds/logins.ts). The plan's removal names it by its own id, never by whose login that home holds: that
// would take out the other plan (removed-logins.ts, dismissed.ts). The mark is for that one home: it ends as the plan moves.
// Owns: the mark (this company's kv) and which home here a login belongs in. Never: writes a login, a note or an account.

import path from 'node:path';
import { loginFiles, personLogins, planWho, sameEmail } from './cli-homes.ts';
import { loginIn, sameOwner, type Json } from './login-file.ts';
import { KvRepo } from '../store/kv.ts';
import type { AccountServiceDeps } from './service-shape.ts';
import type { Account } from '../../shared/model/providers.ts';
import type { Db } from '../db/database.ts';

const BY_ADDRESS = 'accounts.by-address';

export const byAddress = {
  /** Marks an arrived plan whose home was made for another one. */
  mark: (db: Db, id: string, home: string | null, at: number): void => { if (home && path.basename(home) !== id) new KvRepo(db).set(BY_ADDRESS, id, home, at); },
  has: (db: Db, { id, home }: Pick<Account, 'id' | 'home'>): boolean => Boolean(home) && new KvRepo(db).get<string>(BY_ADDRESS, id) === home,
  clear: (db: Db, id: string): void => { new KvRepo(db).delete(BY_ADDRESS, id); },
  /** The plan as its removal may name it: a marked one by the folder of its own id, without the address its home was found by. */
  itself: (db: Db, account: Account): Account => (byAddress.has(db, account) ? { ...account, home: path.join(path.dirname(account.home!), account.id), email: undefined } : account),
};

/** The home here, of those this person has for the plan's address, that holds `login` or one for the same workspace `who`; undefined: none. */
export function homeOfLogin(accounts: string, app: AccountServiceDeps['app'], { provider, email }: Pick<Account, 'provider' | 'email'>, login: Json, who: string | undefined): string | undefined {
  const file = loginFiles(provider)[0];
  const homes = personLogins(accounts, app).filter((there) => there.provider === provider && sameEmail(there.email, email)).map(({ home }) => home);
  return homes.find((home) => file && sameOwner(provider, loginIn(provider, home, file)?.json, login) === true)
    ?? homes.find((home) => who !== undefined && planWho({ provider, home }) === who);
}
