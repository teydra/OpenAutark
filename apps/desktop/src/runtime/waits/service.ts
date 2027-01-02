// The one engine behind everything an agent waits for: alarm clocks, sources that are read again and again, commands that are
// listened to. A person waits like this: they set an alarm, look now and then, or keep an ear open, and go on with something
// else. Nothing here asks a model; only what came reaches one (deliver.ts).
// What a task watches (its `when`: a page, a folder, mail, a phone, a URL) is such a wait too; its eyes stand in on/.
// What it takes care of, so that nobody stands still and nobody is rung for nothing:
//   - a condition that holds is told once, when it turns true, or for a condition about steps at each step (when.ts);
//   - a source that fails is looked at ever more rarely, and its agent hears of it once; a command that ends says so;
//   - with `again`, what comes close together is one message, and the distance grows while it keeps coming;
//   - a person's stop or pause ends the looking, not the wait: it begins again when they let go, as after a restart.
// Owns: which waits run now, and what each new value means. Never: calls a source itself (look.ts) or words a message (words.ts).

import type { RuntimeServices } from '../contracts.ts';
import { restsNow } from '../../shared/model/org.ts';
import { isPaused } from '../../shared/model/tasks.ts';
import { nextRepeat } from '../../shared/model/repeat.ts';
import { workStopSignal } from '../agents/work-stop.ts';
import { dayZone } from '../day/clock.ts';
import { firesHere } from '../devices/sync/home.ts';
import type { ToolContext } from '../tools/types.ts';
import type { ClockSource, RuntimeClock } from '../wakes/clock.ts';
import { deliver } from './deliver.ts';
import { look, type Looked } from './look.ts';
import { eyeOf, looksItself, type EyeOptions, type Sight } from './on/eye.ts';
import { followTasks, isOn, type Kind, type WaitOn } from './on/tasks.ts';
import { changedText, unseenText } from './on/words.ts';
import { clipEnd, comesOften, dropWait, keepWait, waitById, waits, waitsOf, type Wait } from './record.ts';
import { aboutSteps, holds, readsCode, whichHold, type Seen } from './when.ts';
import { alarmText, brokenText, cameText, endedText, lateText, sourceLabel } from './words.ts';

const FAILS_TOLD = 3;
const REST_MAX_MS = 15 * 60_000;
const GAP_MS = 30_000;
const KEPT = 5;
const KEPT_CHARS = 300;
/** A change of what a task watches is one sentence with its excerpts: it stays whole, and each message counts. */
const SENTENCES = { kept: 20, chars: 3_000 };
/** What no event tells – an agent that works on this PC now – is seen by then. */
const FOLLOW_MS = 60_000;
/** Lines that come together are judged together. */
const LINES_MS = 250;
/** The first ones wait a little longer: a mistake in the command prints its error and ends, and that is no value. */
const FIRST_LINES_MS = 1_000;
/** How long the call that sets a wait stays for its first look. */
const FIRST_MS = 20_000;
/** …and for a command that ends at once, mostly a mistake in it. */
const EARLY_MS = 3_000;

/** What came of setting one. `over`: nothing is set, because it holds already or never could. */
export type SetResult = { set: Wait; first?: Looked; still?: true } | { over: Looked; why: 'holds' | 'refused' | 'ended' } | { error: string };

export class Waits implements ClockSource {
  /** The sources at work now, each with what ends it. */
  private readonly live = new Map<string, () => void>();
  private clock: RuntimeClock | undefined;
  private started = false;
  private readonly offs: Array<() => void> = [];

  private readonly s: RuntimeServices;
  private readonly options: EyeOptions;

  constructor(services: RuntimeServices, options: EyeOptions = {}) { this.s = services; this.options = options; }

  join(clock: RuntimeClock): this {
    this.clock = clock;
    clock.add(this);
    return this;
  }

  /** What was set before a restart goes on. */
  start(): void {
    if (this.started) return;
    this.started = true;
    for (const wait of waits(this.s.db)) this.handToPart(wait);
    const again = () => this.sync();
    for (const event of ['work.state', 'agent.upserted'] as const) this.offs.push(this.s.bus.on(event, again));
    for (const event of ['task.upserted', 'task.removed'] as const) this.offs.push(this.s.bus.on(event, (task: { id: string }) => this.sync(undefined, task.id)));
    const all = async () => this.sync(undefined, null);
    const off = this.clock?.every(FOLLOW_MS, this.s.clock.now() + FOLLOW_MS, all);
    if (off) this.offs.push(off);
    this.sync(undefined, null);
  }

