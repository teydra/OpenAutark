// Fest round 22.11.2026 (state, not messages): an event that is the whole current state of something no method reads is kept –
// heard from the start, with or without a connection (a restarted runtime hears main's replay before any port connects) –
// and a phone's or browser's connection that joins its topic gets it at once, so it knows after every (re)connect whether an
// update waits. The window has main's own `update.state`; a CLI's `wf events` hears only news.
// 25.12.2026: `chats.loading` (devices/sync/chat-hold.ts) is kept too, also for the window: one that opens while the chats of
// another PC still come shows it at once.
// Owns: the last payload of each such event and who gets it on joining. Never: sends it (rpc/server.ts deliver).

import { topicOf, type EventName } from '../../shared/api/events.ts';
import type { ClientScope, Topic } from '../../shared/api/protocol.ts';
import type { RuntimeServices } from '../contracts.ts';

const KEPT: readonly EventName[] = ['update.state', 'chats.loading'];

export class KeptEvents {
  private readonly last = new Map<EventName, unknown>();
  private readonly offs: Array<() => void> = [];

  constructor(services: () => RuntimeServices) {
    try {
      const { bus } = services();
      for (const event of KEPT) this.offs.push(bus.on(event, (data: unknown) => { this.last.set(event, data); }));
    } catch { /* services without a bus (the repair runtime): nothing to keep */ }
  }

  /** The kept state of every topic a phone's, a browser's or the window's connection just joined (it had none of them in `before`). */
  *joined({ scope, topics }: { scope: ClientScope; topics: ReadonlySet<Topic> }, before: ReadonlySet<Topic>): Generator<[Topic, EventName, unknown]> {
    const window = scope.kind === 'owner' && scope.desktop === true;
    if (scope.kind !== 'device' && scope.kind !== 'person' && !window) return;
    for (const [event, data] of this.last) {
      if (window && event !== 'chats.loading') continue;
      const topic = topicOf(event, data);
      if (!before.has(topic) && topics.has(topic)) yield [topic, event, data];
    }
  }

  close(): void { for (const off of this.offs.splice(0)) off(); }
}
