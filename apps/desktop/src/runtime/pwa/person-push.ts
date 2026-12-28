// The push rule for employees (people of the organisation, 'per_…'): a 'person.notice' reaches their devices
// (PushService.sendToPerson – only devices holding that person's live token). Two things emit one: a line in a chat they
// are a member of (chat/delivery.ts notifyHumans – the same rule as the owner's notification: not their own lines, not
// quiet ones, the chat's level, 'important' when it rings) and a task notice for them (work given to them, its due time,
// the end of work they gave – runtime/tasks/give.ts tell). No phone switch gates it. A line in a task's thread is titled
// with its task (tasks/thread.ts); its tap opens the task. A question rings once, as for the owner (notify/service.ts): its
// to-do's notice, not its line in the task's chat right after (22.12.2026).
// A line or a meeting's start for another CEO of the company also reaches the phones paired at that CEO's own PCs, which this PC holds (held.ts).
// Owns: that bus-to-push link. Never: decides who is told about a line (delivery does), pushes to the owner (notify/service.ts
// does) or to a person outside the chat.

import type { RuntimeServices } from '../contracts.ts';
import '../contracts/numbers.ts'; // services.numbers (module augmentation)
import { heldSubs, ownerHeld, pushTo } from './held.ts';
import { pushPayload, URGENT, type PushMessage, type PushService } from './push.ts';

type Deps = Pick<RuntimeServices, 'bus' | 'log' | 'clock'> & Partial<Pick<RuntimeServices, 'db' | 'host' | 'numbers'>>;

/** How long after a to-do's notice a line about it counts as the to-do's own. */
const ASK_LINE_MS = 3000;

/** Starts the rule; returns its stop. */
export function pushPeopleMessages(s: Deps, push: Pick<PushService, 'sendToPerson'>): () => void {
  const asked = new Map<string, { taskId?: string; at: number }>(); // each person's newest to-do notice
  return s.bus.on('person.notice', ({ personId, ...message }) => {
    const last = asked.get(personId);
    if (message.kind === 'todo') asked.set(personId, { taskId: message.taskId, at: s.clock.now() });
    else if (message.kind === 'reply' && message.taskId && last?.taskId === message.taskId && s.clock.now() - last.at < ASK_LINE_MS) return;
    push.sendToPerson(personId, message, ...(message.silent ? [{ silent: true }] : [])).catch((error: unknown) => s.log.warn('push to a person failed', { personId, error: String(error) }));
    if (message.conversationId && (message.kind === 'reply' || message.kind === 'important' || message.tag?.startsWith('call-start:'))) toTheirPhones(s, personId, message);
  });
}

/** A chat line for another CEO: to the phones paired at that CEO's own PCs. */
function toTheirPhones(s: Deps, personId: string, message: PushMessage & { silent?: boolean }): void {
  const { db, host, numbers, clock, log } = s;
  const user = numbers?.userOf(personId);
  if (!db || !host || user?.role !== 'ceo' || user.n === numbers?.self()?.user) return;
  const failed = (error: unknown): void => log.warn('push to another CEO failed', { personId, error: String(error) });
  try {
    const phones = ownerHeld(s, heldSubs(db), user.n).filter((phone) => !message.notDevice || phone.deviceId !== message.notDevice);
    if (phones.length) pushTo({ db, host, clock, log }, phones, pushPayload(message, { silent: message.silent }), { urgent: URGENT.has(message.kind) }).catch(failed);
  } catch (error) {
    failed(error);
  }
}
