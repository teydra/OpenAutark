// The person's switches on one account (AccountService.update; split out of service.ts at its line limit, calls P4b
// 07.12.2026): plan credits (B-083), extra usage past a plan's limit (17.11.2026), who uses a plan login (17.11.2026).
// Credit-only approval is separate (#504). The ChatGPT plan voice has no switch of its own since 17.12.2026 – the one voice
// choice (settings.voice.engine) decides.
// 24.12.2026: with several CEOs "Only me" names its person (only-me.ts), and only whoever signed in to a plan says that of it:
// it takes the plan off the other CEOs' PCs, so on one of those it would take the plan from its owner.
// Owns: which account may carry which switch, the word a plan starts with, and that a login worked when it was switched off
// (remote/keychain-offer.ts asks). Never: the person-only checks
// (rpc/handlers/providers.ts) or saving.

import { createHash } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import { creditsPossible, extraUsageOf } from '../../shared/model/charge.ts';
import { canReserve, RESERVE_MAX } from '../../shared/model/plan-reserve.ts';
import { isPlanProvider } from '../../shared/model/plan-roles.ts';
import type { Account } from '../../shared/model/providers.ts';
import { isCeo, listedDevices, severalCeos } from '../company/rules.ts';
import type { Db } from '../db/database.ts';
import { planFrom } from '../devices/sync/employee.ts';
import { KvRepo } from '../store/kv.ts';
import { byAddress } from './address-home.ts';
import { syncedHere } from './home-access.ts';
import { keptTo, removalMark, type OnlyFor } from './only-me.ts';
import type { AccountServiceDeps } from './service-shape.ts';
import { signedByMe } from './signer.ts';

const DISABLED_CHECK = 'accounts.disabled-check';
type CheckedLogin = { id: string; createdAt: number; checkedAt?: number | null; home?: string | null; email?: string | null };
// Only a fingerprint in this company: another row, home, address or check cannot inherit a success.
function fingerprint({ createdAt, checkedAt, home, email }: CheckedLogin): string {
  return createHash('sha256').update(JSON.stringify([createdAt, checkedAt, home, email])).digest('hex');
}
export function hasDisabledCheck(kv: KvRepo, row: CheckedLogin): boolean {
  return row.checkedAt != null && kv.get<string>(DISABLED_CHECK, row.id) === fingerprint(row);
}
/** Disable replaces the state, not the login. Remember only an actual success, never a bare checked_at. */
export function keepKeychainCheck(db: Db, account: Account, enabled: boolean, now: number): void {
  if (account.provider !== 'claude' || account.auth !== 'cli' || (!enabled && !account.enabled && account.state === 'disabled')) return;
  const kv = new KvRepo(db);
  if (!enabled && account.enabled && (account.state === 'ok' || account.state === 'cooling') && account.checkedAt !== undefined && account.email?.trim()) {
    kv.set(DISABLED_CHECK, account.id, fingerprint(account), now);
  } else kv.delete(DISABLED_CHECK, account.id);
}

/** `ceos`: beside thisPcOnly, every CEO keeps the plan, not this person alone. */
export interface AccountSwitches { credits?: boolean; extraUsage?: boolean; reservePercent?: number; thisPcOnly?: boolean; ceos?: boolean }

type Here = Pick<AccountServiceDeps, 'db' | 'app' | 'numbers'>;

/** Applies the switches in `patch` to `next` (a copy of `account`); throws for one the account cannot carry. */
export function applySwitches(account: Account, next: Account, patch: AccountSwitches, here: Here, now: number): void {
  if (patch.credits === true) {
    // a mark elsewhere would book real pay-per-use spend as "plan, no charge"
    if (!creditsPossible(account)) throw new WorkforceError('bad_request', 'Plan credits come with an Anthropic, OpenAI or OpenAI-compatible key (a subscription such as Qwen Token Plan).');
    next.credits = true;
  } else if (patch.credits === false) delete next.credits;
  // a plan may go on past its limit on the provider's extra usage (billed by the provider) – the person's switch, off by default
  if (patch.extraUsage === true) {
    const can = extraUsageOf(account);
    if (!can.ok) throw new WorkforceError('bad_request', can.why);
    next.extraUsage = true;
  } else if (patch.extraUsage === false) delete next.extraUsage;
  if (patch.reservePercent === 0) delete next.reservePercent;
  else if (patch.reservePercent !== undefined) { // 29.12.2026: the share of a plan's week kept for the person (plan-reserve.ts)
    if (!canReserve(account)) throw new WorkforceError('bad_request', 'Only a plan that says how much of its week is left can keep a reserve.');
    if (!Number.isInteger(patch.reservePercent) || patch.reservePercent < 0 || patch.reservePercent > RESERVE_MAX) throw new WorkforceError('bad_request', `A reserve is a whole number from 0 to ${RESERVE_MAX} percent.`);
    next.reservePercent = patch.reservePercent;
  }
  // who uses a plan login: this person, the CEOs, or everyone in the company (PCs that lose it drop their copy)
  if (typeof patch.thisPcOnly === 'boolean') {
    if (account.auth !== 'cli') throw new WorkforceError('bad_request', 'Only a plan login can stay on this PC.');
    if (patch.thisPcOnly) next.thisPcOnly = true; else delete next.thisPcOnly;
    const word = chosen(account, patch.thisPcOnly && !patch.ceos, here, now);
    if (word) next.onlyFor = word;
  }
}

