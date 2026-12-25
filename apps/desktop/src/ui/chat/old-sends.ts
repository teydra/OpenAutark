// Lines an earlier version kept for sending. They do not say who wrote them, and pending-sends.ts shows and sends a line only for
// its author (16.1.20), so without this an update would hide a message that still waits. At page start each gets its author
// once and is an ordinary line from then on, also without a connection. Who that is:
// - the desktop window's lines are the owner's: the runtime attaches its own window as nobody else (runtime/entry-electron.ts);
// - a phone's or browser's are of the person that version's app snapshot names ('offline', pwa/device-copy.ts).
// Only `recordKey` is added, so that version still reads the line too. A write that failed leaves the line as it was, for the
// next start; without a snapshot that names somebody it stays as it is, neither shown nor sent.
// Owns: the author of the old lines. Never: their shapes (outbox-line.ts), or shows, sends or removes a line.

import type { SessionInfo } from '../../shared/api/methods.ts';
import type { KeyValue } from '../lib/outbox.ts';
import { platform } from '../lib/platform.ts';
import { idbChange } from '../pwa/idb.ts';
import { isLine, type EarlierLine, type OutboxLine, type Unnamed } from './outbox-line.ts';

const unnamed = (value: unknown): value is Unnamed<OutboxLine> | Unnamed<EarlierLine> => isLine(value) && value.recordKey === undefined;

/** The author by the rule of lib/draft-author.ts localAuthor, for the session that snapshot kept ('': nobody can be named). */
function authorIn(snapshot: unknown): string {
  const was = (snapshot as { session?: Partial<SessionInfo> | null } | null | undefined)?.session;
  if (was?.kind === 'owner' || was?.kind === 'device') return 'owner';
  return was?.kind === 'person' && was.person?.id ? `person:${encodeURIComponent(was.person.id)}` : '';
}

/** Gives each line without an author its own; pending-sends.ts runs it before it first lists the lines. */
export async function claimOldLines(kv: KeyValue): Promise<void> {
  const lines = (await kv.values('chat:')).filter(unnamed);
  if (!lines.length) return;
  const author = platform === 'desktop' ? 'owner' : authorIn(await kv.get('offline'));
  if (!author) return;
  for (const { id, conversationId } of lines) {
    const key = `chat:${id}`;
    const recordKey = `composer:${author}:${encodeURIComponent(conversationId)}`; // composer/record-take.ts recordKey, for that author
    const named = (row: unknown) => (unnamed(row) ? { ...row, recordKey } : undefined); // another window may have named or sent it meanwhile
    try {
      if (typeof globalThis.indexedDB?.open === 'function') {
        await idbChange([key], ([row]) => { const line = named(row); return line && [[key, line]]; });
      } else { // a test's map has no transactions
        const line = named(await kv.get(key));
        if (line) await kv.set(key, line);
      }
    } catch { /* this one waits for the next start, the others go on */ }
  }
}
