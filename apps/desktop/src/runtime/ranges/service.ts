// The history tagger groups history into searchable ranges. After something ends (a turn, a line in a
// chat) its stream is marked; a little later one call of the small model reads the new lines and either goes on with the
// stream's open range or closes it and opens a new one, with kind, tags, keywords and a gist; a decision or rule also gets
// a range of its own. It runs beside the turns and never in their way: nothing waits for it, a call has a time limit, a
// failure leaves the position where it was for the next round, and after MAX_TRIES that stretch is skipped. Only pointers
// are stored (store/ranges.ts). The older history is taken the same way by backfill.ts.
// Owns: which stream is read when, and what becomes of an answer. Never: the words to the model (prompt.ts), how rows
// read (streams.ts, lines.ts), who may see what (scope.ts).

import type { RuntimeServices } from '../contracts.ts';
import type { StructuredRunner } from '../decision/types.ts';
import { restrictedOrigins } from '../../shared/model/source-origins.ts';
import { newId } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { selfId } from '../devices/sync/home.ts';
import { parseStream, streamKey, type Range, type RangeScope } from '../../shared/model/ranges.ts';
import { RangeRepo } from '../store/ranges.ts';
import { KvRepo } from '../store/kv.ts';
import { cut } from './lines.ts';
import { readAnswer, TAG_SCHEMA, TAG_SYSTEM, tagPrompt, type Answer, type Decision, type Segment } from './prompt.ts';
import { activeStreams, headerOf, readStream, startAt, tailOf, type Entry, type StreamContext } from './streams.ts';
import { addAlias, candidates, writeTags } from './tags.ts';
import { scopeOf, type ScopeOf } from './scope.ts';
import { Backfill } from './backfill.ts';

export const NS = 'ranges';
/** Batch activity to balance indexing latency and call frequency. */
export const QUIET_MS = 5 * 60_000;
export const MAX_WAIT_MS = 30 * 60_000;
const TICK_MS = 15_000;
/** Long on purpose: a cold helper start on a loaded PC takes minutes (subconscious/service.ts), and nothing waits for this. */
const CALL_MS = 180_000;
/** How long the app's stop waits for the call in flight. */
const STOP_MS = 2000;
export const BATCH_LINES = 60;
const BATCH_CHARS = 14_000;
/** A piece is not gone on with after this silence, nor beyond this many lines. */
const GAP_MS = 12 * 3_600_000;
const MAX_SIZE = 200;
export const MAX_TRIES = 3;
/** What was said or done this long before a start and is not tagged yet is picked up again. */
const CATCH_UP_MS = 7 * 86_400_000;
const MAX_DECISIONS = 4;

/** 'done': the stream is read to its end. 'more': there is another batch. 'failed': try again later. 'waiting': no model now. */
export type Step = 'done' | 'more' | 'failed' | 'waiting';

export interface Pass {
  /** The kv key the position of this pass lives under. */
  key: string;
  from: () => number[];
  /** Only rows older than this. */
  until: number;
  /** Which open range this pass may go on with (live and backfill keep their own). */
  span: { since?: number; before?: number };
}

export interface TaggerOptions {
  services: () => RuntimeServices;
  /** The small model for a call on `agentId`'s account; `local`: it runs on this PC. Undefined: none now. */
  helper?: (agentId: string) => { run: StructuredRunner; local: boolean } | undefined;
  scopeOf?: ScopeOf;
  /** Synthetic backfill tests opt in explicitly; no settings or production wiring. */
  backfillEnabled?: () => boolean;
}

interface Due { first: number; last: number }

export class RangeTagger {
  private readonly options: TaggerOptions;
  private readonly due = new Map<string, Due>();
  private readonly tries = new Map<string, number>();
  private readonly stops: Array<() => void> = [];
  private readonly abort = new AbortController();
  private running: Promise<void> | undefined;
  /** Counts removals: an answer read before one is thrown away (its lines may hold what was removed). */
  private removals = 0;
  private backfill: Backfill | undefined;

  constructor(options: TaggerOptions) { this.options = options; }

  private get s(): RuntimeServices { return this.options.services(); }
  private get repo(): RangeRepo { return new RangeRepo(this.s.db, selfId(this.s.db)); }
  private get kv(): KvRepo { return new KvRepo(this.s.db); }

  /** The moment tagging began on this PC: newer rows are the live tagger's, older ones the backfill's. */
  since(): number {
    const kept = this.kv.get<number>(NS, 'since');
    if (kept !== undefined) return kept;
    const now = this.s.clock.now();
    this.kv.set(NS, 'since', now, now);
    return now;
  }