  stop(): void {
    this.started = false;
    for (const off of this.offs.splice(0)) off();
    for (const end of [...this.live.values()]) end();
  }

  // ---- set, list, take off ----------------------------------------------------------------------------------------

  /** What the agent set itself; what its tasks watch stands on the tasks. */
  list(agentId: string, splitId?: string): Wait[] { return waitsOf(this.s.db, agentId, splitId).filter((wait) => !wait.on); }

  /** The agent takes it off itself and needs no word of it. */
  off(wait: Wait): void {
    dropWait(this.s.db, wait.id);
    this.live.get(wait.id)?.();
    if (wait.splitId) this.s.splits?.commandEnded?.(wait.splitId, wait.id, undefined);
    this.clock?.arm();
  }

  /** Looks for the first time in the turn that sets it (`ctx`), so that turn sees at once whether its source works. */
  async set(wait: Wait, ctx: ToolContext): Promise<SetResult> {
    if (!wait.source) { this.keep(wait); this.handToPart(wait); this.clock?.arm(); return { set: wait }; }
    if (wait.source.listen) return this.setListener(wait, ctx);
    const own = new AbortController();
    const leave = () => own.abort();
    ctx.signal.addEventListener('abort', leave, { once: true });
    const first = look(this.s, wait, own.signal, ctx);
    const seen = await within(first, FIRST_MS, ctx.letGo);
    ctx.signal.removeEventListener('abort', leave);
    if (own.signal.aborted) return { error: 'Stopped before it was set.' };
    if (!seen) { // a slow source: the wait stands, and its first value is judged when it is there
      this.keep(wait);
      this.handToPart(wait);
      this.live.set(wait.id, () => { own.abort(); this.live.delete(wait.id); });
      void first.then(async (late) => {
        if (own.signal.aborted) return;
        const now = this.mine(wait.id);
        if (!now) return;
        if (wait.source?.asked && now.source) now.source.asked = true;
        if (late.refused) this.tell(now, brokenText(now, late.failed ?? '', 1, now.everyMs ?? 0), undefined);
        else await this.judge(now, late, own.signal);
        if (own.signal.aborted) return;
        this.live.delete(wait.id);
        this.sync();
      }).catch((error: unknown) => this.s.log?.warn('the first look of a wait was lost; it is looked at again', { id: wait.id, error: String(error) }));
      return { set: wait, still: true };
    }
    if (seen.refused) return { over: seen, why: 'refused' };
    let next = wait;
    if (seen.failed === undefined && seen.cut === undefined) {
      const value = seen.value;
      let held: boolean;
      // A condition about steps has none to judge yet; it runs all the same, so that a mistake in it shows now.
      try { held = await holds(wait.when, { value, code: seen.code, ...(aboutSteps(wait.when) ? { before: value } : {}) }); } catch (error) { return { error: `${messageOf(error)}. The source gave: ${clipEnd(value, 1000)}` }; }
      if (aboutSteps(wait.when)) held = false;
      if (held && !wait.again) return { over: seen, why: 'holds' };
      next = { ...wait, value, held, ...(seen.code ? { code: seen.code } : {}) };
    } else next = { ...wait, fails: 1 };
    this.keep(next);
    this.handToPart(next);
    this.sync(this.s.clock.now() + (next.everyMs ?? 0));
    return { set: next, first: seen };
  }

  /** A step looked as long as it could stay and hands over what it saw last (go-on.ts); the same wait of an earlier step is this one. */
  goOn(wait: Wait): void {
    const same = (other: Wait) => JSON.stringify([other.source?.tool, other.source?.args, other.when]) === JSON.stringify([wait.source?.tool, wait.source?.args, wait.when]);
    for (const other of this.list(wait.agentId, wait.splitId)) if (other.step && same(other)) this.off(other);
    this.keep(wait);
    this.handToPart(wait);
    this.sync(this.s.clock.now() + (wait.everyMs ?? 0));
  }

