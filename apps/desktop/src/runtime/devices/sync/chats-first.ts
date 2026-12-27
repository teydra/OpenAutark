// The chats come first: a PC that is new or was away for long gets them ahead of the rest of the change list, where they
// stand among a hundred thousand other lines (25.12.2026: 9 % of the lines, and the chat list was right after the last of
// them). It is the same request ('feed.pull') with the place it has got to in the chats (`chats`); a PC that knows it
// answers from here while more than one answer is missing, any other sends the ordinary lines, as ever. The position in the
// list does not move by it: the ordinary run follows, without the chat lines that came this way; one that did not work is
// asked for by its key (position.ts).
// First what a chat and its lines name, and which lines were removed; then chat by chat, the newest chat first: its lines in
// the order they have on this PC, then the owner's read marks of it. So "after the last one read" means the same lines on both.
// Owns: which of these lines come when, and how far an asker is. Never: who may have a line (serve.ts), what is written (apply.ts).

import type { Db } from '../../db/database.ts';
import { entry, type Entry, type Feed, type FeedRow } from './feed.ts';
import type { DeviceSync } from './pull.ts';
import type { Ask } from './serve.ts';

/** The next one to look at: 0 – what chats name, after the place `at` in the list; 1 – the chats made before `at`, and of `chat` what follows its line `line` through `last` (absent on older PCs). */
export type ChatsNext = [part: 0 | 1, at: number, chat: string, line: number, last?: number];

/**
 * How far the chats of the list `epoch` are on the asking PC: all its changes up to `since` – and, on the way there, up to
 * `upTo` once nothing is `next` any more. The answering PC keeps it; the asking one only hands it back.
 */
export interface ChatsPlace { epoch: string; since: number; upTo?: number; next?: ChatsNext | null }

/** Behind a chat's last line: its read marks went out too. */
const ENDED = Number.MAX_SAFE_INTEGER;
export const START: ChatsNext = [0, 0, '', 0];
const NEWEST: ChatsNext = [1, Number.MAX_SAFE_INTEGER, '', 0];

const isPlace = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isNext = (value: unknown): value is ChatsNext =>
  Array.isArray(value) && (value.length === 4 || (value.length === 5 && isPlace(value[4]))) &&
  (value[0] === 0 || value[0] === 1) && isPlace(value[1]) && typeof value[2] === 'string' && isPlace(value[3]);

/**
 * What an asker says of its chats, `after` being its position in this list and `epoch` the list's id for it. Undefined: nothing
 * of this very list – also when the list is behind what the asker had of it (this PC came back from a backup): then the
 * numbers past there stand for other lines by now, and its chats start over like the rest.
 */
export function placeOf(ask: Ask, after: number, epoch: string, latest: number): ChatsPlace | undefined {
  const place = (ask.chats && typeof ask.chats === 'object' ? ask.chats : {}) as Partial<ChatsPlace>;
  if (place.epoch !== epoch || (ask.epoch === epoch && ask.after !== after)) return undefined;
  return [place.since, place.upTo ?? 0].every((at) => isPlace(at) && at <= latest) ? place as ChatsPlace : undefined;
}

/** The next chat lines for an asker that is at `place` with its chats; undefined: it gets an ordinary answer, as all it misses fits into one. */
export function chatsNext(sync: DeviceSync, place: ChatsPlace | undefined, after: number, epoch: string): { epoch: string; since: number; upTo: number; next: ChatsNext } | undefined {
  if (place && place.upTo !== undefined && isNext(place.next)) return { epoch, since: place.since, upTo: place.upTo, next: place.next };
  if (!sync.feed.more(after, sync.pageSize)) return undefined;
  return { epoch, since: Math.max(after, place?.since ?? 0), upTo: sync.feed.latest(), next: START };
}

/** Chats where a line or the read marks changed after a place; with none yet, all of them are looked at. */
const CHANGED = `AND id IN (SELECT m.conversation_id FROM feed f JOIN messages m ON m.id = f.id WHERE f.kind = 'messages' AND f.gone = 0 AND f.seq > ? AND f.seq <= ?
  UNION ALL SELECT id FROM feed WHERE kind = 'reads' AND gone = 0 AND seq > ? AND seq <= ?)`;

/** The lines from `next` on that changed after `since`, each with the place behind it; a chat's end is a step of its own, with its read marks if they changed. */
export function* chatLines(db: Db, feed: Feed, since: number, upTo: number, next: ChatsNext, many: number): Generator<[line: Entry | undefined, next: ChatsNext]> {
  let [part, at, chat, line, last] = next;
  // The chat it stopped in has another id or time by now (numbers/restamp.ts): the chats of that time go once more, whole.
  if (chat && !db.get('SELECT 1 FROM conversations WHERE id = ? AND created_at = ?', [chat, at])) [at, chat, line] = [at + 1, '', 0];
  while (part === 0) {
    const named = db.all<FeedRow>(
      `SELECT * FROM feed WHERE kind IN ('people', 'spaces', 'agents', 'conversations', 'tasks', 'messages') AND (kind <> 'messages' OR gone = 1)
         AND (gone = 0 OR ? > 0) AND +seq > ? AND +seq <= ? ORDER BY +seq LIMIT ?`, [since, Math.max(since, at), upTo, many]).map(entry);
    for (const one of named) yield [one, [0, one.seq, '', 0]];
    if (named.length === many) at = named[many - 1].seq;
    else [part, at, chat, line] = NEWEST;
  }
  for (let older: Array<{ id: string; created_at: number }> = []; ;) {
    // Stop at the last line the chat had when we reached it, even if a whole page arrives between answers.
    // An edit moves a line past upTo in the feed, not in its chat: send it in place, before later lines and the read marks.
    while (chat && line < ENDED) {
      last ??= Number(db.get<{ seq: number | null }>('SELECT MAX(seq) AS seq FROM messages WHERE conversation_id = ?', [chat])?.seq ?? 0);
      const lines = db.all<FeedRow & { place: number }>(
        `SELECT f.*, m.seq AS place FROM messages m CROSS JOIN feed f ON f.kind = 'messages' AND f.id = m.id
          WHERE m.conversation_id = ? AND m.seq > ? AND m.seq <= ? AND f.seq > ? AND f.gone = 0 ORDER BY m.seq LIMIT ?`, [chat, line, last, since, many]);
      for (const row of lines) yield [entry(row), [1, at, chat, (line = Number(row.place)), last]];
      if (lines.length === many) continue;
      line = ENDED;
      // The one read entry can move past upTo before we reach this chat. Send it once, even then:
      // it can name a line we just sent, and a mark beyond last waits for its line (read-marks.ts).
      const read = feed.get('reads', chat);
      yield [read && read.seq > since && !read.gone ? read : undefined, [1, at, chat, ENDED]];
    }
    if (!older.length) older = db.all( // many at once: there is no index in this order
      `SELECT id, created_at FROM conversations WHERE (created_at, id) < (?, ?) ${since > 0 ? CHANGED : ''} ORDER BY created_at DESC, id DESC LIMIT ?`,
      [at, chat, ...(since > 0 ? [since, upTo, since, upTo] : []), many]);
    const one = older.shift();
    if (!one) return;
    [at, chat, line, last] = [Number(one.created_at), one.id, 0, undefined];
  }
}
