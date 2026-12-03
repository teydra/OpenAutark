// The agent's own fold (owner 29.11.2026: "die Haupt-KI macht das Compact-Ding selbst" – on its own model and session, no
// helper model): context.fold takes items out of my context (by ids, or everything before an id but those I keep), puts my own
// short text in an item's place (shown marked condensed, with its stamp back to the original) and may leave a hand-over to
// myself. Nothing is lost: the ledger keeps every original and context.restore brings it back. The marks apply at my next
// turn: the session is written anew from the ledger (agents/rebuild.ts why 'fold', ledger foldPending) on the prompt and tools
// it started with, so what stands before the first changed item is read from the cache. context.list shows the items with
// ids and sizes; once the session grew past NUDGE_TOKENS the live block's "## My context" (foldSection) names the biggest.
// What stays out of reach: the newest turn, the person's open words (their newest message, and behind a bare "ja bitte" the
// newest one with content) and calls made inside a script. A person's line condensed says it is keywords, never their words.
// A condensed text may not name a value the original lacks. An id given as its bare number (33) is the one item carrying it.
// Owns: the scope and its checks, the marks the agent sets ('fold'), its hand-over and the size note. Never: rewrites an
// original, marks another agent's items or a part's (a part's context ends with its part).

import type { RuntimeServices } from '../../contracts.ts';
import { tokensOf } from './window.ts';
import type { Message } from '../../../shared/model/chat.ts';
import type { Run } from '../../../shared/model/runs.ts';
import { isSplitThread } from '../../../shared/model/splits.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { KIND_PREFIX, normalizeItemId, type LedgerItem } from '../../../shared/model/context-ledger.ts';
import { fromPerson, splitAnswer } from '../../agents/publishing.ts';
import { SessionStore } from '../../agents/sessions.ts';
import '../../contracts/ledger.ts';
import '../../texts/contract.ts'; // RuntimeServices.texts: a fold nudges the text feed's background look
import { knownShare } from '../../subconscious/text.ts';
import { hasContent } from '../../subconscious/wake.ts';

/** From this size of the session (the engine's own count) the live block names my biggest items (foldSection). */
export const NUDGE_TOKENS = 100_000;
/** The run note name of a hand-over's part (data {checkpoint: true, text}; capture.ts records it as a checkpoint item). */
export const CHECKPOINT_ITEM = 'Hand-over';
export const HANDOVER_CHARS = 12_000;
export const HIDE_IDS = 100;
export const CONDENSE_IDS = 20;
/** An item worth naming: below this a line of chat, never the size that matters. */
export const WORTH_TOKENS = 500;
/** At most this share of the original's length: a condensation that saves less is not worth a mark. */
export const MAX_CONDENSED_SHARE = 0.6;
const MAX_CONDENSED_CHARS = 4000;
const PAGE_ITEMS = 60;
const PAGE_CHARS = 6000;
const TITLE_CHARS = 80;
const NUDGE_ITEMS = 6;
const NUDGE_TITLE = 40;
const NO_CHAT = 'This turn has no thread of mine: there is no context to fold.';
const NO_LEDGER = 'My context record is not available here.';
const IN_PART = 'A part\'s context is not folded: it ends with its part.';
const PROTECTED: Record<string, string> = { latest: 'in my newest turn', nested: 'never in my context', open: "the person's newest message or instruction" };
const FOLD_REASON = 'my own fold';
/** How the call is written where it is no direct tool of the turn (context/ledger/marks.ts RESTORE_CALL). */
export const FOLD_CALL = 'tools.call {"name":"context.fold","args":{…}}';

// ── values a condensed text may name ─────────────────────────────────────────────────────────────────────────────────────