  private async setListener(wait: Wait, ctx: ToolContext): Promise<SetResult> {
    this.keep(wait);
    this.handToPart(wait);
    const early = this.listen(wait, ctx);
    const leave = () => this.off(wait);
    ctx.signal.addEventListener('abort', leave, { once: true });
    let ended = await within(early.end, EARLY_MS, ctx.letGo);
    if (!ended && !early.began()) ended = await within(early.end, FIRST_MS, ctx.letGo); // a person is asked
    ctx.signal.removeEventListener('abort', leave);
    if (ctx.signal.aborted) return { error: 'Stopped before it was set.' };
    if (ended) {
      if (!this.mine(wait.id)) return { set: wait }; // it came meanwhile and is told as always
      this.off(wait);
      return { over: ended, why: ended.refused ? 'refused' : 'ended' };
    }
    early.tells();
    return { set: waitById(this.s.db, wait.id) ?? wait };
  }

  // ---- what tasks watch -------------------------------------------------------------------------------------------

  /** The watches of one kind that are on here now: mail and a URL's call come by themselves and ask for them. */
  watching<K extends Kind>(kind: K): WaitOn<K>[] {
    this.follow();
    return waits(this.s.db).filter((wait): wait is WaitOn<K> => isOn(wait, kind) && this.works(wait) && !this.heldBack(wait));
  }

  /** Something came by itself. Throws when it could not be written down, so that whoever brought it brings it again. */
  brought(wait: Wait, text: string): void {
    const now = this.mine(wait.id);
    if (now) this.came(now, [text], this.s.clock.now());
  }

  private follow(id?: string): void { for (const over of followTasks(this.s, id)) this.live.get(over)?.(); }

  private works(wait: Wait): boolean { const agent = this.s.org.get(wait.agentId); return agent !== undefined && agent.archivedAt === undefined; }

  // ---- the clock --------------------------------------------------------------------------------------------------

  next(now: number): number | undefined {
    let first: number | undefined;
    for (const wait of waits(this.s.db)) {
      const times = [wait.at, wait.more?.length ? wait.holdUntil : undefined].filter((at): at is number => at !== undefined);
      if (!times.length || this.heldBack(wait)) continue;
      first = Math.min(first ?? Infinity, ...times);
    }
    return first === undefined ? undefined : Math.max(first, now);
  }

  run(now: number): void {
    for (const wait of waits(this.s.db)) {
      try {
        if (this.heldBack(wait)) continue;
        if (wait.more?.length && (wait.holdUntil ?? 0) <= now) this.ring(wait, [], now);
        const left = this.mine(wait.id);
        if (left?.at !== undefined && left.at <= now) this.due(left, now);
      } catch (error) { this.s.log?.warn('a wait could not be told; it is tried again', { id: wait.id, error: String(error) }); }
    }
  }

  private due(wait: Wait, now: number): void {
    const zone = dayZone(this.s);
    if (wait.source) { this.tell(wait, lateText(wait, now, zone), undefined); return; }
    // However many times it was missed, it rings once.
    const { wished: _wished, ...rest } = wait;
    const next = wait.every ? { ...rest, at: nextRepeat(wait.every, wait.at!, now, zone), rang: now } : undefined;
    this.tell(wait, alarmText({ ...wait, at: next?.at }, now, zone), next);
  }

  /** The shortest sleep of an agent whose turns changed nothing (agents/go-on.ts): what it set since `since`, and what rings again and
   *  again, rings not before `earliest`; without one every alarm is back at its own time. Sources are read and told as before. */
  notBefore(agentId: string, since: number | undefined, earliest: number | undefined): void {
    const now = this.s.clock.now();
    for (const wait of this.list(agentId)) {
      if (wait.at === undefined) continue;
      const { wished, ...rest } = wait;
      if (earliest === undefined) { if (wished !== undefined) this.keep({ ...rest, at: Math.max(wished, now) }); }
      else if (wait.at < earliest && ((since !== undefined && wait.made >= since) || (wait.every !== undefined && comesOften(wait.every)))) this.keep({ ...rest, at: earliest, wished: wished ?? wait.at });
    }
    this.clock?.arm();
  }

  // ---- which sources are at work ------------------------------------------------------------------------------------