  start(): void {
    if (!this.options.helper) return; // the production hold must not initialize a live cursor or backfill
    const bus = this.s.bus;
    const since = this.since();
    this.backfill = new Backfill(this, this.options.services, since, this.options.backfillEnabled ?? (() => false));
    this.stops.push(
      bus.on('run.upserted', (run) => {
        if (run.status !== 'queued' && run.status !== 'running') this.mark(run.splitId ? streamKey('part', run.splitId) : streamKey('agent', run.agentId));
      }),
      bus.on('message.created', (message) => { if (message.kind !== 'status' && message.state !== 'streaming') this.mark(streamKey('chat', message.conversationId)); }),
      bus.on('message.updated', (message) => { if (message.kind !== 'status' && message.state === 'final') this.mark(streamKey('chat', message.conversationId)); }),
      bus.on('message.removed', ({ conversationId }) => this.safely('a removed message', () => {
        this.removals += 1;
        // The common event carries no location in the stream after deletion. Discard its index rather than guess.
        this.repo.removeStream(streamKey('chat', conversationId));
      })),
      bus.on('conversation.removed', ({ id }) => this.safely('a removed chat', () => {
        this.removals += 1;
        const stream = streamKey('chat', id);
        this.due.delete(stream);
        this.repo.removeStream(stream);
        for (const side of ['live', 'back']) this.kv.delete(NS, `${side}:${stream}`);
      })),
    );
    this.safely('catching up', () => {
      const now = this.s.clock.now();
      for (const stream of activeStreams(this.s.db, selfId(this.s.db), Math.max(since, now - CATCH_UP_MS), now + 1)) this.mark(stream);
    });
    const timer = setInterval(() => { void this.tick(); }, TICK_MS);
    (timer as { unref?: () => void }).unref?.();
    this.stops.push(() => clearInterval(timer));
  }

  /** Cheap on purpose: it runs inside a turn's own events. */
  mark(stream: string): void {
    const now = this.s.clock.now();
    const due = this.due.get(stream);
    this.due.set(stream, { first: due?.first ?? now, last: now });
  }

  /** One round: every stream that is due, one call at a time; with none due, one step of the backfill. */
  tick(): Promise<void> {
    this.running ??= this.round(false).finally(() => { this.running = undefined; });
    return this.running;
  }

  /** Reads every marked stream now, without waiting for it to be quiet (tests). */
  async drain(): Promise<void> {
    await this.running;
    await this.round(true);
  }

  private async round(all: boolean): Promise<void> {
    const tried = new Set<string>();
    let worked = false;
    while (!this.abort.signal.aborted) {
      const now = this.s.clock.now();
      const next = [...this.due]
        .filter(([stream, due]) => !tried.has(stream) && (all || now - due.last >= QUIET_MS || now - due.first >= MAX_WAIT_MS))
        .sort((a, b) => a[1].first - b[1].first)[0];
      if (!next) break;
      const [stream, due] = next;
      this.due.delete(stream);
      const since = this.since();
      const step = await this.step(stream, { key: `live:${stream}`, from: () => startAt(this.s.db, stream, since), until: Number.MAX_SAFE_INTEGER, span: { since } });
      worked = true;
      if (step === 'done') continue;
      // 'more' goes on at once; a failure or a missing model waits for the stream to be quiet again.
      const again = step === 'more' ? due : { first: now, last: now };
      this.due.set(stream, this.due.get(stream) ?? again);
      if (step === 'waiting') break;
      if (step === 'failed') tried.add(stream);
    }
    if (!worked && !all && !this.abort.signal.aborted) await this.backfill?.step();
  }

  private context(): StreamContext {
    const s = this.s;
    const agents = new Map(s.db.all<{ id: string; name: string }>('SELECT id, name FROM agents').map((row) => [row.id, row.name]));
    const people = new Map(s.db.all<{ id: string; name: string }>('SELECT id, name FROM people').map((row) => [row.id, row.name]));
    return {
      db: s.db,
      scopeOf: this.options.scopeOf ?? scopeOf,
      self: selfId(s.db),
      nameOf: (id) => (id === 'human' ? s.settings.get().profile.name || 'the CEO' : agents.get(id) ?? people.get(id) ?? id),
      modelName: (id) => { try { return s.catalog.get(id)?.name ?? id; } catch { return id; } },
    };
  }

  /** The agent a call's use is booked on: the stream's own, else the subconscious. */
  private owner(stream: string): string {
    const { kind, id } = parseStream(stream)!;
    if (kind === 'agent') return id;
    if (kind === 'part') return this.s.db.get<{ agent_id: string }>('SELECT agent_id FROM splits WHERE id = ?', [id])?.agent_id ?? 'subconscious';
    return 'subconscious';
  }

