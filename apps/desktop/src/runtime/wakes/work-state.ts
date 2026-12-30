// 23.12.2026 (12.1.3): <data>/work-state.json – is agent work open on this device, and when is the next task time or wake due
// (the shape: shared/model/launch.ts; who reads it: shared/model/company-need.ts, for the helper beside the closed app).
// The clock's first report writes it from the database; after that every change does: new open work at once, the rest
// bundled for a moment. So a kill at any time leaves a true word behind. A stop writes the word twice: before it cuts a turn, and
// once nothing from outside can arrive any more (last), because a line that comes in between is work for the next start too.
// Owns: that file and what counts as open work (openWork, workOf). Never: polls, starts or stops work, or throws into the runtime.

import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { WORK_STATE_FILE, type WorkState } from '../../shared/model/launch.ts';
import { restsNow } from '../../shared/model/org.ts';
import { isPaused } from '../../shared/model/tasks.ts';
import type { EventName } from '../../shared/api/events.ts';
import { workStopOf } from '../agents/work-stop.ts';
import type { RuntimeServices } from '../contracts.ts';
import { commOnlyHere } from '../devices/comm-only.ts';
import { removedHere } from '../devices/removed-here.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import { cutAgents } from '../runs/journal.ts';
import { commandWord } from '../splits/commands.ts';
import { quietAt, stays } from '../splits/stays.ts';
import { SplitRepo } from '../store/splits.ts';
import { backgroundAgents } from '../tools/builtin/background.ts';

type Word = Pick<WorkState, 'open' | 'next' | 'removed' | 'filesAt'>;
type Held = ReturnType<NonNullable<RuntimeServices['dispatcher']['heldWork']>>;

/** The file's word from the facts – the one place for a rule about this device. */
export function workOf(facts: { removed: boolean; agentsOff: boolean; busy: boolean; next: number | null }): Word {
  if (facts.removed) return { open: false, next: null, removed: true }; // taken out of the company: its folder stays, but nothing starts it here
  if (facts.agentsOff) return { open: false, next: facts.next }; // the time stays: it can be a person's reminder
  return { open: facts.busy, next: facts.next };
}

/**
 * What the next start would go on with at once (`busy`): a turn that runs or was cut off, a due wake or a queued part the
 * dispatcher would start here, a background command or cloud job whose end its agent waits for, a task gone silent whose owner
 * the quiet pass still has to remind (`silent`: it looks at every open task, so it is asked last and never in a burst). Due work
 * that waits for a usage limit is due when the limit ends (`until`); what only the person can free is not open. Nor is a part
 * that stays in a chat or task and rests there (splits/stays.ts): it goes on with the next line, note or word of its command.
 */
function openWork(s: RuntimeServices, heldWork: (agentId: string) => Held, silent: boolean): { busy: boolean; until?: number } {
  const now = s.clock.now();
  const works = (agentId: string): boolean => { // as the dispatcher's pump decides it
    const agent = s.org.get(agentId);
    return !!agent && !agent.archivedAt && !restsNow(agent) && !homeElsewhere(s, agentId);
  };
  let until: number | undefined;
  let busy = !!s.db.get(`SELECT 1 AS ok FROM runs WHERE status = 'running' LIMIT 1`);
  const waiting = s.db.all<{ agent: string; claimed: number }>(
    'SELECT agent_id AS agent, MAX(claimed_at IS NOT NULL) AS claimed FROM wakes WHERE claimed_at IS NOT NULL OR due_at <= ? GROUP BY agent_id', [now]);
  for (const { agent, claimed } of waiting) {
    if (!works(agent)) continue;
    const held = claimed ? undefined : heldWork(agent);
    if (held?.until !== undefined && held.until > now) until = Math.min(until ?? Infinity, Math.ceil(held.until / 1000) * 1000);
    else if (!held?.paid && !held?.keyRefused) busy = true;
  }
  if (busy) return { busy, until };
  const splits = new SplitRepo(s.db);
  const goesOn = (groupId: string): boolean => {
    const group = splits.getGroup(groupId);
    const task = group?.taskId ? s.tasks.get(group.taskId) : undefined;
    return group?.status === 'running' && !(task && isPaused(task));
  };
  const rests = new Set(stays(s.db).filter((stay) => stay.called === undefined && quietAt(s.db, stay) && !commandWord(s.db, stay.splitId)).map((stay) => stay.splitId));
  busy = cutAgents(s.db).some(works) || backgroundAgents(s.db).some(works)
    || splits.listSplits({ statuses: ['queued', 'running'] }).some((split) => !(split.status === 'queued' && rests.has(split.id)) && works(split.agentId) && goesOn(split.groupId))
    || !!s.cloud?.jobs.open().some((job) => !job.stopping && !s.cloud!.jobs.stands(job) && works(job.agentId)) // one that stands waits for the person
    || (silent && s.ownership?.quietAhead?.(works) === true);
  return { busy, until };
}

/** What can change the word besides the clock's reports (every wake, every due time). */
const EVENTS: readonly EventName[] = ['run.upserted', 'agent.activity', 'split.upserted', 'agent.upserted', 'agent.removed',
  'task.upserted', 'device.upserted', 'numbers.changed', 'work.state', 'cloud.changed'];
const BUNDLE_MS = 1_000;
const RENAME_TRIES = 3;

