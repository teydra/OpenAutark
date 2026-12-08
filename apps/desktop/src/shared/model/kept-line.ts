// A chat line kept in a task's room (runtime tasks/thread.ts keepLine): what both the runtime and the UI read from it.
// "New task from this message" (08.12.2026: the message stood twice, once as the person's own words even when an agent
// wrote it): its quote, under whoever wrote it, is the task's request and is written nowhere else. Its status details name
// the person who asked (`requestBy`) – only while the quote shows the words whole.
// Owns: reading that name. Never: writes a line.

import type { Message } from './chat.ts';

/** The person whose request this kept line is (they made the task from that message), else undefined. */
export function requestBy(line: { meta?: Message['meta'] }): string | undefined {
  const by = line.meta?.status?.details?.requestBy;
  return typeof by === 'string' ? by : undefined;
}