  /** One call: the next batch of a stream's lines. Never throws. */
  async step(stream: string, pass: Pass): Promise<Step> {
    try {
      const ctx = this.context();
      const from = this.kv.get<number[]>(NS, pass.key) ?? pass.from();
      const read = readStream(ctx, stream, from, pass.until, BATCH_LINES);
      const batch = take(read.entries);
      if (!batch.length) {
        if (read.boundary || read.skippedScope) {
          const open = this.repo.open(stream, pass.span);
          if (open && (read.boundary || open.scope !== read.skippedScope)) this.repo.close(open.id);
        }
        this.keep(pass.key, read.end);
        return read.more ? 'more' : 'done';
      }
      const after = batch.length === read.entries.length ? read.end : batch.at(-1)!.at;
      const rest: Step = batch.length < read.entries.length || read.more ? 'more' : 'done';
      const helper = this.options.helper?.(this.owner(stream));
      if (!helper) return 'waiting';
      // A model on this PC shares its processor with the turns: the tagging waits until none runs.
      if (helper.local && this.s.dispatcher?.activity().length) return 'waiting';
      const scope = batch[0]!.scope;
      const repo = this.repo;
      let open = repo.open(stream, pass.span);
      if (open && (open.scope !== scope || batch[0]!.line.time - open.tTo > GAP_MS || open.size >= MAX_SIZE)) {
        repo.close(open.id);
        open = undefined;
      }
      const lines = batch.map((entry) => entry.line.text);
      const prompt = tagPrompt({
        stream: headerOf(ctx.db, stream),
        tags: candidates(repo, scope, lines.join(' ')),
        ...(open ? { open: { kind: open.kind, tags: open.tags, gist: restrictedOrigins(open.origins) ? '[restricted range gist – withheld]' : open.gist, tail: tailOf(ctx, open) } } : {}),
        lines,
      });
      const removals = this.removals;
      let answer: Answer | undefined;
      try {
        const reply = await helper.run({
          purpose: 'ranges', system: TAG_SYSTEM, prompt, schema: TAG_SCHEMA, effort: 'low', temperature: 0.2, deadlineMs: CALL_MS,
          signal: this.abort.signal, allowPaid: false, // a job that runs by itself never spends
        });
        answer = readAnswer(reply, batch.length, Boolean(open));
        if (!answer) throw new Error('not an answer');
      } catch (error) {
        // no account can answer now (quota, sign-in, the paid lock): not this stretch's fault – nothing counted, it waits
        const none = error instanceof WorkforceError && (error.code === 'unavailable' || error.code === 'rate_limited');
        if (this.abort.signal.aborted || none) return 'waiting';
        const tries = (this.tries.get(pass.key) ?? 0) + 1;
        this.tries.set(pass.key, tries);
        this.s.log.debug('history not tagged', { stream, tries, error: String(error) });
        if (tries < MAX_TRIES) return 'failed';
        this.s.log.warn('history stretch left untagged after repeated failures', { stream, lines: batch.length, error: String(error) });
        this.tries.delete(pass.key);
        this.keep(pass.key, after);
        return rest;
      }
      if (this.abort.signal.aborted) return 'waiting';
      if (removals !== this.removals) return 'more';
      this.tries.delete(pass.key);
      this.s.db.tx(() => {
        this.apply(ctx, stream, batch, answer!, open && repo.get(open.id), scope);
        this.keep(pass.key, after);
      });
      return rest;
    } catch (error) {
      this.s.log.warn('history not tagged', { stream, error: String(error) });
      return 'failed';
    }
  }

  private keep(key: string, position: readonly number[]): void {
    this.kv.set(NS, key, position, this.s.clock.now());
  }

