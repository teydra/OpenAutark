// The chat with one friend on this PC (29.12.2026): a file per friend, only ever added to.
//   {id, at, by: 'me' | 'them', text}   a line
//   {id, got: true}                     one of the friend's devices has it
// A line with an id that is there already changes nothing, so a message that comes twice stands once. A last line that was cut off
// by a crash is skipped. The order is the order of coming, not the time a friend's clock wrote.
// Owns: these files. Never: who may write into them (said.ts), where a line goes (index.ts), an agent reading them.

import fs from 'node:fs';
import path from 'node:path';
import { FRIEND_TEXT_MAX, type FriendChat, type FriendLine } from '../../../shared/model/friends.ts';
import { hashOf } from './store.ts';

const PAGE = 60;
/** Ids of lines as the screens make them; without ':' they never meet the ids of the other messages. */
export const isLineId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{8,64}$/.test(value);
export const isLineText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '' && value.length <= FRIEND_TEXT_MAX;

/** `torn`: the file ends in the middle of a line. */
interface Chat { stamp: string; lines: FriendLine[]; byId: Map<string, FriendLine>; torn: boolean }
const NONE: Chat = { stamp: '', lines: [], byId: new Map(), torn: false };

export class FriendLines {
  readonly #folder: string;
  readonly #chats = new Map<string, Chat>();
  constructor(folder: string) { this.#folder = folder; }

  page(friend: string, before?: string): FriendChat {
    const { lines } = this.#read(friend);
    const end = before === undefined ? lines.length : lines.findIndex(({ id }) => id === before);
    if (end < 0) return { lines: [] };
    const from = Math.max(0, end - PAGE);
    return { lines: lines.slice(from, end).map((line) => ({ ...line })), ...(from > 0 ? { more: true as const } : {}) };
  }
  has(friend: string, id: string): FriendLine | undefined { return this.#read(friend).byId.get(id); }
  last(friend: string): FriendLine | undefined { return this.#read(friend).lines.at(-1); }
  /** The newest line of theirs. */
  lastOfTheirs(friend: string): FriendLine | undefined { return this.#read(friend).lines.findLast(({ mine }) => !mine); }
  unread(friend: string, seen: string | undefined): number {
    const { lines } = this.#read(friend);
    let count = 0;
    for (let i = lines.length - 1; i >= 0 && lines[i]!.id !== seen; i--) if (!lines[i]!.mine) count++;
    return count;
  }
  /** Lines of this person that no device of the friend is known to have. */
  waiting(friend: string): FriendLine[] { return this.#read(friend).lines.filter(({ mine, got }) => mine && !got); }

  /** False: it was there already. Throws when it could not be written. */
  add(friend: string, line: FriendLine): boolean {
    if (this.has(friend, line.id)) return false;
    this.#append(friend, [
      { id: line.id, at: line.at, by: line.mine ? 'me' : 'them', text: line.text },
      ...(line.got ? [{ id: line.id, got: true }] : []),
    ]);
    return true;
  }
  /** False: there is no such line of this person, or it was known already. */
  got(friend: string, id: string): boolean {
    const line = this.has(friend, id);
    if (!line?.mine || line.got) return false;
    this.#append(friend, [{ id, got: true }]);
    return true;
  }

  #file(friend: string): string { return path.join(this.#folder, `${hashOf(friend)}.jsonl`); }
  #append(friend: string, rows: unknown[]): void {
    const { torn } = this.#read(friend);
    fs.appendFileSync(this.#file(friend), (torn ? '\n' : '') + rows.map((row) => JSON.stringify(row) + '\n').join(''), { mode: 0o600 });
  }
  #read(friend: string): Chat {
    const file = this.#file(friend);
    let stat: fs.Stats;
    try { stat = fs.statSync(file); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return NONE; throw error; }
    const stamp = `${stat.mtimeMs}:${stat.size}`; // it only grows, so its size alone tells one state from the next
    const known = this.#chats.get(friend);
    if (known?.stamp === stamp) return known;
    const text = fs.readFileSync(file, 'utf8');
    const chat: Chat = { stamp, lines: [], byId: new Map(), torn: text !== '' && !text.endsWith('\n') };
    for (const row of text.split('\n')) read(row, chat);
    this.#chats.set(friend, chat);
    return chat;
  }
}

function read(row: string, { lines, byId }: Chat): void {
  if (!row) return;
  let value: { id?: unknown; at?: unknown; by?: unknown; text?: unknown; got?: unknown } | null;
  try { value = JSON.parse(row) as typeof value; } catch { return; }
  if (!value || typeof value.id !== 'string') return;
  const known = byId.get(value.id);
  if (value.got === true) { if (known) known.got = true; return; }
  if (known || typeof value.text !== 'string' || typeof value.at !== 'number') return;
  const line: FriendLine = { id: value.id, at: value.at, text: value.text, ...(value.by === 'me' ? { mine: true as const } : {}) };
  lines.push(line);
  byId.set(line.id, line);
}
