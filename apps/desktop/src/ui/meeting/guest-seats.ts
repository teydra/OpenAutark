// Who is in a meeting's call, as its browser guests see it (guest-host.ts sends it): opaque ids, names, who can be heard or seen.
// Every device of a person has a seat of its own. One of them has the sound and another may show the screen (chat/call/quiet-state.ts),
// and this window can be the quiet one: with one seat for each person the guests could sit with a device that says nothing.
// Owns: that list. Never: the connections or who is let in.

import type { CallMember } from '../../shared/model/call.ts';
import { cleanGuestName, guestId, type GuestPerson } from './guest-link.ts';

/** The line to another window in the call (chat/call/people-call.ts MemberLine), and the id its person or agent has for the guests. */
export interface Seat { line: { name: string; agent?: string; own?: true }; seat: string; /** The guests hear this one through an outside meeting, not from its window. */ away?: boolean }

const media = (one: Seat): { media?: true } => (one.away ? {} : { media: true });

/** The opaque id guests know one of the call's people or agents by. */
const idOf = (ids: Map<string, string>, key: string): string => ids.get(key) ?? ids.set(key, guestId()).get(key)!;

/**
 * `me`: this window; `mine`: the name its person has in `members`. Gives each agent's picture in `seats` the id its agent has, which
 * stays the same with a picture or without.
 */
export function guestRoster(me: { id: string; name: string }, mine: string, members: readonly CallMember[], seats: readonly Seat[], ids: Map<string, string>, speaking: ReadonlySet<string>): GuestPerson[] {
  const people: GuestPerson[] = [{ ...me, media: true }];
  const devices = new Map<string, GuestPerson[]>();
  const showing = new Set<string>();
  for (const one of seats) {
    const { agent, name, own } = one.line;
    if (agent) showing.add(one.seat = idOf(ids, `agent:${agent}`));
    else if (own) people.push({ id: one.seat, name: me.name, ...media(one) });
    else if (name) devices.set(name, [...(devices.get(name) ?? []), { id: one.seat, name: cleanGuestName(name) || 'Member', ...media(one) }]);
  }
  const named = new Set([mine]);
  for (const member of members) {
    const name = cleanGuestName(member.name) || 'Member';
    if (member.kind === 'agent') {
      const id = idOf(ids, `agent:${member.id ?? member.name}`);
      people.push({ id, name, agent: true, ...(showing.has(id) ? { media: true as const } : {}), ...(speaking.has(member.id ?? '') ? { speaking: true as const } : {}) });
    } else if (devices.has(member.name)) {
      people.push(...devices.get(member.name)!);
      devices.delete(member.name);
      named.add(member.name);
    } else if (!named.has(member.name)) {
      named.add(member.name);
      people.push({ id: idOf(ids, `person:${member.name}`), name });
    }
  }
  return [...people, ...[...devices.values()].flat()]; // a line can be there before the call's list names its person
}