export class WorkStateFile {
  readonly file: string;
  private readonly s: RuntimeServices;
  private readonly timers: Timers;
  private readonly write: (file: string, text: string) => Promise<void>;
  private offs: Array<() => void> = [];
  private due: number | undefined;
  private timer: unknown;
  private closed = false;
  private written: Word | undefined; // by this process
  private wanted: Word | undefined;
  private running: Promise<void> | undefined;
  /** What the stop's first word said, and which agents' due work was held then: the dispatcher forgets that as it stops. */
  private first: Word | undefined;
  private readonly held = new Map<string, Held>();

  constructor(s: RuntimeServices, dataDir: string, options: { timers?: Timers; write?: (file: string, text: string) => Promise<void> } = {}) {
    this.s = s;
    this.file = path.join(dataDir, WORK_STATE_FILE);
    this.timers = options.timers ?? realTimers;
    this.write = options.write ?? writeWhole;
  }

  /** The clock's report: the earliest due time. The first one, at the runtime's start, writes the file. */
  report(due: number | undefined): void {
    if (this.closed) return;
    this.due = due;
    if (!this.offs.length) this.offs = EVENTS.map((event) => this.s.bus.on(event, () => this.changed()));
    this.changed();
  }

  /** The runtime stops: the word as it is now, before anything is cut. After it only `last` writes. */
  async stop(filesAt?: number): Promise<void> {
    if (!this.closed && this.offs.length) {
      this.held.clear();
      const word = this.word() ?? this.wanted ?? this.written;
      this.save(this.first = word && withFiles(word, filesAt));
    }
    this.closed = true;
    this.timers.clear(this.timer);
    for (const off of this.offs.splice(0)) off();
    await this.flush();
  }

  /**
   * The stop's second word, once nobody can reach this runtime any more and the database is still open: what arrived since the
   * first. It adds to that one and never takes back, because what has ended by now (a turn, a service) can say no more what it
   * had open. `due`: the clock's earliest time now (RuntimeClock.earliest). Without a first word, a start that failed, none.
   */
  async last(due: number | undefined, filesAt?: number): Promise<void> {
    const { first } = this;
    if (!first) return;
    this.due = due;
    const word = this.word();
    if (word?.removed) this.save(word);
    else if (word) { // a time that passed in between is in `word` by itself: as a due wake, or as the task time's next try
      const before = first.next !== null && first.next > this.s.clock.now() ? first.next : Infinity;
      const next = Math.min(before, word.next ?? Infinity);
      // Unlike a cut turn, the file queue still gives its exact last word: even a late arrival or a finished transfer.
      this.save(withFiles({ open: first.open || word.open, next: next === Infinity ? null : next }, filesAt));
    }
    await this.flush();
  }

  /** Resolves once the newest word is on disk, or its write failed. */
  async flush(): Promise<void> {
    while (this.running) await this.running;
  }

  /** The word as it is this moment, not the bundled one on disk (compose/rest-readiness.ts); undefined: it could not be read. */
  now(): Word | undefined { return this.word(); }

  private changed(): void {
    const last = this.wanted ?? this.written;
    if (!last?.open) {
      const word = this.word(!last);
      if (!last || word?.open) this.save(word);
    } // then once more a moment later: the dispatcher can also drop a due wake, which announces nothing
    this.timer ??= this.timers.set(() => { this.timer = undefined; this.save(this.word()); }, BUNDLE_MS);
  }

  private word(silent = true): Word | undefined {
    try {
      const { busy, until } = openWork(this.s, (agentId) => this.heldWork(agentId), silent);
      const next = Math.min(this.due ?? Infinity, until ?? Infinity);
      return workOf({ removed: removedHere(this.s.db) !== undefined, agentsOff: commOnlyHere(this.s.db) || workStopOf(this.s).stopped, busy, next: next === Infinity ? null : Math.round(next) });
    } catch (error) {
      this.s.log.warn('work state not read', { error: String(error) });
      return undefined;
    }
  }

  private heldWork(agentId: string): Held {
    if (this.closed) return this.held.get(agentId);
    const held = this.s.dispatcher.heldWork?.(agentId);
    this.held.set(agentId, held);
    return held;
  }

  private save(word: Word | undefined): void {
    if (!word) return;
    this.wanted = word;
    if (!this.running && !same(word, this.written)) this.running = this.drain();
  }

  private async drain(): Promise<void> {
    try {
      for (let word = this.wanted; word && !same(word, this.written); word = this.wanted) {
        try {
          await this.write(this.file, `${JSON.stringify({ v: 1, at: this.s.clock.now(), ...word } satisfies WorkState)}\n`);
          this.written = word;
        } catch (error) {
          this.s.log.warn('work state not written', { error: String(error) });
          if (this.wanted === word) this.wanted = undefined; // the next change tries again
        }
      }
    } finally {
      this.running = undefined;
    }
  }
}

const withFiles = (word: Word, filesAt?: number): Word =>
  word.removed || filesAt === undefined ? word : { ...word, filesAt };

const same = (a: Word, b: Word | undefined): boolean => a.open === b?.open && a.next === b.next && a.removed === b.removed && a.filesAt === b.filesAt;

/** The whole file or the old one, also after a power cut: a temp file, on the disk before it takes the name (wakes/next-due.ts). */
async function writeWhole(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  try {
    await writeFile(temp, text, { encoding: 'utf8', flush: true });
    for (let attempt = 1; ; attempt++) {
      try {
        await rename(temp, file);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code ?? '';
        if (attempt >= RENAME_TRIES || !['EPERM', 'EBUSY', 'EACCES'].includes(code)) throw error; // a reader holds it for a moment (Windows)
        await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
      }
    }
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}
