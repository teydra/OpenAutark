// Two CEOs in one company: what the open window or phone of one of them hears of the other's own chat with an agent
// (chat/own-pair.ts). Its list row goes to nobody but its CEO. Its lines go to the first CEO too, who may read a chat of the
// company by its id (rpc/actor.ts), never to a later one. A removal passes: it names an id and nothing else. Whose a chat is
// is asked once and kept until that chat, a person or a device changes, because every line of a running turn comes by here;
// where nothing is told apart (a member's PC, or before the numbers are given) that is asked again each time.
// Owns: that answer for one event. Never: says whose a chat is, what a call answers (rpc/actor.ts), or what an employee hears
// (people/events.ts); an agent's own session hears what it did before.

import type { EventName } from '../../shared/api/events.ts';
import type { ClientScope, Topic } from '../../shared/api/protocol.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { ownChats, type OwnChats } from '../chat/own-pair.ts';
import type { RuntimeServices } from '../contracts.ts';
import { isPersonScope } from '../security/rpc-guard.ts';

const CHAT = 'chat:';
/** What can change whose a chat is, for every chat. */
const WHOSE: ReadonlySet<EventName> = new Set<EventName>(['numbers.changed', 'person.upserted', 'device.upserted']);

export class OwnEvents {
  private readonly services: () => RuntimeServices;
  private rule: OwnChats | null | undefined;
  private readonly theirs = new Map<string, boolean>();

  constructor(services: () => RuntimeServices) {
    this.services = services;
  }

  /** Every event, before it goes to anyone: what is kept here may be out of date now. */
  heard(event: EventName, data: unknown): void {
    if (WHOSE.has(event)) this.forget();
    else if (event === 'conversation.upserted' || event === 'conversation.removed') this.theirs.delete((data as { id: string }).id);
  }

  /** Nobody listens any more, so nothing tells what changes: the next one asks again. */
  forget(): void {
    this.rule = undefined;
    this.theirs.clear();
  }

  /** Whether this event stays away from a connection of `scope`. */
  hides(scope: ClientScope, topic: Topic, event: EventName, data: unknown): boolean {
    const row = event === 'conversation.upserted';
    if ((!row && !topic.startsWith(CHAT)) || !isPersonScope(scope)) return false;
    const services = this.services();
    const own = (this.rule ??= ownChats(services) ?? null);
    const id = row ? (data as { id: string }).id : topic.slice(CHAT.length);
    if (!own || !id || (!row && own.me === HUMAN_ID)) return false;
    let theirs = this.theirs.get(id);
    if (theirs === undefined) {
      const chat = services.chats.get(id);
      theirs = chat !== undefined && own.others(chat, services.chats.members(id));
      this.theirs.set(id, theirs);
    }
    return theirs;
  }
}
