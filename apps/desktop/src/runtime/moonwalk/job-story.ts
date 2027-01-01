// The story of one Moonwalk job in the log, so that whoever reads it later understands the job without asking the person:
// when their words were firm, who pressed, what was refused, and why it ended. Every line carries the job's short id.
// Owns: the lines 'moonwalk start', 'heard' and 'end', and what is counted over the whole job (a job can run on for words that
// came late). Never: a word of the person, the screen or the answer: only names, numbers and codes. The words lie apart (moon-words.ts).

import { WorkforceError } from '../../shared/errors.ts';
import type { MoonwalkEnd, MoonwalkHeard } from '../../shared/model/moonwalk.ts';
import type { Logger, RuntimeServices } from '../contracts.ts';
import type { MoonNote } from './job-page.ts';
import { MoonRefused } from './job-refused.ts';
import type { MoonResult } from './job-result.ts';

type Log = Pick<Logger, 'info'>;

/** What stands on every line of a job and beside its words. */
export const shortId = (id: string): string => id.slice(0, 8);

/** An error as a code: its message may hold anything. */
export const errorCode = (error: unknown): string => (error instanceof MoonRefused ? 'refused' : error instanceof WorkforceError ? error.code : 'error');

/** What a developer needs of an error that ended a job, without its message: the code, and the line of ours it came from. */
export function errorSpot(error: unknown): { code: string; at?: string } {
  const at = error instanceof Error ? /\n\s+at [^\n]*?([\w.-]+\.[cm]?[jt]s:\d+)/.exec(error.stack ?? '')?.[1] : undefined;
  return { code: errorCode(error), ...(at ? { at } : {}) };
}

/** The machine whose runtime does the work, and keeps this log: the phone by itself (its own runtime) or a PC, also for a job on a phone's screen. */
export interface RanOn { ran: 'phone' | 'pc'; device?: string }

export function ranOn(services: Partial<Pick<RuntimeServices, 'devices' | 'host' | 'phones'>>): RanOn {
  const { devices, host, phones } = services;
  try {
    const self = devices?.self();
    const inPhone = self?.caps.onPhone !== undefined || (!!host?.noScreen && !!phones?.here?.().app.length);
    return { ran: inPhone ? 'phone' : 'pc', ...(self?.name ? { device: self.name } : {}) };
  } catch { return { ran: 'pc' }; } // a runtime that does not know itself yet
}

/** What has to hold before a job begins. What does not leaves one line, else a try that "did nothing" could not be found later. */
export function mayStart<T>(services: RuntimeServices, on: StoryStart['on'], holds: () => T): T {
  try { return holds(); } catch (error) {
    services.log.info('moonwalk not started', { on, who: 'person', ...ranOn(services), ...errorSpot(error) });
    throw error;
  }
}

export interface StoryStart { id: string; who: 'person' | 'agent'; on: 'phone' | 'pc' | 'browser'; at?: RanOn; now: () => number }

export class MoonStory {
  /** The log with the job's id on every line. */
  readonly log: Log;
  /** Answers so far, counted on when the job runs on (job-times.ts). */
  readonly steps = { count: 0 };
  private readonly start: StoryStart;
  private readonly from: number;
  /** When the person had said the words this job began with. */
  private spoken: number | undefined;
  private first: number | undefined;
  private refused = 0;
  private dollars = 0;
  private why: string | undefined;
  private kind: MoonResult['end'] | undefined;
  private readonly presses: Record<string, number> = {};

  constructor(log: Log, start: StoryStart) {
    const job = shortId(start.id);
    this.log = { info: (message, data) => { log.info(message, { job, ...data }); } };
    this.start = start;
    this.from = start.now();
    this.log.info('moonwalk start', { on: start.on, who: start.who, ...start.at });
  }

  /** How the words came, told by the phone or the window that heard them, right after they went to the job. */
  heard({ way, read, firm, late, ago }: Omit<MoonwalkHeard, 'id'>): void {
    const spoken = ago === undefined ? undefined : this.start.now() - ago;
    const begun = this.spoken === undefined && this.first === undefined;
    if (begun) this.spoken = spoken;
    this.log.info('moonwalk heard', {
      way, ...(read ? { read } : {}), ...(firm === undefined ? {} : { firm }), ...(late === undefined ? {} : { late }),
      ...(begun ? (spoken === undefined ? {} : { start: Math.max(0, this.from - spoken) }) : { more: true }),
    });
  }

  /** Each note of the running job (job-state.ts `log`). */
  note(note: MoonNote): void {
    if (typeof note.line !== 'string' || typeof note.ms !== 'number') return;
    if (note.why) { this.refused += 1; return; }
    this.first ??= this.start.now() - note.ms;
    const model = String(note.model ?? 'unknown');
    this.presses[model] = (this.presses[model] ?? 0) + 1;
  }

  worked(result: MoonResult, dollars: number): void {
    this.kind = result.end;
    this.why = result.code ?? result.end;
    this.dollars += dollars;
  }

  broke(error: unknown): void {
    this.why = errorCode(error);
    this.kind = this.why === 'cancelled' ? 'stopped' : 'broke';
  }

  /** `stopped`: the person's stop. */
  end(end: MoonwalkEnd | undefined, stopped: boolean): void {
    const { now, on } = this.start;
    const kind = stopped ? 'stopped' : end?.kind ?? (this.kind === 'broke' ? 'failed' : this.kind) ?? 'failed';
    this.log.info('moonwalk end', {
      on, end: kind, why: end?.yours ? 'person_took_over' : stopped || (kind === 'stopped' && this.kind === 'broke') ? 'person_stopped' : this.why ?? 'before_work',
      ms: now() - this.from,
      ...(this.first === undefined ? {} : { firstPress: this.first - this.from, ...(this.spoken === undefined ? {} : { fromSpeech: this.first - this.spoken }) }),
      steps: this.steps.count, presses: { ...this.presses }, ...(this.refused ? { refused: this.refused } : {}),
      ...(this.dollars > 0 ? { dollars: Math.round(this.dollars * 1e5) / 1e5 } : {}),
    });
  }
}
