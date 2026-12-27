// Keeping the context small (CEO 14.12.2026): the agent compacts itself. Its live prompt says how big its context is and,
// once it has grown, that it compacts (contextText – never a request in the person's channel, CEO 19.12.2026); the `compact`
// tool tells it how and lists its context items (context/items.ts), and takes what it wants: a handover that replaces
// everything before it, older items out (hideBefore + keep), single items or a range out, or a short text in an item's
// place. The next turn runs on a new session and reads the items as folded, each change with a marker naming the id to restore.
// Originals are never touched. A hard limit stays as the safety net: past it the session starts fresh by itself.
// Owns: the sizes, the stored fold (kv 'fold', one per agent and thread) and the words said about compacting.
// Never: reads or writes engine sessions (session-choice.ts decides which one a turn runs on), changes a message or a run.

import type { Db } from '../db/database.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { KvRepo } from '../store/kv.ts';

/** From here on the agent's live prompt says that it compacts. */
export const NUDGE_TOKENS = 50_000;
/** The most a session carries from one turn into the next. */
export const HARD_TOKENS = 80_000;
/** The context an engine compacts at by itself inside one long run. */
export const RUN_TOKENS = 120_000;
/** The share of a small model's window a session may fill. */
const WINDOW_SHARE = 0.8;

export const HANDOVER_CHARS = 12_000;
/** A handover drops my whole history: one shorter than this is refused and the history stays. */
export const MIN_HANDOVER_CHARS = 200;
export const REWRITE_CHARS = 4_000;
/** The most ids one fold keeps in each of its lists; the oldest go first. */
const LIST = 500;
const NS = 'fold';

export function hardLimit(contextWindow: number | undefined): number {
  return contextWindow && contextWindow > 0 ? Math.min(HARD_TOKENS, Math.floor(contextWindow * WINDOW_SHARE)) : HARD_TOKENS;
}

export function tooBig(contextTokens: number | undefined, contextWindow: number | undefined): boolean {
  return (contextTokens ?? 0) > hardLimit(contextWindow);
}

/** After an hour of quiet the engine's prompt cache is cold (research 16.12.2026): a grown session would go out again
 *  uncached, so it starts fresh. */
export const idle = (quietMs: number, contextTokens: number | undefined): boolean => quietMs > 3_600_000 && (contextTokens ?? 0) > NUDGE_TOKENS;

/** From this size on I compact (a small model's window: earlier). */
export function compactDue(contextTokens: number | undefined, contextWindow: number | undefined): boolean {
  return (contextTokens ?? 0) >= Math.min(NUDGE_TOKENS, hardLimit(contextWindow) * 0.75);
}

/** How big my context is, rounded to 5k – a plain fact of mine in the live prompt's Now section (context/prompt-volatile.ts);
 *  past compactDue it says that I compact, also once inside a turn that grows past it (agents/turn-attempt.ts, app-notes.ts). */
export const CONTEXT_PREFIX = 'My context holds about ';
export function contextText(contextTokens: number, due: boolean): string {
  const size = `${CONTEXT_PREFIX}${Math.round(contextTokens / 5_000) * 5}k tokens; each step of mine reads it again`;
  return due ? `${size}, so I compact (\`compact\`) at the next good point.` : `${size}.`;
}

/** The live sections without the context sentence – for a turn on a new session, which the old session's size does not describe.
 *  It ends its line (the Now line's last sentence, prompt-volatile.ts nowSection); a line left empty goes with it. */
export function withoutContextLine<T extends { name: string; text: string }>(sections: T[]): T[] {
  const cut = (line: string): string => (line.includes(CONTEXT_PREFIX) ? line.slice(0, line.indexOf(CONTEXT_PREFIX)).trimEnd() : line);
  return sections.map((section) => section.name === 'now'
    ? { ...section, text: section.text.split('\n').map(cut).filter((line, at, all) => line || all.length === 1).join('\n') }
    : section);
}

/** What the tool answers when called without arguments; my context items follow. */
export const HOW_TO_COMPACT = `First save what stays true beyond this work – a fact, a wish of the person, a way that worked – with memory.write; a handover is only for this work.
Then call compact again with what should change, any of (an id is as the list below shows it; a chat line goes by its chat and number, "1.1.2 #57"):
- handover: a note to myself that replaces everything before now, under these headings:
  ## Goal – what and for whom, and how its result is checked
  ## Rules – the limits and ways of working I am under, word for word: what I must and must not do
  ## Done and decided – with why (a failed or cut-off command proves nothing)
  ## Open – the next step I can take now and how I check it; else the real blocker and what wakes me
  ## Exact – the paths, ids, commands and values I need again
  A page is enough. The person's open lines stay word for word by themselves.
- hideBefore: an item id – everything older goes, except the ids in keep.
- hide: ids, or ranges "id..id", that I no longer need.
- rewrite: [{id, text}] – my short text in a long item's place (a long user message or tool output): every value that matters kept.
- done: ids of the person's lines that are finished – they no longer stay; their chat keeps them.
- replaced: [{id, by}] – a newer line of the person (by) replaces an older one (id); the newer one says so.
The changes apply from my next turn. Nothing I keep or rewrite is lost: context.restore {id} reads its original. Of an older tool output I only hid, just the beginning may be left. chat.read with query finds older lines. A chat line can be read as long as its chat keeps it.`;