const VALUE = /https?:\/\/[^\s)\]>"'`]+|[A-Za-z]:\\[^\s"'<>|`]+|(?<![\w.-])\/(?:[\w.-]+\/)+[\w.-]+|\b[a-z]{2,}_[0-9a-z]{6,}\b|\d[\d.,:'’]*\d|\d{2,}/g;
const trimValue = (value: string) => value.replace(/[.,;:'’)]+$/, '');
const numberKey = (value: string) => value.replace(/[.,'’\s]/g, '');
/** A path as it may stand in a script's JSON text: doubled backslashes, or forward slashes (live 02.11.2026). */
const slashes = (text: string) => text.toLowerCase().replace(/[\\/]+/g, '/');

/** Values (numbers of two or more digits, ids, paths, links) of `condensed` that the original does not contain. */
export function inventedValues(original: string, condensed: string): string[] {
  const plain = slashes(original);
  const numbers = new Set((original.match(VALUE) ?? []).map((value) => numberKey(trimValue(value))));
  const out: string[] = [];
  for (const raw of condensed.match(VALUE) ?? []) {
    const value = trimValue(raw);
    if (!value) continue;
    const known = /^\d[\d.,:'’]*$/.test(value) ? numbers.has(numberKey(value)) || plain.includes(slashes(value)) : plain.includes(slashes(value));
    if (!known && !out.includes(value)) out.push(value);
  }
  return out;
}

/** Why a condensation cannot be used (undefined = it can). A text mostly about other words is about something else (live 02.11.2026). */
export function condensedProblem(original: string, condensed: string): string | undefined {
  if (!condensed.trim()) return 'it is empty';
  if (condensed.length > MAX_CONDENSED_CHARS) return `it is longer than ${MAX_CONDENSED_CHARS} characters`;
  if (condensed.length > original.length * MAX_CONDENSED_SHARE) return 'it saves too little';
  const invented = inventedValues(original, condensed);
  if (invented.length) return `it names values the original lacks: ${invented.slice(0, 3).join(', ')}`;
  return (knownShare(original, condensed) ?? 1) < 0.5 ? 'it is about something else: most of its words are not in the original' : undefined;
}

// ── the scope: my items and what stays out of reach ─────────────────────────────────────────────────────────────────────────

/** Where one turn of mine on a thread is. */
export interface FoldPlace { agentId: string; thread: string | undefined }

interface Scope {
  agentId: string; thread: string; items: Map<string, LedgerItem>; turns: { runIds: Set<string>; after: number } | undefined;
  open: ReadonlySet<string>; ledger: NonNullable<RuntimeServices['ledger']>;
  /** A part's copy of my record before its first turn: nothing of it is newest or open there – only script calls stay out of reach. */
  copy?: true;
}

type Services = Pick<RuntimeServices, 'ledger' | 'runs' | 'chats'>;

/** Where the newest turn begins: the newest run here and what came after the one before it ended; none: nothing is older. */
export function latestTurns(services: Pick<RuntimeServices, 'runs'>, agentId: string, thread: string): Scope['turns'] {
  let runs: Run[];
  // the thread's runs: a part's own (split:<id>), else the agent's own turns (no part's)
  try { runs = services.runs.list(agentId, 200).filter((run) => (isSplitThread(thread) ? `split:${run.splitId}` === thread : !run.splitId)); } catch { return undefined; }
  if (runs.length < 2) return undefined;
  const before = runs[1];
  return { runIds: new Set([runs[0].id]), after: before.endedAt ?? before.startedAt ?? 0 };
}

/** Why an item may not be touched, or undefined. A pinned item is no reason: I ask for it myself. */
function protectedBy(item: LedgerItem, scope: Pick<Scope, 'turns' | 'open' | 'copy'>): string | undefined {
  if (item.nested) return PROTECTED.nested;
  if (scope.copy) return undefined;
  const { turns } = scope;
  if (!turns || (item.runId && turns.runIds.has(item.runId)) || item.createdAt > turns.after) return PROTECTED.latest;
  return scope.open.has(item.itemId) ? PROTECTED.open : undefined;
}

function messageOf(services: Pick<RuntimeServices, 'chats'>, item: LedgerItem): Message | undefined {
  if (!item.ref?.startsWith('msg:')) return undefined;
  try { return services.chats.message(item.ref.slice(4)); } catch { return undefined; }
}

/** The ids of the person's still open words: the newest message, and the newest with content when that one is a bare go-ahead. */
function openWords(services: Pick<RuntimeServices, 'chats'>, agentId: string, items: readonly LedgerItem[]): Set<string> {
  const open = new Set<string>();
  for (let index = items.length - 1; index >= 0; index--) {
    const message = items[index].kind === 'message' ? messageOf(services, items[index]) : undefined;
    if (!message || !fromPerson(message, agentId)) continue;
    open.add(items[index].itemId);
    if (hasContent(message.body)) break;
  }
  return open;
}

/** My items on the thread, or the text saying why there are none. */
function scopeOf(services: Services, place: FoldPlace): Scope | string {
  if (!place.thread) return NO_CHAT;
  if (isSplitThread(place.thread)) return IN_PART;
  const ledger = services.ledger;
  if (!ledger) return NO_LEDGER;
  const items = ledger.items(place.agentId, place.thread);
  return {
    agentId: place.agentId, thread: place.thread, ledger, turns: latestTurns(services, place.agentId, place.thread),
    open: openWords(services, place.agentId, items), items: new Map(items.map((item) => [item.itemId, item])),
  };
}

/** The items a bare number (33 or "33") may mean: messages and the other kinds count apart, so two can carry it. */
function numbered(value: string | number, scope: Scope): string[] | undefined {
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return undefined;
  const n = String(Number(text));
  return Object.values(KIND_PREFIX).map((letter) => `${letter}${n}`).filter((id) => scope.items.has(id));
}

/** An id as given, a bare number as the one item that carries it; undefined when it is no id at all. */
function idOf(value: unknown, scope: Scope): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const found = numbered(value, scope);
  return found?.length === 1 ? found[0] : String(value);
}

const idsOf = (value: unknown, scope: Scope): string[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]).map((id) => idOf(id, scope)).filter((id): id is string => id !== undefined);

/** Both forms of a bare number two items carry, undefined otherwise. */
function twoMeant(raw: string, scope: Scope): string | undefined {
  const found = numbered(raw, scope);
  return found && found.length > 1 ? `${found.join(' or ')}: give the id with its letter` : undefined;
}

/** What an item takes in my context now, in tokens. */
const nowTokens = (item: LedgerItem): number => (item.state === 'hidden' ? 0 : item.state === 'condensed' ? tokensOf(item.condensed?.length ?? 0) : item.tokens);

/** One item: id, kind, size now (and before, when marked), first words. */
function listLine(item: LedgerItem): string {
  const size = item.state === 'keep' ? `${item.tokens}t` : item.state === 'hidden' ? `hidden (was ${item.tokens}t)` : `condensed ${nowTokens(item)}t (was ${item.tokens}t)`;
  return `${item.itemId} ${item.kind} ${size} ${item.title.slice(0, TITLE_CHARS)}`;
}

/** My biggest items still in full that I may fold, biggest first. */
function biggest(scope: Scope, limit: number): LedgerItem[] {
  return [...scope.items.values()].filter((item) => item.state === 'keep' && item.tokens >= WORTH_TOKENS && !protectedBy(item, scope))
    .sort((a, b) => b.tokens - a.tokens).slice(0, limit);
}

// ── context.list ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** My older items, oldest first, one page: id, kind, size, first words. minTokens: only items that take at least that now. */
export function listContext(services: Services, place: FoldPlace, args: { after?: string; minTokens?: number } = {}): string {
  const scope = scopeOf(services, place);
  if (typeof scope === 'string') return scope;
  const older = [...scope.items.values()].filter((item) => !protectedBy(item, scope)).sort((a, b) => a.order - b.order);
  const after = scope.items.get(normalizeItemId(idOf(args.after, scope) ?? '') ?? '')?.order ?? 0;
  const fitting = older.filter((item) => item.order > after && nowTokens(item) >= (args.minTokens ?? 0));
  const lines: string[] = [];
  let used = 0;
  for (const item of fitting.slice(0, PAGE_ITEMS)) {
    const line = listLine(item);
    if (lines.length && used + line.length + 1 > PAGE_CHARS) break;
    lines.push(line);
    used += line.length + 1;
  }
  const live = older.reduce((sum, item) => sum + nowTokens(item), 0);
  const next = fitting.length > lines.length ? ` Next page: after ${fitting[lines.length - 1].itemId}.` : '';
  return [`${older.length} older items, about ${live} tokens in my context now (my newest turn and the person's open words are not listed).${next}`, ...lines].join('\n');
}

// ── context.fold ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface FoldInput {
  /** Items to take out of my context. */
  hide?: Array<string | number>;
  /** Everything older than this item, but `keep`. */
  hideBefore?: string | number;
  keep?: Array<string | number>;
  /** My own short text in an item's place. */
  condense?: Array<{ id: string | number; text: string }>;
  /** A note to myself that stays whole in my context. */
  handover?: string;
}

/** Hides what `input` names in the scope (by 'fold'): its lines, what it refused and the tokens it frees. */
function hideNamed(scope: Scope, input: Pick<FoldInput, 'hide' | 'hideBefore' | 'keep'>): { out: string[]; refused: string[]; saved: number; hidden: number } {
  const out: string[] = [];
  const refused: string[] = [];
  let saved = 0;
  let hidden = 0;
  const hide = (ids: string[]) => {
    if (!ids.length) return;
    scope.ledger.mark(scope.agentId, scope.thread, ids.map((itemId) => ({ itemId, state: 'hidden' as const, by: 'fold' as const, reason: FOLD_REASON })));
    for (const id of ids) { saved += nowTokens(scope.items.get(id)!); scope.items.set(id, { ...scope.items.get(id)!, state: 'hidden' }); }
    hidden += ids.length;
  };
  if (input.hideBefore !== undefined) { // everything older than that id, but what I keep and what stays out of reach
    const raw = idOf(input.hideBefore, scope) ?? '';
    const edge = scope.items.get(normalizeItemId(raw) ?? '');
    if (!edge) refused.push(`${raw} (${twoMeant(raw, scope) ?? 'no such item'})`);
    else {
      const keep = new Set(idsOf(input.keep, scope).map((id) => normalizeItemId(id)));
      const older = [...scope.items.values()].filter((item) => item.order < edge.order && item.state !== 'hidden' && !keep.has(item.itemId) && !protectedBy(item, scope)).sort((a, b) => a.order - b.order);
      hide(older.map((item) => item.itemId));
      out.push(older.length ? `hidden ${older.length} items before ${edge.itemId} (${older[0].itemId}…${older.at(-1)!.itemId})${keep.size ? `, kept ${[...keep].filter(Boolean).join(', ')}` : ''}` : `nothing to hide before ${edge.itemId}`);
    }
  }
  const named: string[] = [];
  for (const raw of idsOf(input.hide, scope).slice(0, HIDE_IDS)) {
    const id = normalizeItemId(raw);
    const item = id ? scope.items.get(id) : undefined;
    const why = item ? (item.state === 'hidden' ? 'hidden already' : protectedBy(item, scope)) : twoMeant(raw, scope) ?? 'no such item';
    if (id && item && !why) { if (!named.includes(id)) named.push(id); } // the same item given twice is hidden once
    else refused.push(`${raw} (${why})`);
  }
  hide(named);
  if (named.length) out.push(`hidden: ${named.join(', ')}`);
  return { out, refused, saved, hidden };
}

/**
 * A 'fork' part's copy of my record (ledger.fork, before its first turn): what I left out of it when I split (agents.split
 * part hide / hideBefore + keep – the same ids as in my own context), hidden there by 'fold'. My own record stays as it is.
 * How many items it hid (0 without a ledger, a copy or anything named).
 */
export function foldCopy(services: Pick<RuntimeServices, 'ledger'>, agentId: string, thread: string, input: Pick<FoldInput, 'hide' | 'hideBefore' | 'keep'>): number {
  const ledger = services.ledger;
  if (!ledger || (!input.hide?.length && input.hideBefore === undefined)) return 0;
  const items = ledger.items(agentId, thread);
  if (!items.length) return 0;
  return hideNamed({ agentId, thread, ledger, items: new Map(items.map((item) => [item.itemId, item])), turns: undefined, open: new Set(), copy: true }, input).hidden;
}

/** What one fold did, item by item, and what it saves from my next turn on. */
export function foldContext(services: Pick<RuntimeServices, 'ledger' | 'runs' | 'chats' | 'secrets' | 'db' | 'texts'>, place: FoldPlace & { runId: string }, input: FoldInput): string {
  const scope = scopeOf(services, place);
  if (typeof scope === 'string') return scope;
  const { out, refused, saved: freed } = hideNamed(scope, input);
  let saved = freed;

  const condensed: string[] = [];
  for (const { id: raw, text } of (Array.isArray(input.condense) ? input.condense : []).slice(0, CONDENSE_IDS)) {
    const result = condenseOne(services, scope, idOf(raw, scope) ?? String(raw), String(text ?? ''));
    if ('problem' in result) refused.push(`${raw} (${result.problem})`);
    else { condensed.push(result.id); saved += result.saved; }
  }
  if (condensed.length) out.push(`condensed: ${condensed.join(', ')}`);

  const handover = input.handover?.trim() ? writeHandover(services, place, scope.thread, input.handover) : undefined;
  if (handover) out.push(handover);

  if (refused.length) out.push(`left as they are: ${refused.join('; ')}`);
  if (!out.length) return 'context.fold needs hide, hideBefore, condense or handover.';
  try { services.texts?.refresh(); } catch { /* the text feed looks in the background (texts/service.ts): a fold never waits for it nor fails by it */ }
  if (saved > 0) out.push(`About ${saved} tokens less in my context from my next turn on; context.restore brings any of them back.`);
  const left = biggest(scope, NUDGE_ITEMS);
  out.push(left.length ? `Still big: ${left.map((item) => `${item.itemId} ${item.tokens}t`).join(', ')}.` : 'Nothing big is left in full.');
  return out.join('\n');
}

/** One item in my own words, or why not. What the person told or approved is never reworded: their line says it is keywords. */
function condenseOne(services: Pick<RuntimeServices, 'chats' | 'secrets'>, scope: Scope, raw: string, given: string): { id: string; saved: number } | { problem: string } {
  const id = normalizeItemId(raw);
  const item = id ? scope.items.get(id) : undefined;
  if (!id || !item) return { problem: twoMeant(raw, scope) ?? 'no such item' };
  const why = protectedBy(item, scope);
  if (why) return { problem: why };
  const original = scope.ledger.original(scope.agentId, scope.thread, id);
  if (original?.withheld) return { problem: original.text };
  if (!original || original.pruned) return { problem: 'its original is gone' };
  const text = given.trim();
  const problem = condensedProblem(original.args ? `${original.args}\n${original.text}` : original.text, text);
  if (problem) return { problem };
  const message = messageOf(services, item);
  const person = message?.authorId === HUMAN_ID && message.authorKind === 'human';
  const redacted = services.secrets ? services.secrets.redact(text) : text;
  const condensed = person ? `Keywords (not the person's words): ${redacted}` : redacted;
  scope.ledger.mark(scope.agentId, scope.thread, [{ itemId: id, state: 'condensed', condensed, by: 'fold', reason: FOLD_REASON }]);
  const saved = nowTokens(item) - tokensOf(condensed.length);
  scope.items.set(id, { ...item, state: 'condensed', condensed });
  return { id, saved };
}

/** The hand-over as the run's checkpoint note(s) – the ledger records them as items kept whole (ledger.handover pins them). */
function writeHandover(services: Pick<RuntimeServices, 'ledger' | 'runs' | 'secrets' | 'db'>, place: FoldPlace & { runId: string }, thread: string, text: string): string | undefined {
  let clean = text.trim().slice(0, HANDOVER_CHARS);
  try { clean = services.secrets.redact(clean); } catch { /* the journal is local */ }
  const parts = splitAnswer(clean);
  const ids = services.db.tx(() => {
    parts.forEach((part, index) => services.runs.item(place.runId, {
      kind: 'note', name: CHECKPOINT_ITEM, effectStatus: 'none', data: { checkpoint: true, text: part, ...(parts.length > 1 ? { part: index + 1, parts: parts.length } : {}) },
    }));
    return services.ledger?.handover?.(place.agentId, thread, place.runId) ?? [];
  });
  return ids.length ? `hand-over: ${ids.join(', ')} (kept whole)` : undefined;
}

// ── the size note in my live block ───────────────────────────────────────────────────────────────────────────────────────

/** "## My context" once my session holds NUDGE_TOKENS or more: its size, my biggest items and how I fold ('' below, in a part, unreadable). */
export function foldSection(services: Pick<RuntimeServices, 'ledger' | 'runs' | 'chats' | 'db'>, place: FoldPlace): string {
  if (!place.thread || isSplitThread(place.thread)) return '';
  const tokens = new SessionStore(services.db).newest(place.agentId, place.thread)?.contextTokens ?? 0;
  if (tokens < NUDGE_TOKENS) return '';
  const scope = scopeOf(services, place);
  if (typeof scope === 'string') return '';
  const big = biggest(scope, NUDGE_ITEMS);
  const size = `${Math.round(tokens / 10_000) * 10}k`;
  return [
    '## My context',
    `My session holds about ${size} tokens, and I read all of it again on every step.${big.length ? ` My biggest older items: ${big.map((item) => `${item.itemId} ${item.kind} ${Math.round(item.tokens / 1000)}k "${item.title.slice(0, NUDGE_TITLE)}"`).join(', ')}.` : ''}`,
    `What I no longer need I fold myself: ${FOLD_CALL} with hide [ids], hideBefore id (+ keep [ids]), condense [{id, text: my short text}] or a handover to myself. It applies from my next turn; context.restore brings anything back, context.list shows every id.`,
  ].join('\n');
}
