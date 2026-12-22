// Live lines of parts (Stanislaus 07.12.2026 23:29: the main session sees "ihre Aufsplittungen praktisch jederzeit … ihre
// Assistentnachrichten … beim nächsten Modellturn … nicht unterbrechend … wenn das zu viel Belastung ist, dann nur die
// ersten Sätze"; the parts see "sich gegenseitig ihre Assistentnachrichten …, vom anderen ganz klar gekennzeichnet";
// "Es soll im Fließen sein"). What a part SAID – its working notes between steps (run item note 'Update',
// agents/turn-attempt.ts), outside its <chat> blocks, its first one or two sentences; never its tool calls or thoughts –
// reaches:
// - its origin at the origin's next turn: "## My parts said" (originLines) – the lines of its groups still at work since
//   the start of the origin's last done turn in this chat (a turn that failed showed nothing: more, never less), at most
//   PER_PART_LINES per part and ORIGIN_CHARS in all;
// - its other parts: at a part's start "## My other parts said" (siblingLines – each other part's newest line,
//   SIBLING_CHARS), and while they work as a note at their next step (PartLinesRelay → dispatcher.tell, the way an
//   agents.split_tell note goes: a running turn is never interrupted, an engine that takes nothing mid-turn gets nothing),
//   batched per group and at most once every relayGap(parts).
// Within a budget the newest line of each part comes first (the parts that spoke last first), then each part's earlier
// ones; what does not fit is counted in one line. A part writes to one of them itself with agents.split_tell {to: n}.
// Token math in the platform's one unit (context/ledger/window.ts tokensOf – 2 characters a token; a line ≤ LINE_CHARS
// + its label ≈ 250 characters ≈ 125 tokens):
// - origin, per turn: ≤ 2 lines a part, ≤ ORIGIN_CHARS (2,400 tokens) in all – 4 parts ≤ 8 lines ≈ 1,000 tokens; 20 parts
//   ≤ 2,400 (each part's newest, a few seconds); 100 parts ≤ 2,400 (the ~19 newest lines, the rest one count line).
// - a part, per relayed note: each other part's newest line, ≤ SIBLING_CHARS (800 tokens), at most one note per
//   relayGap: 4 parts – ≤ 3 lines ≈ 375 tokens a minute each (≈ 1,500 a minute for the group); 20 parts – ≤ 800 tokens
//   every 100 s each (≈ 9,600 a minute for the group); 100 parts – ≤ 800 every 500 s each (≈ 9,600 a minute for the group).
//   A part's start adds once ≤ 800.
// Owns: these texts, their budgets and the relay's batching. Never: wakes anyone, stores anything or moves a cursor.

import type { RuntimeServices } from '../contracts.ts';
import type { AgentActivity, Run, RunItem } from '../../shared/model/runs.ts';
import { isSplitThread, type SplitGroupView, type SplitView } from '../../shared/model/splits.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { firstSentence, oneLine } from '../../shared/text/step-label.ts';
import { chatBlocks } from '../agents/chat-out.ts';
import { isSaid } from '../chat/live.ts'; // the one rule of a working note between steps (note 'Update', agents/turn-attempt.ts)

/** One line's words: the first sentence, the second too while the first is short. */
export const LINE_CHARS = 200;
const SECOND_UNDER = 100;
const TITLE_CHARS = 40;
const PER_PART_LINES = 2;
export const ORIGIN_CHARS = 4_800;
export const SIBLING_CHARS = 1_600;
/** The relay: a burst of lines gathers this long, and a group's parts hear from each other at most once every relayGap. */
export const BATCH_MS = 10_000;
const RELAY_MIN_MS = 60_000;
const RELAY_PER_PART_MS = 5_000;

export const ORIGIN_HEADER = '## My parts said (since my last turn)';
export const SIBLING_HEADER = '## My other parts said';
export const SIBLING_LEAD = 'Their newest words – parts of me on other pieces of the same whole, not the person; agents.split_tell {to: n} writes to one.';
export const RELAY_HEAD = 'My other parts said meanwhile (their own words, no answer needed; agents.split_tell {to: n} writes to one):';

/** One said line of a part. */
export interface Said { splitId: string; idx: number; title: string; text: string; at: number; seq: number; group?: string }

/**
 * A working note's words for others: outside its <chat> blocks, its first sentence as the live step shows it
 * (chat/live.ts stepOf – firstSentence), and the second too while the first is short.
 */
