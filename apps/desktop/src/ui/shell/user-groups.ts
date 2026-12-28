// The users of this PC with their companies, for every place that lists or asks for one: the profile menu, "New company" and the
// first question (Stanislaus 28.12.2026: one menu; before, users stood in a window of their own beside it).
// A company from before this PC told users apart belongs to one person with all others like it (runtime/root/local-users.ts).
// Owns: that grouping, and the press that opens a user's window. Never: makes a user or a company (the runtime does).

import type { CompanyEntry, LocalUserCard } from '../../shared/model/companies.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import type { ParamsOf } from '../../shared/api/methods.ts';

export interface UserGroup extends LocalUserCard { current: boolean; companies: CompanyEntry[] }

/** The user of this window first, then the others; a user without a company has an empty list. A home whose user has neither a
 *  name nor a My ID is a beginning nobody finished, and is left out. */
export function userGroups(entries: CompanyEntry[], users: readonly LocalUserCard[] = []): UserGroup[] {
  const keyOf = (entry: CompanyEntry) => (entry.userAdded && entry.profile ? entry.profile.id : '');
  const groups = new Map<string, UserGroup>();
  const put = (key: string, card: LocalUserCard | undefined, entry?: CompanyEntry) => {
    const group = groups.get(key) ?? { id: card?.id ?? '', name: '', current: false, companies: [] };
    groups.set(key, group);
    if (!group.name && card?.name) Object.assign(group, { id: card.id, name: card.name, photo: card.photo });
    if (entry?.current) group.current = true;
    if (entry && !entry.home) group.companies.push(entry);
  };
  const listed = new Set(users.map(({ id }) => id));
  const own = entries.filter((entry) => entry.current);
  for (const entry of [...own, ...entries.filter((one) => !one.current)]) {
    if (entry.home && !entry.current && !entry.profile?.name && !listed.has(entry.profile?.id ?? '')) continue;
    put(keyOf(entry), entry.profile, entry);
  }
  for (const user of users) {
    const known = entries.find((entry) => entry.profile?.id === user.id);
    put(known ? keyOf(known) : user.id, user);
  }
  return Array.from(groups.values());
}

export const userName = (user: Pick<UserGroup, 'name'>): string => user.name || 'Unnamed user';

/** The window of a user without a company, or of a new one. */
export function openUser(who: ParamsOf<'profiles.open'>): void {
  rpc.call('profiles.open', who).catch((error: unknown) => toastError(error, 'Could not open the user'));
}
