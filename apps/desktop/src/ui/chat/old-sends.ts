// Lines an earlier version kept for sending. They do not say who wrote them, and pending-sends.ts shows and sends a line only for
// its author (16.1.20), so without this an update would hide a message that still waits. At page start each gets its author
// once and is an ordinary line from then on, also without a connection. Who that is:
// - the desktop window's lines are the owner's: the runtime attaches its own window as nobody else (runtime/entry-electron.ts);
// - a phone's or browser's are of the person that version's app snapshot names ('offline', pwa/device-copy.ts).
// Only `recordKey` is added, so that version still reads the line too. A write that failed leaves the line as it was, for the
// next start; without a snapshot that names somebody it stays as it is, neither shown nor sent.
// Owns: the shapes a kept line can have, and the author of the old ones. Never: shows, sends or removes a line.

import type { ParamsOf, SessionInfo } from '../../shared/api/methods.ts';
import type { KeyValue } from '../lib/outbox.ts';
import { platform } from '../lib/platform.ts';
import { idbChange } from '../pwa/idb.ts';
import type { Draft } from './composer/draft.ts';
import type { OutboxLine } from './pending-sends.ts';

/** The shape before OutboxLine: the params for the PC and a copy of the draft. */
export interface EarlierLine {
  recordKey: string;
  id: string;
  conversationId: string;
  at: number;
  params: ParamsOf<'messages.send'>;
  draft: Pick<Draft, 'text' | 'secrets' | 'level' | 'replyTo' | 'marks'>;
  held?: Record<string, Blob>;
}

type Unnamed<T> = Omit<T, 'recordKey'> & { recordKey?: unknown };

/** A line in either shape, whether it names its author or not. */
export function isLine(value: unknown): value is Unnamed<OutboxLine> | Unnamed<EarlierLine> {
  const line = value as Partial<OutboxLine & EarlierLine> | null | undefined;
  if (typeof line?.id !== 'string' || typeof line.conversationId !== 'string' || typeof line.at !== 'number') return false;
  if (line.params && line.draft) return typeof line.params.body === 'string' && typeof line.draft.text === 'string';
  return typeof line.body === 'string' && typeof line.text === 'string' && Array.isArray(line.attachments);
}

/** The line as the page works with it; on the disk it keeps its shape until something else of it changes. */
export function upgrade(line: OutboxLine | EarlierLine): OutboxLine {
  if (!('params' in line)) return line;
  const { params, draft } = line;
  return {
    recordKey: line.recordKey, id: line.id, conversationId: line.conversationId, at: line.at,
    text: draft.text, attachments: [...(params.attachments ?? [])], secrets: draft.secrets, level: draft.level ?? 'normal',
    ...(draft.replyTo ? { replyTo: draft.replyTo } : {}), ...(draft.marks ? { marks: draft.marks } : {}),
    body: params.body, mentions: params.mentions ?? [], as: params.silent ? 'silent' : params.priority === 'important' ? 'important' : 'normal',
    ...(params.speech ? { speech: params.speech } : {}), ...(params.marks ? { sentMarks: params.marks } : {}),
    ...(line.held ? { held: line.held } : {}),
  };
}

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
