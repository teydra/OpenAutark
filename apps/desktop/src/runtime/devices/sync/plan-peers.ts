// Which linked PCs share a plan with this PC (owner 22.11.2026: "Pläne, wenn die für alle in der Firma aktiviert sind …
// sollen auf jedem PC verwendet werden können – für die Agenten, die da drauf laufen, und fürs Transkribieren"). A plan
// "on all PCs of this company" (Account.thisPcOnly not set) goes to every PC of the company: the CEO's own PCs and every
// employee's PC. On an employee's PC, a plan that came from its company goes back only to the company's PCs (its refreshed
// login and its readings: the CLI there rotates the token like a second process here); the person's own plans never do.
// Only a CLI plan with a login home of its own (Codex, Claude Code) reaches an employee's PC: a CLI with one sign-in per PC
// (Gemini CLI) would read the person's own login there as the company's, and an API key or an environment variable is
// no plan the person's PC could run (review 22.11.2026).
// One runtime is one seat at one company, so every 'employer' link is that company's PC (the origin a row names is the
// PC that sent it last – any of them).
// Owns: that one rule. Never: sends, reads a login or decides anything else about a link.

import type { RuntimeServices } from '../../contracts.ts';
import type { Account } from '../../../shared/model/providers.ts';
import { isPlanProvider } from '../../../shared/model/plan-roles.ts';
import { ownHomes } from '../../accounts/cli-homes.ts';
import { keptTo } from '../../accounts/only-me.ts';
import { changingHands, leftHere } from './plan-person.ts';
import { planFrom } from './employee.ts';
import { isOwnPc, links, type Link } from './home.ts';

type PlanFacts = Pick<Account, 'id' | 'provider' | 'auth' | 'thisPcOnly' | 'onlyFor'>;

/** Whether a plan can be another person's PC's too: a CLI plan with a login home of its own. */
export function personPlan(account: Pick<Account, 'provider' | 'auth'>): boolean {
  return account.auth === 'cli' && isPlanProvider(account.provider) && ownHomes(account.provider);
}

/** Whether the link `link` to the PC `id` shares the plan `account`: a person's own PCs always (U14), another CEO's unless it is one CEO's alone; others only when everyone uses it. */
function sharesPlan(db: RuntimeServices['db'], link: Link, account: PlanFacts, id: string): boolean {
  if (link.kind === 'ceo') return keptTo(account) === undefined || isOwnPc(db, id);
  if (account.thisPcOnly || !personPlan(account)) return false;
  const from = planFrom(db, account.id);
  // the company's plan goes back to the company's PCs, the person's own stays here; to an employee only this company's own
  return link.kind === 'employer' ? from !== undefined : from === undefined;
}

/** A side of a link as the version-vector sync sees it (access.ts): its user's number and role. */
type Side = { user: { n: number; ref?: string; role: 'ceo' | 'member' } };

/**
 * identity-sync P6b – the same rule by users, for the plan readings and logins units (access.ts): whether `account`'s plan
 * goes between `self` and `other`. A person's own devices share every plan, two CEOs' PCs every one that is not one
 * CEO's alone (accounts/only-me.ts); between the company and a member's device only a CLI plan with a login home of its own – the company's plan to it and back,
 * never the person's own; two members' devices nothing. A plan not shared with others (thisPcOnly) stays with its user.
 */
export function planShared(db: RuntimeServices['db'], account: PlanFacts | undefined, self: Side, other: Side, id = account?.id): boolean {
  if (!account && id && leftHere(db, id)) return false;
  if (account?.thisPcOnly && !keptTo(account) && changingHands(db, self.user)) return false;
  if (self.user.n === other.user.n) return !account || !keptTo(account) || keptTo(account) === self.user.ref;
  // a plan whose row is not here (yet, or a twin of one here: accounts/twins.ts) still goes between the CEO users' PCs – its write finds the plan
  if (self.user.role === 'ceo' && other.user.role === 'ceo') return !account || keptTo(account) === undefined;
  if (!account || account.thisPcOnly || !personPlan(account)) return false;
  const from = planFrom(db, account.id);
  if (self.user.role === 'ceo') return from === undefined; // to and from a member's device: this company's own plan
  return other.user.role === 'ceo' && from !== undefined; // on the member's device: the company's plan goes back
}

/** The linked PCs that share the plan `account`. */
export function planPeers(db: RuntimeServices['db'], account: PlanFacts): string[] {
  return links(db).filter(({ link, record }) => sharesPlan(db, link, account, record.id)).map(({ record }) => record.id);
}
