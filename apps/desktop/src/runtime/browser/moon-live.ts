// The Moonwalk jobs that this PC runs right now, in a browser or on a phone, an agent's and the person's, as the person sees
// them ('moonwalk.state'), and the way to stop each. The person's own job stays with its answer until they close it or start the next one.
// Owns: that list, its events, the stop signals, and that a job's story in the log begins and ends with its place here. Never: runs a job (moonwalk/work.ts), or keeps an agent's order or answer.

import { randomUUID } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import { orderOf, type MoonwalkEnd, type MoonwalkHeard, type MoonwalkJob, type MoonwalkState } from '../../shared/model/moonwalk.ts';
import type { Logger, RuntimeServices } from '../contracts.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import { MoonStory, ranOn, type RanOn } from '../moonwalk/job-story.ts';
import { MoonWordsRecord } from '../moonwalk/moon-words.ts';

/** Steps can follow each other within a few milliseconds; a person reads none of them faster than this. */
export const MOON_STEP_EVERY_MS = 250;
export const MOON_STOPPED = 'The person stopped this job.';

/** A whole part of the person's speech that is only this ends the job. */
const STOP_WORD = /^(?:stop+|halt|stop it|hör auf|aufhören|abbrechen|cancel)$/i;
const bare = (text: string): string => text.replace(/[.,!?…]/g, '').trim();

export interface MoonLiveDeps {
  now: () => number;
  emit: (state: MoonwalkState) => void;
  timers?: Timers;
  /** Where the jobs' stories go, the machine they name, and the person's words beside them. */
  log?: Pick<Logger, 'info'>;
  at?: () => RanOn;
  words?: Pick<MoonWordsRecord, 'add'>;
}

/** What one running job does with its place in the list. */
export interface MoonHandle {
  readonly id: string;
  /** The person's stop. Its reason is the error the job ends with. */
  readonly signal: AbortSignal;
  /** For the log: whoever works the job tells it what came of it. */
  readonly story: MoonStory;
  step(text: string): void;
  tab(id: string): void;
  /** The name of the phone, once it is known: no job waits for it. */
  phone(name: string): void;
  /** The program it works in now. */
  program(name: string): void;
  /** The job asks the person this and waits for their words; null once it goes on. */
  ask(text: string | null): void;
  /** From now on the person can add words while the job runs; each reaches `take`. Without it they are kept for the next `take`,
   *  behind `left`: what the last one took and did not work on. */
  listen(take?: (text: string) => void, left?: readonly string[]): void;
  /** The kept words, once the job itself is over. None: from here on it takes no more, so nobody is told theirs arrived. */
  late(): string;
  /** The person's order as it stands now, when it came in parts. */
  order(job: string): void;
  /** The job is over. The person's own keeps its end; an agent's leaves the list, the agent tells what came of it. */
  end(end?: MoonwalkEnd): void;
}

interface Entry { job: MoonwalkJob; stop: AbortController; story: MoonStory; take?: (text: string) => void; kept?: string[] }

export class MoonLive {
  private readonly entries = new Map<string, Entry>();
  private readonly timers: Timers;
  private at = 0;
  private lastEmit = Number.NEGATIVE_INFINITY;
  private trailing: unknown;

  private readonly deps: MoonLiveDeps;

  constructor(deps: MoonLiveDeps) { this.deps = deps; this.timers = deps.timers ?? realTimers; }

  state(): MoonwalkState {
    return { at: this.at, jobs: [...this.entries.values()].map(({ job }) => ({ ...job })) };
  }

  /** The person's own job, when one runs. */
  mine(): MoonwalkJob | undefined {
    return [...this.entries.values()].find(({ job }) => !job.agentId && !job.end)?.job;
  }