  /** Writes what one answer says about a batch: ranges gone on with or opened, their tags, and the decisions in them. */
  private apply(ctx: StreamContext, stream: string, batch: readonly Entry[], answer: Answer, open: Range | undefined, scope: RangeScope): void {
    const repo = this.repo;
    const now = this.s.clock.now();
    const { kind } = parseStream(stream)!;
    const own = kind === 'chat' ? [] : [ctx.nameOf(this.owner(stream))]; // every piece of a log is its agent's: no tag
    let current = open;
    const made: Range[] = [];
    const fresh = (slice: readonly Entry[], part: { kind: Range['kind']; tags: string[]; keywords: string[] }, closed: boolean): Range => {
      const taskId = oneTask(slice);
      const agentId = kind === 'chat' ? undefined : this.owner(stream);
      return {
        id: newId('ep'), stream, fromItem: slice[0]!.line.first, toItem: slice.at(-1)!.line.last,
        tFrom: slice[0]!.line.time, tTo: slice.at(-1)!.line.time, by: union([], slice.map((entry) => entry.by), 6).join(', '),
        ...(agentId ? { agentId } : {}), ...(taskId ? { taskId } : {}), ...part, gist: '', scope,
        origins: [], closed, size: slice.length,
      };
    };
    const write = (segment: Segment): void => {
      if (segment.piece === 'noise') return;
      const slice = batch.slice(segment.from - 1, segment.to);
      const tags = writeTags(repo, scope, segment.tags, now, own);
      for (const pair of segment.aliases) addAlias(repo, scope, pair.tag, pair.alias, now);
      if (segment.piece === 'open' && current) {
        const next = fresh(slice, { kind: segment.kind, tags: union(current.tags, tags, 6), keywords: union(current.keywords, segment.keywords, 16) }, false);
        const extended: Range = {
          ...current, toItem: next.toItem, tTo: next.tTo, kind: next.kind, tags: next.tags, keywords: next.keywords,
          by: union(current.by.split(', '), next.by.split(', '), 6).join(', '), size: current.size + next.size, gist: segment.gist,
        };
        if (current.taskId !== next.taskId) delete extended.taskId;
        current = repo.save(extended);
        const at = made.findIndex((range) => range.id === extended.id);
        if (at >= 0) made[at] = current; else made.push(current);
        return;
      }
      if (current) repo.close(current.id);
      current = repo.save({ ...fresh(slice, { kind: segment.kind, tags, keywords: segment.keywords }, false), gist: segment.gist });
      made.push(current);
    };
    answer.segments.forEach(write);
    for (const decision of oncePerLine(answer.decisions)) this.decide(batch, decision, made, scope, own, fresh);
  }

  /** A decision or rule gets a range on its one line; a piece that is only that line is that range already. */
  private decide(batch: readonly Entry[], decision: Decision, made: Range[], scope: RangeScope, own: readonly string[],
    fresh: (slice: readonly Entry[], part: { kind: Range['kind']; tags: string[]; keywords: string[] }, closed: boolean) => Range): void {
    const repo = this.repo;
    const entry = batch[decision.line - 1]!;
    const twin = made.find((range) => range.fromItem === entry.line.first && range.toItem === entry.line.last);
    if (!twin && repo.hasDecision(scope, decision.gist, entry.line.time)) return;
    const tags = writeTags(repo, scope, decision.tags, this.s.clock.now(), own);
    const range = twin ?? fresh([entry], { kind: decision.kind, tags, keywords: decision.keywords }, true);
    const written: Range = { ...range, kind: decision.kind, gist: decision.gist, tags: union(range.tags, tags, 6), keywords: union(range.keywords, decision.keywords, 16) };
    delete written.taskId; // the decision is its own words, not a task's result
    repo.save(written);
  }

  learn(rangeId: string, words: string): void {
    this.safely('a learned search', () => {
      const repo = this.repo;
      const range = repo.get(rangeId);
      const said = cut(words, 120);
      if (!range || !said || restrictedOrigins(range.origins)) return;
      repo.setKeywords(range.id, union(range.keywords, [said], 16));
      // A detached search string has no provenance yet; keep it in the local index, never as model input.
    });
  }

  forget(match: (text: string) => boolean): void {
    this.safely('a forget', () => {
      this.removals += 1;
      this.repo.forget(match);
    });
  }

  async stop(): Promise<void> {
    this.abort.abort();
    for (const stop of this.stops.splice(0)) stop();
    // A cut call ends at once; one that does not is left behind – after the abort it writes nothing.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.running, new Promise<void>((resolve) => { timer = setTimeout(resolve, STOP_MS); })]).finally(() => clearTimeout(timer));
  }

  private safely(what: string, run: () => void): void {
    try { run(); } catch (error) { this.s.log.warn('history ranges not updated', { after: what, error: String(error) }); }
  }
}

/** The first lines of one scope that fit one call. */
function take(entries: readonly Entry[]): Entry[] {
  const batch: Entry[] = [];
  let size = 0;
  for (const entry of entries) {
    if (batch.length && (entry.scope !== batch[0]!.scope || batch.length >= BATCH_LINES || size + entry.line.text.length > BATCH_CHARS)) break;
    batch.push(entry);
    size += entry.line.text.length;
  }
  return batch;
}

function oneTask(slice: readonly Entry[]): string | undefined {
  const first = slice[0]?.taskId;
  return first && slice.every((entry) => entry.taskId === first) ? first : undefined;
}

/** `had` plus what is new in `more`, at most `limit` – the newest win a full list. */
function union(had: readonly string[], more: readonly string[], limit: number): string[] {
  const all = [...new Set([...had, ...more].filter(Boolean))];
  return all.length > limit ? all.slice(all.length - limit) : all;
}

function oncePerLine(decisions: readonly Decision[]): Decision[] {
  const seen = new Set<number>();
  return decisions.filter((one) => !seen.has(one.line) && Boolean(seen.add(one.line))).slice(0, MAX_DECISIONS);
}
