// The push rule for employees (people of the organisation, 'per_…'): a 'person.notice' reaches their devices
// (PushService.sendToPerson – only devices holding that person's live token). Two things emit one: a line in a chat they
// are a member of (chat/delivery.ts notifyHumans – the same rule as the owner's notification: not their own lines, not
// quiet ones, the chat's level, 'important' when it rings) and a task notice for them (work given to them, its due time,
// the end of work they gave – runtime/tasks/give.ts tell). No phone switch gates it. A line in a task's thread is titled
// with its task (tasks/thread.ts); its tap opens the task.
// Owns: that bus-to-push link. Never: decides who is told about a line (delivery does), pushes to the owner (notify/service.ts
// does) or to a person outside the chat.

import type { RuntimeServices } from '../contracts.ts';
import type { PushService } from './push.ts';

type Deps = Pick<RuntimeServices, 'bus' | 'log'>;

/** Starts the rule; returns its stop. */
export function pushPeopleMessages(s: Deps, push: Pick<PushService, 'sendToPerson'>): () => void {
  return s.bus.on('person.notice', ({ personId, ...message }) => {
    push.sendToPerson(personId, message).catch((error: unknown) => s.log.warn('push to a person failed', { personId, error: String(error) }));
  });
}
