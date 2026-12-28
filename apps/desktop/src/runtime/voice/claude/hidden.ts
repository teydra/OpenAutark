// One hidden Claude Code: started in a terminal nobody sees, led past its first questions to its input line, ended again.
// It runs in an empty folder of ours. That folder keeps its path from start to start (it is emptied, and removed at the
// end): Claude Code asks once per path whether the folder is trusted, which takes about five seconds, and keeps every path
// it saw in the login's own state.
// Owns: the process, its keys and screen, the prompts its hook handed over, its folder. One at a time per tempDir.
// Never: records on its own (only a key press does, voice/claude/take.ts), logs or passes on what stands on the screen.

import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { ExecutableFinder } from '../../accounts/executables.ts';
import type { Lease, Supervisor } from '../../system/supervisor.ts';
import { endsWithUs, insideTerminal } from './guard.ts';
import { openHook, type HeardHook } from './hook.ts';
import { ClaudeEarError, lookAt, trustMarked, type Look } from './look.ts';
import { Screen } from './screen.ts';
import { COLS, ROWS, earArgs, earEnv, earSettings, inTerminal, type Program } from './start.ts';

/** All in milliseconds; tests shorten them. */
export interface Times {
  /** start() answers within this. */
  start: number;
  /** From the program's start to its input line. */
  open: number;
  /** The trust question takes no key right after it appears. */
  calm: number;
  /** A marked answer has to stay marked this long before Enter. */
  sure: number;
  /** How long a screen has to stay as it is to count. */
  settle: number;
  /** From the tap to the sign that it records. */
  listen: number;
  /** From the end of a recording to its words. */
  words: number;
  /** Words in the input line that no longer change are sent with Enter. */
  still: number;
  /** From a prompt that was blocked to its text standing in the input line again. */
  back: number;
  /** Words this fresh when it stopped by itself: somebody was still speaking. */
  talking: number;
  /** Words this soon after it listens again: somebody spoke before it did. */
  early: number;
  /** One recording; Claude Code itself ends it after ten minutes. */
  round: number;
  /** Nobody said anything for this long: the take is given up, so no microphone stays open. */
  silence: number;
  /** Kept ready for the next take. */
  warm: number;
  /** To leave by itself before it is ended. */
  leave: number;
}

export const TIMES: Times = {
  start: 15_000, open: 40_000, calm: 2500, sure: 1500, settle: 400, listen: 5000, words: 8000, still: 700, back: 2500, talking: 3000, early: 1000,
  round: 11 * 60_000, silence: 5 * 60_000, warm: 3 * 60_000, leave: 1500,
};

export interface ClaudeEarDeps {
  supervisor: Supervisor;
  executables: Pick<ExecutableFinder, 'find'>;
  /** One ear per folder: it keeps its own folder `claude-ear` in there. */
  tempDir: string;
  log?: { warn(message: string, data?: Record<string, unknown>): void; info?(message: string, data?: Record<string, unknown>): void };
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  times?: Partial<Times>;
  /** Tests start their stand-in without a terminal. */
  terminal?: (program: Program, platform: NodeJS.Platform, env: NodeJS.ProcessEnv) => Program;
}

const DOWN = '\x1b[B';
const ESC = '\x1b';
const ENTER = '\r';
const CTRL_C = '\x03';

export class HiddenClaude {
  /** Login and language: another of either needs another start. */
  readonly key: string;
  readonly times: Times;
  /** The prompts it handed over, oldest first. */
  readonly heard: string[] = [];
  /** It is ending or gone. */
  ended = false;
  /** A key that may have opened the microphone was pressed and its recording is not over yet. */
  tapped = false;
  /** A prompt was handed over: Claude Code puts the text of a blocked one back into its input line. */
  leftover = false;
  private readonly deps: ClaudeEarDeps;
  private readonly home: string;
  private readonly language?: string;
  private readonly root: string;
  private readonly screen = new Screen(COLS, ROWS);
  private readonly watchers = new Set<() => void>();
  private lease?: Lease;
  /** Ends the program when the app is gone. */
  private guard?: Lease;
  private hook?: HeardHook;
  private died = false;
  private opening?: Promise<void>;
  private ending?: Promise<void>;