/**
 * The choice as the row keeps it; undefined: this PC has none to add, the switch alone says it. Only whoever may keep the plan
 * dates it: another CEO who has not heard yet that its owner took it back would otherwise open it again with a later time.
 */
function chosen(account: Account, onlyMe: boolean, here: Here, now: number): OnlyFor | undefined {
  const own = ownRef(here.numbers);
  if (own !== undefined && mayKeep(account, own, here)) {
    const at = Math.max(now, (account.onlyFor?.at ?? 0) + 1); // later than what it replaces, also where the clocks of two PCs differ
    return onlyMe ? { ref: own, at } : { was: own, at };
  }
  if (onlyMe && amongCeos(here.numbers)) throw new WorkforceError('bad_request', 'Only the person who signed in to this plan can keep it to themselves, on the PC where they signed in.');
  return undefined;
}

/** Whether this PC's person may keep a plan to themselves: it is theirs already, no other CEO can have brought it, or they signed in to it here. */
function mayKeep(account: Account, own: string, { db, app, numbers }: Here): boolean {
  if (planFrom(db, account.id) !== undefined) return false; // the company's, on a member's PC
  if (account.onlyFor?.ref === own || account.onlyFor?.was === own) return true;
  if (account.onlyFor?.ref !== undefined || account.onlyFor?.was !== undefined) return false;
  if (!amongCeos(numbers)) return true;
  if (!app || byAddress.has(db, account)) return false; // it arrived from another PC, into the home of another plan
  return signedByMe(app, account) ?? Boolean(account.home && !syncedHere(app, account.home));
}

const ownRef = (numbers: Here['numbers']): string | undefined => {
  const mine = numbers?.self();
  return mine && numbers?.user(mine.user)?.ref;
};

/** Whether this PC belongs to one of several CEOs, whose PCs have the same plans. */
const amongCeos = (numbers: Here['numbers']): boolean => {
  const mine = numbers?.self();
  return Boolean(numbers && mine && severalCeos(numbers) && isCeo(numbers.user(mine.user)));
};

/** Whether the plan is another CEO's here, by what is known of whose it is: only they take it from the company. One whose person is no CEO any more, or has no PC left to do it on, is anybody's to remove. */
export function anothersPlan({ onlyFor }: Pick<Account, 'onlyFor'>, numbers: Here['numbers']): boolean {
  const owner = onlyFor?.ref ?? onlyFor?.was;
  if (owner === undefined || owner === ownRef(numbers) || !amongCeos(numbers)) return false;
  const theirs = numbers!.userOf(owner);
  return isCeo(theirs) && listedDevices(numbers!).some((device) => device.kind === 'pc' && device.user === theirs!.n);
}

/** An unfinished Claude or Codex entry must be as private as a new sign-in (firstWord), even on a member's PC
 * or with just one CEO today. Other providers still guard against taking another CEO's pending entry. */
export function reusable(account: Account, numbers: Here['numbers']): boolean {
  if (isPlanProvider(account.provider)) {
    if (!account.thisPcOnly || account.onlyFor?.was) return false;
    const ref = ownRef(numbers);
    return ref === undefined ? !account.onlyFor && !amongCeos(numbers) : account.onlyFor?.ref === ref;
  }
  return !amongCeos(numbers) || (keptTo(account) !== undefined && keptTo(account) === ownRef(numbers));
}

/** The plan was just removed here by this PC's person: the change list says so, as only that takes it from their other PCs too (devices/sync/plan-owner.ts). */
export function noteRemoved({ db, numbers }: Here, id: string): void {
  db.run("UPDATE feed SET h = ? WHERE kind = 'accounts' AND id = ? AND gone = 1", [removalMark(ownRef(numbers)), id]);
}

/** What a plan starts with that is added on this PC: its person's alone. */
export const firstWord = ({ numbers }: Here, now: number): Pick<Account, 'thisPcOnly' | 'onlyFor'> => {
  const ref = ownRef(numbers);
  return { thisPcOnly: true, ...(ref === undefined ? {} : { onlyFor: { ref, at: now } }) };
};

/**
 * The plans here that are this person's alone from before the choice was kept, with that word: whoever becomes a CEO here
 * later finds them kept to their person. Where there are several CEOs already, every one of them has these plans and works
 * with them; nothing says whose they are, so they stay the CEOs' until somebody chooses.
 */
export function ownAtFirst(here: Here, accounts: Account[]): Account[] {
  const ref = ownRef(here.numbers);
  if (ref === undefined || amongCeos(here.numbers)) return [];
  return accounts.filter((a) => a.auth === 'cli' && a.thisPcOnly && !a.onlyFor && planFrom(here.db, a.id) === undefined)
    .map((account) => ({ ...account, onlyFor: { ref, at: 0 } }));
}
