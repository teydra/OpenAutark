// Where a line on its way stands in its chat's list (Einfach-Runde 29.11.2026): after the newest stored line, outside every page,
// copy and read mark. A line on its way is a Message with state 'sending' (chat/pending-sends.ts); a PC's row with the same id
// replaces it (store.ts putMessage). Its seq is the newest stored seq – so no reader of "the newest seq" (read marks, the pill)
// sees it – and it sorts after every stored row, also one that arrives with that seq.
// Owns: these order rules. Never: holds a list or a signal (store.ts does).

import type { Message } from '../../shared/model/chat.ts';

/** A line on its way (chat/pending-sends.ts): it exists on this device only, until a PC's row with its id replaces it. */
export const isSending = (message: Pick<Message, 'state'>): boolean => message.state === 'sending';

/** The newest seq of a PC's row in `list` (0: none) – what a line on its way is placed at. */
export function newestStoredSeq(list: readonly Message[]): number {
  for (let i = list.length - 1; i >= 0; i--) if (!isSending(list[i])) return list[i].seq;
  return 0;
}

/**
 * A line's place on a phone that reads its local store (lib/local-store.ts, phone-local 02.12.2026): a PC's seq is that PC's
 * own (the sync leaves it behind), so there a line's seq is its time – which a run's answer gets again when it ends (B-080),
 * so it moves to the end as on the PC. One rule for every line that enters a list there: a unit, an action's answer, an
 * older page – and the read mark is the read line's place (pwa/unit-views.ts).
 */
export const placedLocally = (message: Message): Message => (message.seq === message.createdAt ? message : { ...message, seq: message.createdAt });

/** Seq order, lines on their way last (stable among themselves). */
export const byPlace = (a: Message, b: Message): number => Number(isSending(a)) - Number(isSending(b)) || a.seq - b.seq;

/** The page's rows with the lines on their way that no row of the page replaces (and no removal named): those stand last, at the page's newest seq. */
export function withSending(rows: Message[], current: readonly Message[], gone?: ReadonlyMap<string, Message | null>): Message[] {
  const known = new Set(rows.map((row) => row.id));
  const on = current.filter((line) => isSending(line) && !known.has(line.id) && gone?.get(line.id) !== null);
  if (!on.length) return rows;
  const seq = newestStoredSeq(rows);
  return [...rows, ...on.map((line) => ({ ...line, seq }))];
}
