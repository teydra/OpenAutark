// Who uses a plan login: "Who uses it" on its row in Settings › Models (AccountRow.tsx). "Only me" is all of this person's own
// devices, "Everyone" the whole company. Where another CEO works too there is "CEOs" between them: every CEO's PC has the plan,
// the members' have not (runtime/accounts/only-me.ts). A plan from before that choice is the CEOs' there, so it shows as that.
// Owns: the choices, the one a plan has and what choosing another sends. Never: decides which PC gets the plan.

import type { Account } from '../../shared/model/providers.ts';
import { colleagues } from '../lib/people.ts';

export type PlanUser = 'me' | 'ceos' | 'everyone';
interface PlanUsers { value: PlanUser; options: ReadonlyArray<{ value: PlanUser; label: string }>; title: string }

const ME = { value: 'me', label: 'Only me' } as const;
const CEOS = { value: 'ceos', label: 'CEOs' } as const;
const EVERYONE = { value: 'everyone', label: 'Everyone' } as const;

export function planUsers(account: Pick<Account, 'thisPcOnly' | 'onlyFor'>): PlanUsers {
  const several = colleagues().some((person) => person.role === 'ceo');
  const value = !account.thisPcOnly ? 'everyone' : several && account.onlyFor?.ref === undefined ? 'ceos' : 'me';
  return several
    ? { value, options: [ME, CEOS, EVERYONE], title: 'Only me: all of your own devices. CEOs: the other CEOs too. Everyone: the whole company.' }
    : { value, options: [ME, EVERYONE], title: 'Only me: all of your own devices. Everyone: the others in this company too.' };
}

/** What accounts.update gets for this choice; `ceos` only where it is meant: a PC with an app from before does not know it. */
export const usersPatch = (who: PlanUser): { thisPcOnly: boolean; ceos?: true } => ({ thisPcOnly: who !== 'everyone', ...(who === 'ceos' ? { ceos: true } : {}) });
