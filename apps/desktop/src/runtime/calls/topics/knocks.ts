// Owns: one queue per live call. Both admission and matching need to see the same pending
// requests and refusals. Never: grants, offers or membership.

import type { RoomAnswer, RoomTopic } from '../../../shared/model/room-topics.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { granted } from './admission.ts';
import type { Current } from './current.ts';

export type Kind = 'agent' | 'person';
interface Knock {
  id: string;
  kind: Kind;
  requestId: string;
  until: number;
  denied?: true;
  notify: Set<(answer: RoomAnswer) => void>;
}
const queues = new WeakMap<object, Map<string, Map<string, Knock>>>();
export const key = (kind: Kind, id: string) => kind + ':' + id;

export function finish(knock: Knock, state: RoomAnswer): void {
  for (const tell of knock.notify) tell(state);
  knock.notify.clear();
}

export function clearKnocks(s: RuntimeServices, call: string): void {
  const rooms = queues.get(s), queue = rooms?.get(call);
  rooms?.delete(call);
  if (queue) for (const knock of queue.values()) finish(knock, 'denied');
}

export function pending(s: RuntimeServices, room: Current) {
  const rooms = queues.get(s) ?? new Map<string, Map<string, Knock>>();
  queues.set(s, rooms);
  const queue = rooms.get(room.call) ?? new Map<string, Knock>();
  rooms.set(room.call, queue);
  for (const [k, item] of queue) {
    if (!room.who(item.kind, item.id) || room.entry === 'open' || (!item.denied && item.until <= s.clock.now())) {
      queue.delete(k);
      finish(item, 'denied');
    }
  }
  return queue;
}

/** A suggestion is useful only at the same "ready" door the person sees. */
export function entryState(s: RuntimeServices, room: Current, queue: Map<string, Knock>, kind: Kind, id: string): RoomTopic['state'] {
  if (room.inside(kind, id)) return 'inside';
  if (room.entry === 'open') return 'ready';
  if ((kind === 'person' && id === room.starter) || granted(s, room.chat, room.call, kind, id)) return 'approved';
  const own = queue.get(key(kind, id));
  return own ? own.denied ? 'denied' : 'pending' : 'ready';
}
