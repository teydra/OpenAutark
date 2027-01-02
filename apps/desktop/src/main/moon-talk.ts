// One Moonwalk session on the PC: the first words start the job, what the person adds goes into it while it runs, and after its
// answer the next words are the next job, which knows what they asked before. The phone's bubble does the same (MoonTalk.java).
// Owns: which words go where, and the session's answers. Never: hears (moon-ear.ts), draws (moon-page.ts).
import { orderOf, sessionOrder, type MoonwalkEndKind, type MoonwalkHeard, type MoonwalkJob, type MoonwalkState } from '../shared/model/moonwalk.ts';
import type { MoonHow } from './moon-ear.ts';

export interface MoonTurn { id: string; order: string; text: string; kind: MoonwalkEndKind }

export interface MoonTalkDeps {
  start(job: string): Promise<MoonwalkState>;
  say(id: string, words: string): Promise<MoonwalkState>;
  stop(id: string): Promise<MoonwalkState>;
  /** For the job's log: how the words it took were heard. */
  heard?(told: MoonwalkHeard): void;
  changed(): void;
  /** A job came to its end; `mine`: it began in this session. */
  ended(turn: MoonTurn, mine: boolean): void;
  /** A job that began in this session asks the person something and waits: once per question. */
  asks(): void;
  /** "Stop", and nothing runs: they are done here. */
  over(): void;
  later(then: () => void, ms: number): void;
  now(): number;
}

export interface MoonTalkView {
  job?: MoonwalkJob;
  /** The person's words of the turn that is on. */
  order: string;
  turns: MoonTurn[];
  problem?: string;
  /** Words that did not get through; each time a new number. */
  back?: { n: number; words: string };
}

const GONE = 'The job ended with a restart of Autark. Say what to do next.';
/** Alone they are no job. The runtime knows the same words (browser/moon-live.ts). */
const STOP = /^(?:stop+|halt|stop it|hör auf|aufhören|abbrechen|cancel)[\s\p{P}]*$/iu;
/** After so long without a job the next words begin a new session. */
const SESSION_MS = 15 * 60_000;
const MAX_TURNS = 12, TRIES = 5, AGAIN_MS = 400;
/** A job may hold 4000 characters, and the earlier orders come along with it. */
const WORDS_MAX = 3200;

export function moonTalk(deps: MoonTalkDeps) {
  let at = -1, lastAt = 0, tries = 0, lost = 0;
  let job: MoonwalkJob | undefined;
  let turn = '', problem: string | undefined, back: MoonTalkView['back'];
  let turns: MoonTurn[] = [];
  let waiting: string[] = []; // heard and not yet on their way
  let how: { told: MoonHow; at: number } | undefined; // the newest of them: when their speech was over
  let asking = false, starting = false, stopping = false;
  const mine = new Set<string>();
  const running = (): boolean => !!job && !job.end;
  const idle = (): boolean => !running() && !asking && !waiting.length;
  const fresh = () => { if (deps.now() - lastAt > SESSION_MS) turns = []; };

  const halt = (id: string) => { void deps.stop(id).then(state, (error) => { problem = text(error); deps.changed(); }); };

  /** `begun`: its job was started for this session ("Hey Autark, Moonwalk, …"). */
  function state(next: MoonwalkState, begun = false): void {
    if (next.at < at) return;
    at = next.at;
    const own = next.jobs.filter((one) => !one.agentId && !one.device); // a phone's own job is spoken to on that phone
    const now = own.find((one) => !one.end) ?? own.find((one) => one.id === job?.id) ?? own[0];
    if (!now && running()) problem = GONE;
    if (now && now.id !== job?.id) {
      if (starting) mine.add(now.id);
      else turn = orderOf(now); // begun in the browser's own panel or by "Hey Autark"
    }
    if (now?.step !== job?.step) problem = now ? undefined : problem;
    const asked = job?.id === now?.id ? job?.ask?.text : undefined;
    job = now;
    if (begun && running()) mine.add(job!.id);
    if (job && !job.end) {
      starting = false;
      if (stopping) { stopping = false; halt(job.id); }
    } else if (job?.end && !turns.some((one) => one.id === job!.id)) {
      fresh();
      lastAt = deps.now();
      const done: MoonTurn = { id: job.id, order: turn || orderOf(job), text: job.end.text, kind: job.end.kind };
      turns = [...turns, done].slice(-MAX_TURNS);
      turn = waiting.join(' '); // said into its last moment: the next job
      stopping = false;
      deps.ended(done, mine.delete(job.id));
    }
    deps.changed();
    if (running() && job!.ask && job!.ask.text !== asked && mine.has(job!.id)) deps.asks();
    pump();
  }

  function pump(): void {
    if (asking || !waiting.length) return;
    const sent = waiting, words = sent.join(' ').slice(0, WORDS_MAX);
    const came = how;
    waiting = [];
    how = undefined;
    asking = true;
    const into = running(), id = job?.id;
    if (!into) { starting = true; fresh(); }
    (into ? deps.say(job!.id, words) : deps.start(sessionOrder(turns.map((one) => one.order), words))).then((next) => {
      asking = false;
      tries = 0;
      state(next);
      const took = into ? id : job?.id;
      if (came && took) deps.heard?.({ id: took, ...came.told, ago: Math.round(Math.max(0, deps.now() - came.at)) });
      starting = stopping = false;
      pump();
    }, (error) => {
      asking = starting = false;
      if (stopping) { stopping = false; turn = ''; waiting = []; }
      // A job is still beginning or just ending: the words wait a moment and go then, into it or as the next one.
      else if ((error as { code?: unknown }).code === 'conflict' && ++tries <= TRIES) {
        waiting = [...sent, ...waiting];
        how ??= came;
        if (!running()) turn = waiting.join(' ');
        asking = true;
        deps.later(() => { asking = false; pump(); }, AGAIN_MS);
        return;
      } else {
        tries = 0;
        problem = text(error);
        back = { n: ++lost, words: [...sent, ...waiting].join(' ') };
        waiting = [];
        if (!running()) turn = '';
      }
      deps.changed();
    });
  }

  function stop(): void {
    waiting = [];
    if (running()) halt(job!.id);
    else if (starting) stopping = true; // it has no id yet: as soon as it has
  }

  return {
    state, stop,
    running: () => running() || starting,
    /** A finished part, spoken or typed. */
    words(said: string, told?: MoonHow): void {
      const words = said.replace(/[\s\p{Cc}]+/gu, ' ').trim();
      if (!words) return;
      if (STOP.test(words)) {
        if (idle()) deps.over();
        else stop();
        return;
      }
      if (idle()) turn = '';
      turn = `${turn} ${words}`.trim();
      problem = back = undefined;
      waiting.push(words);
      how = told && { told, at: deps.now() - (told.firm ?? 0) };
      deps.changed();
      pump();
    },
    /** A new session: what was asked before counts no more. */
    fresh(): void { if (!running()) { turns = []; deps.changed(); } },
    view: (): MoonTalkView => ({ job, order: running() || !idle() ? turn : '', turns, problem, back }),
  };
}

const text = (error: unknown): string => {
  const said = error instanceof Error ? error.message : '';
  return /^Unknown method/.test(said) ? 'Update Autark on your PC to use Moonwalk.' : said || 'Try again.';
};