export interface Fold {
  /** When it last changed; a turn starts fresh until a session has taken it (applied). */
  at: number;
  applied?: number;
  handover?: string;
  /** When the handover was written: later changes of the fold leave it. */
  handoverAt?: number;
  /** Items older than this time are out, except those in keep. */
  before?: number;
  keep: string[];
  hidden: string[];
  rewritten: Record<string, string>;
}

export interface FoldChange { handover?: string; hideBefore?: string; keep?: string[]; hide?: string[]; rewrite?: Array<{ id: string; text: string }> }

const keyOf = (agentId: string, thread: string) => `${agentId}|${thread}`;
const lastOf = (ids: string[]) => [...new Set(ids)].slice(-LIST);

export function readFold(db: Db, agentId: string, thread: string): Fold | undefined {
  return new KvRepo(db).get<Fold>(NS, keyOf(agentId, thread)) ?? undefined;
}

export const foldPending = (fold: Fold | undefined): boolean => Boolean(fold && fold.at > (fold.applied ?? 0));

/** Did the turn that began at `since` compact already? Its handover does not know what it reads after that, and the next turn starts from the handover. */
export function foldedSince(db: Db, agentId: string, thread: string, since: number): boolean {
  const fold = readFold(db, agentId, thread);
  return fold !== undefined && foldPending(fold) && fold.at >= since;
}

/** A session took the fold as it stood at `at`. A newer change stays pending. */
export function markApplied(db: Db, agentId: string, thread: string, at: number): void {
  const fold = readFold(db, agentId, thread);
  if (fold) new KvRepo(db).set(NS, keyOf(agentId, thread), { ...fold, applied: at }, fold.at);
}

/** A call goes by its own id from start to finish; its result's id (`result`, listed by earlier versions) names it too. */
type Listed = ReadonlyArray<{ id: string; result?: string }>;
const idIn = (items: Listed) => {
  const calls = new Map(items.map((item) => [item.result ?? item.id, item.id]));
  return (id: string) => calls.get(id) ?? id;
};

/** A fold with each name put as the id `items` lists. */
export function byItem(fold: Fold | undefined, items: Listed): Fold | undefined {
  if (!fold) return fold;
  const id = idIn(items);
  return { ...fold, keep: fold.keep.map(id), hidden: fold.hidden.map(id), rewritten: Object.fromEntries(Object.entries(fold.rewritten).map(([name, text]) => [id(name), text])) };
}

const content = ({ handover, before, keep, hidden, rewritten }: Omit<Fold, 'at'>) => JSON.stringify([handover, before, keep, hidden, rewritten]);

/** Stores a change over the items the agent has (oldest first). `unknown`: ids that name none of them; they change nothing.
 *  `changed`: false when nothing applied – then no fold is written and no fresh session follows. */
export function applyFold(db: Db, agentId: string, thread: string, change: FoldChange, items: ReadonlyArray<{ id: string; at: number; result?: string }>, now: number): { unknown: string[]; changed: boolean } {
  const id = idIn(items);
  const old = byItem(readFold(db, agentId, thread), items);
  const unknown: string[] = [];
  const index = new Map(items.map((item, at) => [item.id, at]));
  const known = (id: string) => (index.has(id) ? true : (unknown.push(id), false));
  let before = old?.before;
  let keep = old?.keep ?? [];
  const handover = change.handover?.trim().slice(0, HANDOVER_CHARS);
  if (handover && handover.length < MIN_HANDOVER_CHARS) {
    throw new WorkforceError('bad_request', `A handover replaces my whole history, so ${handover.length} characters are too few (at least ${MIN_HANDOVER_CHARS}): nothing changed. Write it under the headings (compact without arguments shows them).`);
  }
  if (handover) { before = now; keep = []; }
  const cutoff = id(change.hideBefore ?? '');
  if (change.hideBefore && known(cutoff)) before = Math.max(before ?? 0, items[index.get(cutoff)!].at);
  keep = lastOf([...keep, ...(change.keep ?? []).map(id).filter(known)]);
  // The cutoff is a time: what stands before the chosen item within its very millisecond goes by id.
  const cut = index.get(cutoff);
  const tied = items.slice(0, cut ?? 0).filter((item) => item.at === items[cut!].at && !keep.includes(item.id)).map((item) => item.id);
  const hide = (change.hide ?? []).flatMap((entry) => {
    const [from, to] = entry.split('..').map(id);
    if (!to) return known(from) ? [from] : [];
    if (!known(from) || !known(to)) return [];
    const [a, b] = [index.get(from)!, index.get(to)!].sort((x, y) => x - y);
    return items.slice(a, b + 1).map((item) => item.id);
  });
  const rewritten = Object.entries(old?.rewritten ?? {});
  for (const entry of change.rewrite ?? []) if (known(id(entry.id))) rewritten.push([id(entry.id), entry.text.slice(0, REWRITE_CHARS)]);
  const text = handover || old?.handover;
  const fold: Fold = {
    at: now, ...(old?.applied !== undefined ? { applied: old.applied } : {}), ...(text ? { handover: text } : {}), handoverAt: handover ? now : old?.handoverAt, ...(before !== undefined ? { before } : {}),
    keep, hidden: lastOf([...(old?.hidden ?? []), ...tied, ...hide]), rewritten: Object.fromEntries(rewritten.slice(-LIST)),
  };
  const changed = content(fold) !== content(old ?? { keep: [], hidden: [], rewritten: {} });
  if (changed) new KvRepo(db).set(NS, keyOf(agentId, thread), fold, now);
  return { unknown, changed };
}