  begin(start: Pick<MoonwalkJob, 'agentId' | 'agent' | 'job' | 'tab' | 'phone' | 'program' | 'device' | 'run' | 'step'>): MoonHandle {
    if (!start.agentId) this.dropEnded();
    // The phone keeps a tapped ✕ across runtime restarts, and the log its lines. Never reuse a job's name.
    const id = randomUUID();
    const { now, log = SILENT, at, words } = this.deps;
    const story = new MoonStory(log, { id, now, at: at?.(), who: start.agentId ? 'agent' : 'person', on: start.phone ? 'phone' : start.program === undefined ? 'browser' : 'pc' });
    const entry: Entry = { job: { ...start, id, startedAt: now() }, stop: new AbortController(), story };
    if (!start.agentId) words?.add(id, now(), orderOf(entry.job));
    this.entries.set(id, entry);
    this.emitNow();
    const running = (): boolean => this.entries.get(id) === entry && !entry.job.end;
    return {
      id,
      signal: entry.stop.signal,
      story,
      step: (text) => {
        if (!running() || !text || entry.job.step === text) return;
        entry.job.step = text;
        this.schedule();
      },
      tab: (tab) => {
        if (!running() || entry.job.tab === tab) return;
        entry.job.tab = tab;
        this.schedule();
      },
      phone: (name) => {
        if (!running() || !name || entry.job.phone === name) return;
        entry.job.phone = name;
        this.schedule();
      },
      program: (name) => {
        if (!running() || entry.job.program === name || (!name && entry.job.program !== undefined)) return;
        entry.job.program = name;
        this.schedule();
      },
      ask: (text) => {
        if (!running() || (entry.job.ask?.text ?? null) === text) return;
        if (text === null) delete entry.job.ask;
        else entry.job.ask = { text };
        this.emitNow();
      },
      listen: (take, left = []) => {
        if (!running()) return;
        const kept = [...left, ...entry.kept ?? []];
        entry.take = take ?? ((text) => { kept.push(text); });
        entry.kept = take ? undefined : kept;
        if (take) for (const text of kept) take(text);
        if (entry.job.hears) return;
        entry.job.hears = true;
        this.schedule();
      },
      late: () => {
        const words = entry.kept?.splice(0).join('\n') ?? '';
        if (!words) { entry.take = undefined; entry.kept = undefined; }
        return words;
      },
      order: (job) => {
        if (!running() || entry.job.job === job) return;
        entry.job.job = job;
        this.schedule();
      },
      end: (end) => {
        if (!running()) return;
        story.end(end, entry.stop.signal.aborted);
        delete entry.job.ask;
        delete entry.job.hears;
        if (end && !entry.job.agentId) entry.job.end = end;
        else this.entries.delete(id);
        this.emitNow();
      },
    };
  }

  /** Ends the job `id`, or every running one. Whether there was one. */
  stop(id?: string): boolean {
    const running = [...this.entries.values()].filter(({ job }) => !job.end && (id === undefined || job.id === id));
    for (const { stop } of running) stop.abort(new WorkforceError('cancelled', MOON_STOPPED));
    return running.length > 0;
  }

  /** Words the person adds to the job `id`. Whether it took them. */
  say(id: string, text: string): boolean {
    const entry = this.entries.get(id);
    if (!entry || entry.job.end) return false;
    if (STOP_WORD.test(bare(text))) return this.stop(id);
    if (!entry.take) return false;
    if (!entry.job.agentId) this.deps.words?.add(id, this.deps.now(), entry.job.ask ? null : text);
    entry.take(text);
    return true;
  }

  /** How words for the job `id` were heard. A job that is gone needs it no more. */
  heard({ id, ...how }: MoonwalkHeard): void { this.entries.get(id)?.story.heard(how); }

  /** The person has read how their job ended. */
  clear(): void {
    if (this.dropEnded()) this.emitNow();
  }

  private dropEnded(): boolean {
    const ended = [...this.entries].filter(([, { job }]) => job.end);
    for (const [id] of ended) this.entries.delete(id);
    return ended.length > 0;
  }

  /** At most one event in MOON_STEP_EVERY_MS: now, or once at the end of it with the latest step. */
  private schedule(): void {
    const wait = this.lastEmit + MOON_STEP_EVERY_MS - this.deps.now();
    if (wait <= 0) this.emitNow();
    else this.trailing ??= this.timers.set(() => { this.trailing = undefined; this.emitNow(); }, wait);
  }

  private emitNow(): void {
    if (this.trailing !== undefined) { this.timers.clear(this.trailing); this.trailing = undefined; }
    this.lastEmit = this.deps.now();
    this.at = Math.max(this.at + 1, this.lastEmit); // two events of one millisecond keep their order in the app
    try { this.deps.emit(this.state()); } catch { /* nobody listens */ }
  }
}

const SILENT: Pick<Logger, 'info'> = { info: () => {} };
const lists = new WeakMap<object, MoonLive>();

/** The one list of this runtime. */
export function moonLiveOf(services: Pick<RuntimeServices, 'bus' | 'clock'> & Partial<RuntimeServices>): MoonLive {
  let live = lists.get(services);
  if (!live) {
    const { log, paths, secrets } = services;
    live = new MoonLive({
      now: () => services.clock.now(), emit: (state) => services.bus.emit('moonwalk.state', state), log, at: () => ranOn(services),
      ...(log && paths && secrets ? { words: new MoonWordsRecord({ log, paths, secrets }) } : {}),
    });
    lists.set(services, live);
  }
  return live;
}
