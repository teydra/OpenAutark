// Dictation with nothing but a Claude plan: the real Claude Code, hidden, listens to this PC's microphone with its own voice
// mode and its own sign-in, and its words come back here. A dictation costs no message; no model ever gets to see it.
// One take at a time. The program stays ready for a few minutes, so the next take starts at once, then it is ended.
// Owns: the takes (start, stop, cancel), how long the program is kept, one plain error for each way it can fail.
// Never: gives a part of what was said as if it were all, reads or copies a sign-in, or writes down what a person said.

import { toErrorData, WorkforceError } from '../../../shared/errors.ts';
import { HiddenClaude, TIMES, type ClaudeEarDeps, type Times } from './hidden.ts';
import { ClaudeEarError } from './look.ts';
import { voiceLanguage } from './start.ts';
import { clear, hear, hush, listen } from './take.ts';

export { ClaudeEarError, type EarReason } from './look.ts';
export type { ClaudeEarDeps, Times as ClaudeEarTimes } from './hidden.ts';

export interface EarStart {
  take: string;
  /** The Claude login's own config folder. */
  home: string;
  /** BCP 47; one that Claude Code does not know is left out. */
  language?: string;
}

const ended = () => new WorkforceError('cancelled', 'This dictation has ended.');

/** A promise with its two ends; nobody has to wait for it. */
class Answer<T> {
  readonly promise: Promise<T>;
  resolve!: (value: T) => void;
  reject!: (error: unknown) => void;

  constructor() {
    this.promise = new Promise<T>((resolve, reject) => { this.resolve = resolve; this.reject = reject; });
    this.promise.catch(() => undefined);
  }
}

class Take {
  readonly id: string;
  readonly listening = new Answer<void>();
  readonly words = new Answer<string>();
  /** start() has resolved. */
  listens = false;
  /** stop() was called. */
  asked = false;
  private readonly aborter = new AbortController();

  constructor(id: string) { this.id = id; }

  get signal(): AbortSignal { return this.aborter.signal; }

  /** Both answers tell `error`, unless they were given already. */
  abort(error: Error): void {
    this.aborter.abort(error);
    this.listening.reject(error);
    this.words.reject(error);
  }
}

/** Like `work`, but over at once when the signal says so. */
function orAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason as Error);
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

export class ClaudeEar {
  private readonly deps: ClaudeEarDeps;
  private readonly times: Times;
  private program?: HiddenClaude;
  private take?: Take;
  /** Every earlier take has let go of the program. */
  private free: Promise<unknown> = Promise.resolve();
  private warm?: ReturnType<typeof setTimeout>;

  constructor(deps: ClaudeEarDeps) {
    this.deps = deps;
    this.times = { ...TIMES, ...deps.times };
  }

  /** Resolves once Claude Code shows that it listens, and rejects after 15 s at the latest. Ends a take that still runs. */
  async start(input: EarStart): Promise<void> {
    this.take?.abort(ended());
    const take = new Take(input.take);
    this.take = take;
    clearTimeout(this.warm);
    this.free = Promise.all([this.free, this.run(take, input, this.free)]);
    const late = setTimeout(() => take.abort(new ClaudeEarError('silent', 'Claude Code did not start listening in time. Try again.')), this.times.start);
    try { await take.listening.promise; } catch (error) {
      if (this.take === take) this.take = undefined;
      throw error;
    } finally { clearTimeout(late); }
  }

  /** Stops and gives all the words; '' when it heard none. Rejects when some may be missing. */
  async stop(id: string): Promise<string> {
    const take = this.take;
    if (take?.id !== id) throw ended();
    // what was said before it listened, it did not hear
    if (!take.listens) take.abort(new ClaudeEarError('silent', 'Claude Code was not listening yet. Try again.'));
    take.asked = true;
    this.program?.changed();
    try { return await take.words.promise; } finally { if (this.take === take) this.take = undefined; }
  }

  /** Throws the words away. */
  cancel(id: string): void {
    if (this.take?.id !== id) return;
    this.take.abort(ended());
    this.take = undefined;
  }

  /** Nothing of it keeps running. A later start begins anew. */
  async close(): Promise<void> {
    this.take?.abort(ended());
    this.take = undefined;
    clearTimeout(this.warm);
    await this.program?.end();
    await this.free;
  }

  private async run(take: Take, input: EarStart, before: Promise<unknown>): Promise<void> {
    let program: HiddenClaude | undefined;
    try {
      await orAborted(before, take.signal); // the earlier take closes the microphone first
      program = await this.ready(input, take.signal);
      await listen(program, take.signal, 'silent');
      take.listens = true;
      take.listening.resolve();
      take.words.resolve(await hear(program, () => take.asked, take.signal));
      // its words are given; a line that does not get empty would take no Space, so the next take gets a new program
      if (!(await clear(program).catch(() => false))) await program.end();
    } catch (error) {
      const known = error instanceof WorkforceError;
      if (!known) this.deps.log?.warn('the hidden Claude Code could not be started', { code: toErrorData(error).code });
      else if (error instanceof ClaudeEarError) this.deps.log?.info?.('Claude Code gave no words', { reason: error.reason, listened: take.listens });
      const thrownAway = take.signal.aborted;
      take.abort(known ? error : new ClaudeEarError('program', 'Claude Code could not be started.'));
      // thrown away: it can serve the next take. After an error of its own a fresh start is the better one
      if (thrownAway) { if (program) await hush(program); } else await program?.end();
    } finally {
      if (program) program.heard.length = 0;
      this.keepReady();
    }
  }

  /** The program for this login and language at its input line: the one kept ready, or a new one. */
  private async ready(input: EarStart, signal: AbortSignal): Promise<HiddenClaude> {
    const language = voiceLanguage(input.language);
    const key = JSON.stringify([input.home, language ?? '']);
    if (this.program && (this.program.ended || this.program.key !== key)) await this.program.end();
    signal.throwIfAborted();
    if (!this.program || this.program.ended) this.program = new HiddenClaude(this.deps, key, input.home, language);
    const program = this.program;
    await orAborted(program.open(), signal); // aborted: it goes on opening, for the next take
    return program;
  }

  private keepReady(): void {
    const { program } = this;
    clearTimeout(this.warm);
    if (!program || program.ended) return;
    this.warm = setTimeout(() => { void program.end(); }, this.times.warm);
    this.warm.unref();
  }
}