  /** Brings the sources at work in line with what is set and who may work now; `from`: when a new one is read first;
   *  `task`: the one whose watch may have changed, null for all. */
  private sync(from?: number, task?: string | null): void {
    if (!this.started) return;
    try {
      if (task !== undefined) this.follow(task ?? undefined);
      const known = new Set<string>();
      for (const wait of waits(this.s.db)) {
        const works = this.works(wait);
        if (!wait.on && (!works || (wait.taskId && this.s.tasks.get(wait.taskId)?.status === 'dropped'))) { this.off(wait); continue; }
        known.add(wait.id);
        const on = works && (wait.source !== undefined || looksItself(wait)) && !this.heldBack(wait) && !workStopSignal(this.s)?.aborted;
        if (!on) this.live.get(wait.id)?.();
        else if (!this.live.has(wait.id)) { if (wait.source?.listen) this.listen(wait).tells(); else this.read(wait, from ?? this.s.clock.now()); }
      }
      for (const [id, end] of [...this.live]) if (!known.has(id)) end();
    } catch (error) { this.s.log?.warn('the waits could not be brought in line; the next change does it', { error: String(error) }); }
    this.clock?.arm();
  }

  /** A paused task and a paused or stopped agent rest with everything they wait for: an alarm that came due meanwhile rings once
   *  when a person lets them go on. Only one PC rings for an agent. */
  private heldBack(wait: Wait): boolean {
    const task = wait.taskId ? this.s.tasks.get(wait.taskId) : undefined;
    const agent = this.s.org.get(wait.agentId);
    return (task !== undefined && isPaused(task)) || (agent !== undefined && restsNow(agent)) || !firesHere(this.s, wait.agentId);
  }

  // ---- reading again and again -------------------------------------------------------------------------------------

  private read(wait: Wait, from: number): void {
    const every = wait.everyMs ?? GAP_MS;
    const own = new AbortController();
    let rests = wait.fails ? from : 0;
    let last: Promise<void> = Promise.resolve();
    const eye = eyeOf(this.s, wait, own.signal, () => void go().catch((error: unknown) => this.s.log?.warn('a look at what a task watches was lost; the next one does it', { id: wait.id, error: String(error) })), this.options);
    const once = async () => {
      const now = this.mine(wait.id);
      if (!now || own.signal.aborted || this.s.clock.now() < rests) return;
      const [seen, sight] = eye ? [undefined, await eye(now)] : [await look(this.s, now, own.signal), undefined];
      const still = this.mine(wait.id);
      if (!still || own.signal.aborted) return;
      const fails = seen ? await this.judge(still, seen, own.signal) : this.saw(still, sight);
      rests = fails ? this.s.clock.now() + restMs(every, fails) : 0;
    };
    const go = () => (last = last.then(once, once)); // one look at a time, also when an eye asks for one
    const off = this.clock?.every(every, from, go);
    this.live.set(wait.id, () => { own.abort(); off?.(); this.live.delete(wait.id); });
  }

  /** What a look at it says; how often it has failed in a row now. */
  private async judge(wait: Wait, seen: Looked, signal: AbortSignal): Promise<number> {
    const odd = seen.code && seen.code !== wait.code && !readsCode(wait.when) && wait.value !== undefined; // it gave no such exit before
    if (seen.failed !== undefined || seen.cut || odd) return this.failed(wait, seen.failed ?? `exit ${seen.cut ?? seen.code}\n${clipEnd(seen.value, 500)}`);
    const { value, code } = seen;
    const first = wait.value === undefined && !wait.fails;
    const before = first ? value : wait.value ?? ''; // it gave nothing until now: that it does is a change
    let [held, wrong]: [boolean, string | undefined] = [false, undefined];
    try { held = await holds(wait.when, { value, before, code }); } catch (error) { wrong = messageOf(error); }
    if (signal.aborted || !this.mine(wait.id)) return 0; // taken off, told or paused while it was judged
    if (wrong !== undefined) return this.failed(wait, wrong);
    const now = this.s.clock.now();
    const steps = aboutSteps(wait.when);
    const came = held && (steps ? !first : !wait.held);
    const { fails: _fails, toldAt: _toldAt, ...rest } = wait;
    const next: Wait = { ...rest, value, held: steps ? false : held, ...(wait.value === undefined && code ? { code } : {}) };
    if (came) this.came(next, [value], now, code);
    else if (value !== wait.value || next.held !== wait.held || wait.fails) this.keep(next);
    return 0;
  }