  constructor(deps: ClaudeEarDeps, key: string, home: string, language?: string) {
    this.deps = deps;
    this.key = key;
    this.home = home;
    this.language = language;
    this.times = { ...TIMES, ...deps.times };
    this.root = path.join(deps.tempDir, 'claude-ear');
  }

  look(): Look { return lookAt(this.screen); }

  press(keys: string): void {
    const input = this.lease?.child.stdin;
    if (input && !input.destroyed && input.writable) input.write(keys);
  }

  /** Something a wait may look for has changed. */
  changed(): void { for (const check of [...this.watchers]) check(); }

  /** What `find` finds as soon as it does; undefined after `ms`. Rejects when the program ended or the signal says so. */
  until<T>(find: () => T | undefined, ms: number, signal?: AbortSignal): Promise<T | undefined> {
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = (tell: () => void) => {
        clearTimeout(timer);
        this.watchers.delete(check);
        signal?.removeEventListener('abort', check);
        tell();
      };
      const check = () => {
        if (signal?.aborted) return done(() => reject(signal.reason as Error));
        if (this.ended) return done(() => reject(new ClaudeEarError('stopped')));
        const found = find();
        if (found !== undefined) done(() => resolve(found));
      };
      timer = setTimeout(() => done(() => resolve(undefined)), ms);
      this.watchers.add(check);
      signal?.addEventListener('abort', check, { once: true });
      check();
    });
  }

  async rest(ms: number, signal?: AbortSignal): Promise<void> { await this.until(() => undefined, ms, signal); }

  /** Resolves at the input line; the same start for everybody who asks. A start that fails leaves nothing running. */
  open(): Promise<void> {
    this.opening ??= this.begin().catch((error: unknown) => {
      const failed = this.died ? new ClaudeEarError('program', 'Claude Code closed again right after its start.') : error;
      void this.end();
      throw failed;
    });
    return this.opening;
  }

  /** Ends it and removes its folder, also while it is still starting. */
  end(): Promise<void> {
    this.ending ??= this.finish();
    return this.ending;
  }

  private async begin(): Promise<void> {
    const exe = await this.deps.executables.find('claude');
    if (!exe) throw new ClaudeEarError('program');
    // only whether the login's folder is there; what lies in it is the program's own
    if (!(await stat(this.home).catch(() => undefined))?.isDirectory()) throw new ClaudeEarError('login');
    const work = path.join(this.root, 'work');
    await this.removeFolder(); // what a crash left
    await mkdir(work, { recursive: true, mode: 0o700 });
    this.hook = await openHook((prompt) => { this.heard.push(prompt); this.leftover = true; this.changed(); });
    const settings = path.join(this.root, 'settings.json');
    await writeFile(settings, JSON.stringify(earSettings(this.hook.url, this.language)), { mode: 0o600 });
    if (this.ended) throw new ClaudeEarError('stopped');
    const platform = this.deps.platform ?? process.platform;
    const env = earEnv(this.deps.env ?? process.env, platform, this.home);
    const command = (this.deps.terminal ?? inTerminal)({ command: exe.command, args: [...exe.prefixArgs, ...earArgs(settings)] }, platform, env);
    this.watch(this.deps.supervisor.spawn({ ...command, owner: 'claude-ear', kind: 'light', cwd: work, env }));
    // both before any microphone opens
    await Promise.all([this.passQuestions(), this.standGuard(platform, env)]);
  }

  private async standGuard(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Promise<void> {
    const pid = this.lease?.child.pid;
    if (!pid) return;
    // killed on Windows, the terminal would leave the program inside it running; elsewhere the program ends with its terminal
    const pids = platform === 'win32' && !this.deps.terminal ? await insideTerminal(pid) : [pid];
    if (this.ended) return;
    const child = pids.length ? (this.guard = this.deps.supervisor.spawn({ ...endsWithUs(pids, platform, env), owner: 'claude-ear', kind: 'light', env, stdio: ['pipe', 'pipe', 'ignore'] })).child : undefined;
    child?.stdin?.on('error', () => undefined);
    const stands = child && await new Promise<boolean>((resolve) => { // before its word nobody waits yet
      child.stdout?.once('data', () => resolve(true));
      child.once('exit', () => resolve(false));
      child.once('error', () => resolve(false));
    });
    if (!stands && !this.ended) this.deps.log?.warn('the hidden Claude Code has no guard: it would outlive a crash of the app');
  }

  private watch(lease: Lease): void {
    this.lease = lease;
    const text = new StringDecoder('utf8');
    lease.child.stdout?.on('data', (chunk: Buffer) => { this.screen.feed(text.write(chunk)); this.changed(); });
    lease.child.stderr?.resume();
    for (const pipe of [lease.child.stdin, lease.child.stdout, lease.child.stderr]) pipe?.on('error', () => undefined);
    void lease.exited.then(() => {
      if (!this.ended) this.died = true;
      void this.end();
    });
  }

  private async passQuestions(): Promise<void> {
    const end = Date.now() + this.times.open;
    for (let others = 0; ;) {
      const seen = await this.until(() => {
        const look = this.look();
        return look.question ?? (look.input === undefined ? undefined : 'ready');
      }, Math.max(0, end - Date.now()));
      if (seen === 'login') throw new ClaudeEarError('login');
      if (seen === 'setup') throw new ClaudeEarError('program', 'Claude Code first asks how it should be set up. Open it once with this login, then try again.');
      if (!seen || (seen === 'question' && ++others > 4)) throw new ClaudeEarError('program', 'Claude Code did not get ready in time. Try again.');
      if (seen === 'trust') { await this.trustOwnFolder(); continue; }
      await this.rest(this.times.settle); // a question can still come over the input line, and a screen is painted in pieces
      const now = this.look();
      if (seen === 'ready' && now.input !== undefined) return;
      if (now.question !== 'question') continue;
      this.press(ESC); // closes it unanswered: no setting of the login changes
      await this.until(() => (this.look().question === 'question' ? undefined : true), this.times.listen);
    }
  }

  /** The folder is ours and empty. "No, exit" is marked first, and keys that come too fast jump back to it. */
  private async trustOwnFolder(): Promise<void> {
    await this.rest(this.times.calm);
    if (this.look().question !== 'trust') return;
    if (!trustMarked(this.screen)) this.press(DOWN);
    if (!(await this.until(() => trustMarked(this.screen) || undefined, this.times.listen))) return;
    await this.rest(this.times.sure);
    if (!trustMarked(this.screen)) return;
    this.press(ENTER);
    await this.until(() => (this.look().question === 'trust' ? undefined : true), this.times.listen);
  }

  private async finish(): Promise<void> {
    this.ended = true;
    this.changed();
    if (this.lease && !this.died) {
      this.press(CTRL_C);
      await new Promise((resolve) => { setTimeout(resolve, Math.min(300, this.times.leave)); });
      this.press(CTRL_C);
      await this.lease.releaseAfter(this.times.leave);
    }
    await this.opening?.catch(() => undefined);
    await this.guard?.release();
    await this.hook?.close();
    await this.removeFolder();
  }

  /** Windows keeps the folder of a program that just ended busy for a moment. */
  private async removeFolder(): Promise<void> {
    await rm(this.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
      .catch((error: unknown) => this.deps.log?.warn("the hidden Claude Code's folder could not be removed", { code: (error as NodeJS.ErrnoException).code }));
  }
}