export function saidText(raw: string, max = LINE_CHARS): string {
  let rest = raw;
  try { rest = chatBlocks(raw, { final: true }).rest; } catch { /* the text as it is */ }
  const first = firstSentence(rest, max);
  if (!first || first.length >= SECOND_UNDER) return first;
  const flat = oneLine(rest.replace(/\*\*|`/g, ''), rest.length + 1);
  const at = flat.indexOf(first);
  const after = at < 0 ? '' : flat.slice(at + first.length).replace(/^[.!?]+/, '').trim();
  const second = after ? firstSentence(after, max) : '';
  return second ? oneLine(`${first}${/[!?]$/.test(first) ? '' : '.'} ${second}`, max) : first;
}

/** What `part` said in its newest run after `since` (ms), oldest first. */
function saidBy(runs: Pick<RuntimeServices['runs'], 'items'>, part: Pick<SplitView, 'id' | 'idx' | 'title' | 'run'>, since: number): Said[] {
  if (!part.run) return [];
  let items: RunItem[];
  try { items = runs.items(part.run.id); } catch { return []; }
  return items.filter((item) => isSaid(item) && item.createdAt > since).flatMap((item) => {
    const text = saidText(String(item.data.text ?? ''));
    return text ? [{ splitId: part.id, idx: part.idx, title: part.title, text, at: item.createdAt, seq: item.seq }] : [];
  });
}

/** One line as shown: the part by number and title, then its words. */
export function saidLine(said: Said): string {
  return `- #${said.idx} “${excerpt(said.title, TITLE_CHARS)}”: ${said.text}`;
}

const newest = (a: Said, b: Said) => b.at - a.at || b.seq - a.seq;

/**
 * The lines within `chars`, at most `perPart` a part: first every part's newest (the part that spoke last first), then
 * each one's earlier ones; shown oldest first. `left`: the lines that did not fit.
 */
export function withinBudget(lines: readonly Said[], chars: number, perPart: number): { shown: Said[]; left: number } {
  const byPart = new Map<string, Said[]>();
  for (const line of [...lines].sort(newest)) {
    const key = `${line.group ?? ''}|${line.splitId}`;
    byPart.set(key, [...(byPart.get(key) ?? []), line]);
  }
  const shown: Said[] = [];
  let used = 0;
  for (let round = 0; round < perPart; round++) {
    for (const own of byPart.values()) { // insertion order: the part whose line is newest first
      const line = own[round];
      if (!line) continue;
      const size = saidLine(line).length + 1;
      if (used + size > chars) continue;
      used += size;
      shown.push(line);
    }
  }
  shown.sort((a, b) => a.at - b.at || a.seq - b.seq);
  return { shown, left: lines.length - shown.length };
}

/** When the origin's last done turn in this chat (or task) started – what it was shown ran up to then; 0: none yet. */
export function lastSeenAt(services: Pick<RuntimeServices, 'runs'>, agentId: string, conversationId?: string, taskId?: string): number {
  let runs: Run[];
  try { runs = services.runs.listTopLevel?.(agentId, 30) ?? services.runs.list(agentId, 30).filter((run) => !run.splitId); } catch { return 0; }
  const same = (run: Run) => (conversationId ? run.conversationId === conversationId : !run.conversationId && run.taskId === taskId);
  return runs.find((run) => run.status === 'done' && same(run))?.startedAt ?? 0;
}

type OriginServices = Pick<RuntimeServices, 'runs'> & Partial<Pick<RuntimeServices, 'splits'>>;

/**
 * "## My parts said" of the origin's own turn: what the parts of its groups still at work said since its last done turn
 * here (see the header); '' for a part's turn, without such groups or when nothing new was said.
 */
export function originLines(services: OriginServices, agentId: string, thread: string | undefined, conversationId?: string, taskId?: string): string {
  if (!thread || isSplitThread(thread) || !services.splits?.activeOn) return '';
  const groups = services.splits.activeOn(agentId, thread); // every group at work: ORIGIN_CHARS bounds the text
  if (!groups.length) return '';
  const since = lastSeenAt(services, agentId, conversationId, taskId);
  const views: SplitGroupView[] = [];
  const lines: Said[] = [];
  for (const group of groups) {
    let view: SplitGroupView | undefined;
    try { view = services.splits.list({ groupId: group.id, limit: 1 })[0]; } catch { view = undefined; }
    if (!view) continue;
    views.push(view);
    for (const part of view.splits) lines.push(...saidBy(services.runs, part, since).map((line) => ({ ...line, group: view!.id })));
  }
  if (!lines.length) return '';
  const { shown, left } = withinBudget(lines, ORIGIN_CHARS, PER_PART_LINES);
  const named = new Set(shown.map((line) => line.group)).size > 1; // a group's name only when lines of several groups stand here
  const out = [ORIGIN_HEADER];
  for (const view of views) {
    const own = shown.filter((line) => line.group === view.id);
    if (!own.length) continue;
    if (named) out.push(`Group ${view.id} "${excerpt(view.goal, 80)}":`);
    out.push(...own.map(saidLine));
  }
  if (left > 0) out.push(`+ ${left} more ${left === 1 ? 'line' : 'lines'} – agents.split_results {"group", "part", "lastSteps"} shows what one does.`);
  return out.join('\n');
}

/** Each part's newest of these lines within SIBLING_CHARS; `more`: the parts whose line did not fit. */
function newestPerPart(lines: readonly Said[]): { shown: Said[]; more: number } {
  const { shown } = withinBudget(lines, SIBLING_CHARS, 1);
  return { shown, more: new Set(lines.map((line) => line.splitId)).size - shown.length };
}

/** "## My other parts said" of a part's turn: each other part's newest line (SIBLING_CHARS); '' when none said anything yet. */
export function siblingLines(services: Pick<RuntimeServices, 'runs'>, facts: { split?: Pick<SplitView, 'id'>; group?: Pick<SplitGroupView, 'splits'> }): string {
  if (!facts.split || !facts.group) return '';
  const lines = facts.group.splits.filter((part) => part.id !== facts.split!.id).flatMap((part) => saidBy(services.runs, part, 0));
  const { shown, more } = newestPerPart(lines);
  if (!shown.length) return '';
  return [SIBLING_HEADER, SIBLING_LEAD, ...shown.map(saidLine), ...(more > 0 ? [`+ ${more} more of my parts said something – agents.split_results {"part", "lastSteps"} shows what one does.`] : [])].join('\n');
}

/** How long a group's parts wait between two relayed notes: a minute, longer for a big group (RELAY_PER_PART_MS a part). */
export function relayGap(parts: number): number {
  return Math.max(RELAY_MIN_MS, parts * RELAY_PER_PART_MS);
}

/** The relayed note for one working part: its other parts' newest lines of this batch; '' when none is another's. */
function relayText(lines: readonly Said[], self: string): string {
  const { shown, more } = newestPerPart(lines.filter((line) => line.splitId !== self));
  if (!shown.length) return '';
  return [RELAY_HEAD, ...shown.map(saidLine), ...(more > 0 ? [`+ ${more} more of my parts said something.`] : [])].join('\n');
}

type Timer = { cancel(): void };
const realTimer = (run: () => void, ms: number): Timer => {
  const handle = setTimeout(run, ms);
  (handle as { unref?: () => void }).unref?.();
  return { cancel: () => clearTimeout(handle) };
};

/**
 * Carries what a working part says to its group's other working parts, as a note at their next step (see the header).
 * In memory: a restart drops a batch not yet sent (the parts' own start shows the newest lines again).
 */
export class PartLinesRelay {
  private readonly services: () => Pick<RuntimeServices, 'dispatcher' | 'clock' | 'log'>;
  private readonly timer: (run: () => void, ms: number) => Timer;
  private readonly pending = new Map<string, Said[]>();
  private readonly timers = new Map<string, Timer>();
  private readonly sent = new Map<string, number>();

  constructor(services: () => Pick<RuntimeServices, 'dispatcher' | 'clock' | 'log'>, timer = realTimer) {
    this.services = services;
    this.timer = timer;
  }

  /** A journaled run item: a working part's note joins its group's next batch. */
  onItem(item: RunItem): void {
    if (!isSaid(item)) return;
    const services = this.services();
    let live: AgentActivity | undefined;
    try { live = services.dispatcher.activity().find((entry) => entry.runId === item.runId); } catch { return; }
    const split = live?.split;
    if (!split) return; // the origin's own words: its parts are not told
    const text = saidText(String(item.data.text ?? ''));
    if (!text) return;
    this.pending.set(split.groupId, [...(this.pending.get(split.groupId) ?? []), { splitId: split.id, idx: split.idx, title: split.title, text, at: item.createdAt, seq: item.seq }]);
    if (this.timers.has(split.groupId)) return;
    const now = services.clock.now();
    const last = this.sent.get(split.groupId);
    const wait = Math.max(BATCH_MS, last === undefined ? 0 : last + relayGap(split.of) - now);
    this.timers.set(split.groupId, this.timer(() => { void this.flush(split.groupId); }, wait));
  }

  /** Sends a group's batch to each of its working parts (their own lines left out); a group with none working is forgotten. */
  async flush(groupId: string): Promise<void> {
    const services = this.services();
    const lines = this.pending.get(groupId) ?? [];
    this.pending.delete(groupId);
    this.timers.delete(groupId);
    let working: AgentActivity[] = [];
    try { working = services.dispatcher.activity().filter((entry) => entry.split?.groupId === groupId); } catch { working = []; }
    if (!working.length) { this.sent.delete(groupId); return; }
    this.sent.set(groupId, services.clock.now());
    for (const entry of working) {
      const text = relayText(lines, entry.split!.id);
      if (!text) continue;
      try { await services.dispatcher.tell?.(entry.agentId, entry.runId, text); } catch (error) {
        services.log.debug?.('a part\'s lines did not reach another part', { runId: entry.runId, error: String(error) });
      }
    }
  }

  /** Stops every waiting batch. */
  dispose(): void {
    for (const timer of this.timers.values()) timer.cancel();
    this.timers.clear();
    this.pending.clear();
    this.sent.clear();
  }
}