  /** What an eye saw; nothing is no failure: there was nothing to look at. */
  private saw(wait: Wait, sight: Sight | undefined): number {
    if (!sight) return 0;
    if (sight.failed !== undefined) return this.failed(wait, sight.failed);
    const { fails: _fails, toldAt: _toldAt, ...rest } = wait;
    const next: Wait = { ...rest, ...(sight.value === undefined ? {} : { value: sight.value }) };
    if (sight.came?.length) this.came(next, sight.came, this.s.clock.now());
    else if (next.value !== wait.value || wait.fails) this.keep(next);
    return 0;
  }

  private failed(wait: Wait, why: string): number {
    const now = this.s.clock.now();
    const fails = (wait.fails ?? 0) + 1;
    const next: Wait = { ...wait, fails };
    if (fails < FAILS_TOLD || wait.toldAt !== undefined) this.keep(next);
    else {
      const nextMs = restMs(wait.everyMs ?? GAP_MS, fails);
      this.tell(next, wait.on ? unseenText(this.s, next, why, fails, nextMs) : brokenText(next, why, fails, nextMs), { ...next, toldAt: now });
    }
    return fails;
  }

  // ---- listening --------------------------------------------------------------------------------------------------

  /** Runs the command as long as somebody waits. `end`: how it ended; once `tells()` was called, its agent is told of that here. */
  private listen(wait: Wait, by?: ToolContext): { end: Promise<Looked>; began(): boolean; tells(): void } {
    const own = new AbortController();
    const last: string[] = [];
    let [lines, timer, began, tells]: [string[], ReturnType<typeof setTimeout> | undefined, boolean, boolean] = [[], undefined, !by, false];
    let judged: Promise<void> | undefined;
    const judge = (): Promise<void> => {
      clearTimeout(timer);
      timer = undefined;
      const heard = lines;
      lines = [];
      if (heard.length) judged = (judged ?? Promise.resolve()).then(() => this.heard(wait.id, heard, own.signal)).catch((error: unknown) => this.s.log?.warn('lines that were heard could not be told', { id: wait.id, error: String(error) })); // in their order
      return judged ?? Promise.resolve();
    };
    const output = (text: string) => {
      const more = text.split(/\r?\n/).filter((line) => line.trim());
      lines.push(...more);
      last.push(...more);
      last.splice(0, last.length - 20);
      timer ??= setTimeout(() => void judge(), judged ? LINES_MS : FIRST_LINES_MS);
    };
    const stop = () => { own.abort(); clearTimeout(timer); if (this.live.get(wait.id) === stop) this.live.delete(wait.id); };
    this.live.set(wait.id, stop);
    const run = look(this.s, wait, own.signal, by, { output, began: () => { began = true; } });
    const over = (seen: Looked) => {
      const now = this.mine(wait.id);
      if (!now) return;
      if (seen.cut === 'timeout') { stop(); this.sync(); return; } // the longest a command may run: it is begun again
      this.tell(now, endedText(now, seen.failed ?? `exit ${seen.cut ?? seen.code ?? 0}`, last), undefined);
    };
    const end = run.then(async (seen) => {
      if (own.signal.aborted) return seen;
      if (judged || (seen.failed === undefined && !seen.code)) await judge(); else clearTimeout(timer);
      if (own.signal.aborted) return seen;
      if (this.live.get(wait.id) === stop) this.live.delete(wait.id);
      if (tells) over(seen);
      return seen;
    });
    end.catch((error: unknown) => this.s.log?.warn('the end of a command that was listened to was lost', { id: wait.id, error: String(error) }));
    return { end, began: () => began, tells: () => { tells = true; } };
  }

  private async heard(id: string, lines: readonly string[], signal: AbortSignal): Promise<void> {
    const wait = this.mine(id);
    if (!wait || signal.aborted) return;
    let before = wait.value ?? '';
    const seen: Seen[] = lines.map((value) => { const one = { value, before }; before = value; return one; });
    let [hits, wrong]: [readonly string[], string | undefined] = [lines, undefined];
    if (wait.when !== undefined) try { const held = await whichHold(wait.when, seen); hits = lines.filter((_line, index) => held[index]); } catch (error) { wrong = messageOf(error); }
    const still = this.mine(id); // it may have been rung, paused or taken off while it was judged
    if (!still || signal.aborted) return;
    const next: Wait = { ...still, value: lines.at(-1) };
    if (wrong !== undefined) this.failed(next, wrong);
    else if (hits.length) this.came(next, hits, this.s.clock.now());
    else this.keep(next);
  }

