// Which colour a login has among the logins of its plan kind (2.1.118): `Account.tone`, 0 for the first (the kind's own colour),
// 1 for the next … (ui/lib/plan-ink.ts draws them). A login gets its number once, the lowest one free, and keeps it: a login
// that is added or removed moves no other. The number stands in the login's row, so every device and phone of the company shows
// the same colour (devices/sync/tables.ts). Two devices that numbered a login each while they were apart may have given the
// same number: then the older login keeps it and the other moves on – the same choice on every device, so they agree again.
// A plan that came from the company a person works for keeps what that company gave it; the person's own logins go around it.
// Owns: these numbers. Never: a colour, a key (it has no usage of a plan), the row of another company's plan.

import type { Bus } from '../bus.ts';
import type { Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { Account } from '../../shared/model/providers.ts';
import { planFrom } from '../devices/sync/employee.ts';
import { AccountRepo } from './repo.ts';

type Login = Pick<Account, 'id' | 'provider' | 'auth' | 'tone' | 'createdAt'>;

/** The numbers to write so that no two logins of one plan kind share one (empty: all is well); `guest`: another company's plan. */
export function toneMoves(accounts: readonly Login[], guest: (id: string) => boolean): Map<string, number> {
  const kinds = new Map<string, Login[]>();
  for (const account of accounts) if (account.auth === 'cli') kinds.set(account.provider, [...(kinds.get(account.provider) ?? []), account]);
  const moves = new Map<string, number>();
  for (const logins of kinds.values()) {
    const taken = new Set<number>();
    const own: Login[] = [];
    for (const login of logins) if (guest(login.id)) taken.add(login.tone ?? 0); else own.push(login);
    own.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    const without = own.filter((login) => {
      if (login.tone === undefined || taken.has(login.tone)) return true;
      taken.add(login.tone);
      return false;
    });
    for (const login of without) {
      let free = 0;
      while (taken.has(free)) free += 1;
      taken.add(free);
      moves.set(login.id, free);
    }
  }
  return moves;
}

/**
 * Numbers the logins here now and whenever one comes or changes; returns the off switch. Started after the sync listens
 * (main.ts): a number given before that would never reach the other devices.
 */
export function startTones(deps: { db: Db; bus: Bus; log?: Logger }): () => void {
  const repo = new AccountRepo(deps.db);
  const settle = () => {
    try {
      const moves = toneMoves(repo.list(), (id) => planFrom(deps.db, id) !== undefined);
      if (!moves.size) return;
      deps.db.tx(() => { for (const [id, tone] of moves) repo.setTone(id, tone); });
      for (const id of moves.keys()) { const account = repo.get(id); if (account) deps.bus.emit('account.upserted', account); }
    } catch (error) { deps.log?.warn('login colours not settled', { error: String(error) }); }
  };
  settle();
  return deps.bus.on('account.upserted', settle);
}
