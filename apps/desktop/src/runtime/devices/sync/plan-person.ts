// 24.12.2026 (5.1.25): a PC that goes to another person of its company (company/give.ts and its way back, or it joins again
// as somebody else's) leaves the plans behind that are not for whoever has it now: another CEO's "Only me", and for a member
// every plan the members don't have. Nothing here knows who sat at this PC when a plan was signed in, so nobody else gets it
// with the PC: the row and its login files go from here alone. No removal travels to the PCs that still have it. On a
// return the other PCs are asked for the plan by key (position.ts), even when it was this PC that wrote the last change.
// Whose the plans here were named for is noted, so a change is seen whoever made it, also one that came while the app was
// off or was cut short; without a note (the first start with it, a company opened from a backup) there is nothing to leave.
// It runs a moment later: a gift is one transaction that can still fail, and one made apart may be undone in the same
// exchange (keep-one.ts). Until then such a plan goes to no other PC of the new person's (access.ts outgoing).
// Owns: that note, which plans leave and taking them off this PC. Never: whose a device is, or a plan the company gave a
// member's PC (its own word on it counts: employee.ts).

import type { Db } from '../../db/database.ts';
import type { UserEntry } from '../../numbers/types.ts';
import { chosenLater, rowKeptTo, wordOf } from '../../accounts/only-me.ts';
import { takingOut } from '../../accounts/taking-out.ts';
import { isCeo } from '../../company/rules.ts';
import { KvRepo } from '../../store/kv.ts';
import { errorText, unref } from '../basics.ts';
import { DevicesRepo } from '../repo.ts';
import type { Wire } from './kinds/kind.ts';
import { planFrom } from './employee.ts';
import { droppedLoginFiles, removeLoginFiles } from './login-cleanup.ts';
import type { DeviceSync } from './pull.ts';


/** kv: the person (their users ref) the plans here are named for. */
export const PLAN_PERSON = 'accounts.person';
export const notePerson = (db: Db, ref: string, at: number): void => new KvRepo(db).set(PLAN_PERSON, 'ref', ref, at);

/** A CEOs-only plan must not reach a member's other PCs in the moment before the row goes away. */
export function changingHands(db: Db, user: { role: string; ref?: string }): boolean {
  if (user.role !== 'member') return false;
  const before = new KvRepo(db).get<string>(PLAN_PERSON, 'ref');
  return before !== undefined && before !== user.ref;
}

/** A local gap, not a removal. The other PCs may still have the row, or only a withdrawal from a member's PC. */
export function leftHere(db: Db, id: string): { h: string } | undefined {
  return db.get<{ h: string }>("SELECT h FROM feed WHERE kind = 'accounts' AND id = ? AND l < 0", [id]);
}

/** A withdrawal names nobody: don't turn the local gap into a removal. Nor reopen what was private with an older row. */
export function stillAway(db: Db, wire: Wire, ref: string): boolean {
  const local = leftHere(db, wire.id);
  if (!local) return false;
  if (!wire.s) return !wire.who;
  const holder = wordOf(local.h)?.ref;
  if (!holder || chosenLater(wire.s.only_for, local.h)) return false;
  return holder !== ref || rowKeptTo(wire.s) !== holder || chosenLater(local.h, wire.s.only_for);
}

/** The plans here that are not for `user`, whose PC this is now. */
function leaving(db: Db, user: UserEntry): string[] {
  return db.all<{ id: string; this_pc_only: number; only_for: string | null }>("SELECT id, this_pc_only, only_for FROM accounts WHERE auth = 'cli' AND this_pc_only = 1")
    .filter((row) => rowKeptTo(row) !== user.ref && (rowKeptTo(row) !== undefined || !isCeo(user)) && planFrom(db, row.id) === undefined)
    .map(({ id }) => id);
}

/** Takes one plan off this PC. */
function leave({ s, feed }: DeviceSync, id: string): Promise<void> {
  const account = s.accounts.get(id)!;
  return takingOut(s.db, [account.provider], async () => {
    const removed = s.db.tx(() => {
      const result = s.accounts.remove(id, { synced: true });
      if (s.accounts.get(id)) throw new Error('the plan is still here');
      // A negative version is below even a first row. Keep the last private choice, never the plan or a login.
      feed.put('accounts', id, { l: -1, at: 0, by: '', h: account.onlyFor?.ref ? JSON.stringify(account.onlyFor) : '' });
      return { result };
    });
    await removed.result;
    using leases = new DisposableStack();
    await removeLoginFiles(droppedLoginFiles(s.host?.app, s.paths.accounts, account, s.accounts.list(), leases, true));
  });
}

/** Looks once whose PC this is; when it is somebody else's than the note says, the plans that are not for them leave. */
export async function settlePerson(core: DeviceSync): Promise<void> {
  const { s, numbers } = core;
  const me = numbers.self();
  const user = me && numbers.user(me.user);
  if (!user) return;
  const kv = new KvRepo(s.db);
  const before = kv.get<string>(PLAN_PERSON, 'ref');
  if (before === user.ref) return;
  if (before !== undefined) for (const id of leaving(s.db, user)) {
    await leave(core, id);
    s.log.info('a plan of the person who had this PC left it', { account: id });
  }
  // Even an offline gift and return changes the turn. Old positions must ask again, also on a link already up.
  s.db.tx(() => {
    if (before !== undefined) kv.set(PLAN_PERSON, 'turn', (kv.get<number>(PLAN_PERSON, 'turn') ?? 0) + 1, s.clock.now());
    notePerson(s.db, user.ref, s.clock.now());
  });
  if (before !== undefined) for (const pc of new DevicesRepo(s.db).list({ kinds: ['pc'] })) {
    if (!pc.self && s.devices.online(pc.id)) void core.pull(pc.id);
  }
}

const SOON_MS = 0;

/** Looks now and a moment after each `look()`, one at a time. */
export function followPerson(core: DeviceSync, ms = SOON_MS): { look(): void; stop(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = settlePerson(core).catch((error: unknown) => { core.s.log.warn('plans at start not settled', { error: errorText(error) }); });
  const settle = () => {
    timer = undefined;
    last = last.then(() => settlePerson(core)).catch((error: unknown) => core.s.log.warn('plans of the person who had this PC not taken off', { error: errorText(error) }));
  };
  return {
    look: () => { if (!timer) unref(timer = setTimeout(settle, ms)); },
    stop: () => { clearTimeout(timer); timer = undefined; },
  };
}