  // ---- telling ---------------------------------------------------------------------------------------------------

  private came(wait: Wait, values: readonly string[], now: number, code?: number): void {
    if (!wait.again) { this.tell(wait, cameText(wait, values.slice(-KEPT), Math.max(0, values.length - KEPT), code), undefined); return; }
    if (wait.holdUntil === undefined || now >= wait.holdUntil) { this.ring(wait, values, now, code); return; }
    const { kept, chars } = room(wait);
    const all = [...(wait.more ?? []), ...values.map((value) => clipEnd(value, chars))];
    this.keep({ ...wait, more: all.slice(-kept), missed: (wait.missed ?? 0) + Math.max(0, all.length - kept) });
    this.clock?.arm();
  }

  /** One that stays set: it comes with everything gathered since the last time, and the next one not before its gap is over. */
  private ring(wait: Wait, values: readonly string[], now: number, code?: number): void {
    const all = [...(wait.more ?? []), ...values];
    const { kept } = room(wait);
    const often = !isMessage(wait) && wait.rang !== undefined && now - wait.rang < 4 * (wait.gapMs ?? GAP_MS);
    const gapMs = often ? Math.min(2 * (wait.gapMs ?? GAP_MS), REST_MAX_MS) : GAP_MS;
    const { more: _more, missed: _missed, ...rest } = wait;
    const [last, before] = [all.slice(-kept), (wait.missed ?? 0) + Math.max(0, all.length - kept)];
    this.tell(wait, wait.on ? changedText(this.s, wait, last, before) : cameText(wait, last, before, code), { ...rest, rang: now, gapMs, holdUntil: now + gapMs });
  }

  /** The word and the record change together; `next`: how the wait goes on, none when it is over. */
  private tell(wait: Wait, text: string, next: Wait | undefined): void {
    const offer = this.s.db.tx(() => {
      const offered = deliver(this.s, wait, text, next !== undefined);
      if (next) this.keep(next); else dropWait(this.s.db, wait.id);
      return offered;
    });
    if (!next) this.live.get(wait.id)?.();
    offer();
    this.clock?.arm();
  }

  private keep(wait: Wait): void { keepWait(this.s.db, wait, this.s.clock.now()); }

  private mine(id: string): Wait | undefined { return waitById(this.s.db, id); }

  /** A part's wait stands among the commands it left running, so its turn can end and be woken (splits/commands.ts). */
  private handToPart(wait: Wait): void {
    if (!wait.splitId) return;
    try { this.s.splits?.commandStarted?.(wait.splitId, { id: wait.id, command: wait.note || (wait.source ? sourceLabel(wait.source) : 'alarm'), kept: true, stop: () => this.off(wait) }); } catch (error) { this.s.log?.warn('a wait was not handed to its part; its agent is told', { id: wait.id, error: String(error) }); }
  }
}

const room = (wait: Wait) => (wait.on ? SENTENCES : { kept: KEPT, chars: KEPT_CHARS });

/** Each one is somebody's: they are told together when they come close, but never ever more rarely. */
const isMessage = (wait: Wait): boolean => isOn(wait, 'mail') || isOn(wait, 'notification') || isOn(wait, 'hook');

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** How long after the n-th failure in a row it is looked at again. */
const restMs = (every: number, fails: number): number => Math.max(every, Math.min(REST_MAX_MS, every * 2 ** Math.min(fails - 1, 12)));

/** What `work` gives when it does so within `ms` and before `letGo`. */
async function within<T>(work: Promise<T>, ms: number, letGo?: AbortSignal): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gone: (() => void) | undefined;
  const late = new Promise<undefined>((resolve) => {
    gone = () => resolve(undefined);
    timer = setTimeout(gone, ms);
    letGo?.addEventListener('abort', gone, { once: true });
  });
  try { return letGo?.aborted ? await Promise.race([work, undefined]) : await Promise.race([work, late]); } finally { clearTimeout(timer); if (gone) letGo?.removeEventListener('abort', gone); }
}
