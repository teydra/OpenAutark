// A plugin's own code as the runtime holds it: one process (host-main.ts is the other side, protocol.ts what they say),
// started at the first need, watched, started again once after a crash, and ended with everything it started.
// One PluginProcess stands for one version of the plugin's files: after a change the caller stops it and makes a new one.
// The process may run any code, as the person's own programs do; what it may ask of Autark is the open interface with the
// plugin's scope (security/rpc-guard.ts), never more. A crash, an endless loop or a flood of output stays with it.
// Owns: start, ready, asks and their answers, rest, crash, stop. Never: which plugins run and who may use what they offer.

import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClientScope } from '../../../shared/api/protocol.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { Bus } from '../../bus.ts';
import type { RpcConnection } from '../../rpc/connection.ts';
import type { OwnEvents } from '../../rpc/own-events.ts';
import type { Lease, Supervisor } from '../../system/supervisor.ts';
import { pluginEnv } from './env.ts';
import { PluginEars } from './events.ts';
import { PluginLog } from './log.ts';
import { isRecord, Lines, MAX_LINE, parseLine, problemLine, readOffers, readProblem, type AskKind, type FromHost, type Offers, type Problem, type ToHost } from './protocol.ts';

/** 'resting': it ended by itself because nobody used it; the next ask starts it. 'failed': off until its files change. */
export type PluginStatus = 'off' | 'starting' | 'running' | 'resting' | 'failed';
export interface PluginRunState {
  status: PluginStatus;
  pid?: number;
  /** What it offered last; stays while it rests. */
  offers?: Offers;
  /** What went wrong last. With 'running' it goes on all the same. */
  problem?: Problem;
}

export interface PluginTimes {
  /** Unused for this long, it ends by itself when nothing of its own holds it. */
  idleMs: number;
  /** Its function may take this long; after that it counts as ready with what it registered so far. */
  readyMs: number;
  /** Not even that by then: it hangs. */
  startMs: number;
  /** Between the word "stop" and the end. */
  stopMs: number;
  /** A second crash within this leaves it off. */
  crashWindowMs: number;
  /** An ask nobody waits for any more is still answered by a process that is well; no word for this long: it hangs. */
  silentMs: number;
  /** How long an ask may take when the caller names no time. */
  askMs: number;
}
const TIMES: PluginTimes = { idleMs: 5 * 60_000, readyMs: 10_000, startMs: 30_000, stopMs: 2000, crashWindowMs: 10 * 60_000, silentMs: 10_000, askMs: 2 * 60_000 };

export interface PluginProcessDeps {
  supervisor: Pick<Supervisor, 'spawn'>;
  /** RpcServer.attach. */
  attach(connection: RpcConnection, scope: ClientScope): () => void;
  bus: Pick<Bus, 'onAny'>;
  /** Whose own a chat is, for what this process hears (rpc/own-events.ts); a new one for each start. */
  own(): OwnEvents;
  /** <data>/logs/plugins. */
  logDir: string;
  onChange?(state: PluginRunState): void;
  /** Asked before every start, also the one after a rest or a crash; a text says why it stays off. */
  refuse?(): Promise<string | undefined>;
  /** What the person gave it (autark.settings), read before every start; a text says why it stays off. */
  settings?(): Promise<Record<string, unknown> | string>;
  /** Takes the keys out of what it prints and of what its errors say. */
  mask?(text: string): string;
  /** Tests: the program inside the process, and its times. */
  program?: string;
  times?: Partial<PluginTimes>;
}

export interface AskOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Who asks (agentId, chatId …), as the plugin's function gets it beside its input. */
  context?: Record<string, unknown>;
}

/** Events wait for a plugin that is busy; past this much they are left out. */
const MAX_BACKLOG = 4 * 1024 * 1024;
/** After its end, what it said last may still be on the way. */
const LAST_WORDS_MS = 500;
/** Windows took up to 7 s to let go of an ended Autark.exe, and its folder is locked until then (25.12.2026). */
const GONE_MS = 10_000;

interface Waiting { take(result: unknown): void; fail(error: unknown): void }
interface Run {
  lease: Lease;
  mark: string;
  ears: PluginEars;
  asks: Map<number, Waiting>;
  timers: Set<NodeJS.Timeout>;
  ready: boolean;
  over: boolean;
  /** Its error output's last lines: only there Node says that the memory ran out. */
  tail: string;
  missed: boolean;
  hear?: (frame: unknown) => void;
  detach?: () => void;
  stopped?: () => void;
}
interface Opening { promise: Promise<Offers>; resolve(offers: Offers): void; reject(error: Error): void }

/** An ask the process did not take any more because it was just ending by itself. */
const RESTED = Symbol('rested');

let program: string | null | undefined;
/** app/plugin-host.mjs beside this bundle (app.asar.unpacked when packaged), or the source file beside this one; undefined in a build without it. */
export function pluginProgram(): string | undefined {
  if (program === undefined) {
    program = null;
    try {
      const here = path.dirname(fileURLToPath(import.meta.url));
      for (const file of ['plugin-host.mjs', 'host-main.ts']) {
        const at = path.join(here, file).replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
        if (existsSync(at)) { program = at; break; }
      }
    } catch { /* no file URL */ }
  }
  return program ?? undefined;
}

export class PluginProcess {
  readonly id: string;
  readonly dir: string;
  readonly data: string;
  readonly file: string;
  readonly log: PluginLog;
  private readonly deps: PluginProcessDeps;
  private readonly times: PluginTimes;
  private now: PluginRunState = { status: 'off' };
  private run: Run | undefined;
  private opening: Opening | undefined;
  private crashedAt: number | undefined;
  private leaving: Promise<void> = Promise.resolve();
  private stopping: Promise<void> | undefined;
  private asked = 0;

  /** `file` is plugin.ts or plugin.js in `dir`; `data` the folder for its files, which it makes itself. Nothing runs yet. */
  constructor(plugin: { id: string; dir: string; data: string; file: string }, deps: PluginProcessDeps) {
    this.id = plugin.id;
    this.dir = plugin.dir;
    this.data = plugin.data;
    this.file = plugin.file;
    this.deps = deps;
    this.times = { ...TIMES, ...deps.times };
    this.log = new PluginLog(path.join(deps.logDir, `${plugin.id}.log`), undefined, deps.mask);
  }

  get state(): PluginRunState { return this.now; }

  /** Runs it, if it does not run yet, and says what it offers. Fails with a plain error when it stays off. */
  start(): Promise<Offers> {
    if (this.stopping) return Promise.reject(this.offError());
    if (this.now.status === 'failed') return Promise.reject(this.failure());
    if (this.run?.ready) return Promise.resolve(this.now.offers!);
    if (!this.opening) {
      this.opening = opening();
      this.begin();
    }
    return this.opening?.promise ?? Promise.reject(this.failure());
  }

  /** Asks one of its functions, starting it first when it does not run. The error says what went wrong in the plugin's own file. */
  async ask(kind: AskKind, name: string, input: unknown, options: AskOptions = {}): Promise<unknown> {
    for (let again = false; ; again = true) {
      await orGivenUp(this.start(), options.signal);
      const run = this.run;
      if (!run?.ready) continue; // it broke in this very moment: start() says how it stands
      try { return await this.askOnce(run, kind, name, input, options); } catch (error) {
        if (error !== RESTED) throw error;
        if (again) throw new WorkforceError('unavailable', `The plugin "${this.id}" ended before it answered.`);
      }
    }
  }

  /** The end of this object: a word to the plugin, a moment to finish, then the process and all it started. */
  stop(): Promise<void> {
    this.stopping ??= this.end();
    return this.stopping;
  }

  // ---- start ----

  private begin(): void {
    this.set({ status: 'starting' });
    const { refuse, settings } = this.deps;
    if (!refuse && !settings) { this.launch({}); return; }
    // The files are checked last: the ones that start are the ones that were looked at.
    void (async () => {
      const given = await settings?.().catch(() => 'Its settings could not be read.') ?? {};
      const why = typeof given === 'string' ? given : await refuse?.().catch(() => 'Its files could not be checked.');
      if (this.stopping) return;
      if (why !== undefined) this.leave({ message: why }); else this.launch(given as Record<string, unknown>);
    })();
  }

  private launch(settings: Record<string, unknown>): void {
    let lease: Lease;
    try {
      const file = this.deps.program ?? pluginProgram();
      if (!file) throw new Error('this version of Autark cannot run a plugin\'s code');
      lease = this.deps.supervisor.spawn({
        command: process.execPath, args: ['--disable-warning=ExperimentalWarning', file], owner: `plugin:${this.id}`, kind: 'light', cwd: this.dir, env: pluginEnv(),
      });
    } catch (error) {
      this.leave({ message: `It could not be started: ${error instanceof Error ? error.message : String(error)}` });
      return;
    }
    const scope: ClientScope = { kind: 'owner', guest: true, plugin: this.id };
    const run: Run = {
      lease, mark: randomBytes(9).toString('base64url'), asks: new Map(), timers: new Set(), ready: false, over: false, tail: '', missed: false,
      ears: new PluginEars(this.deps.bus, scope, (event, data) => this.event(run, event, data), (text) => this.log.line(text), this.deps.own()),
    };
    this.run = run;
    this.listen(run);
    this.write(run, { plugin: 'start', id: this.id, dir: this.dir, data: this.data, settings, file: this.file, mark: run.mark, idleMs: this.times.idleMs, readyMs: this.times.readyMs });
    run.detach = this.deps.attach({
      send: (frame) => this.reply(run, frame),
      close: () => undefined, // the process ends when its plugin does, not with the server
      onMessage: (listener) => { run.hear = listener; },
      onClose: () => undefined, // detach says it
    }, scope);
    this.later(run, this.times.startMs, () => {
      if (!run.ready) this.broke(run, { message: `It did not get ready within ${Math.round(this.times.startMs / 1000)} seconds. Is there an endless loop, or an await that never ends?`, file: this.file });
    });
  }

  private listen(run: Run): void {
    const { child } = run.lease;
    const said = (text: string): void => this.log.line(text);
    const tooLong = (): void => this.log.line('(a line that was far too long is left out)');
    const out = new Lines((line) => {
      if (!line.startsWith(run.mark)) { said(line); return; }
      const frame = parseLine(line.slice(run.mark.length));
      if (frame) this.take(run, frame);
    }, tooLong);
    const printed = new Lines((line) => { run.tail = `${run.tail}\n${line}`.slice(-4000); said(line); }, tooLong, 64 * 1024);
    child.stdout!.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr!.on('data', (chunk: Buffer) => printed.push(chunk));
    for (const pipe of [child.stdin!, child.stdout!, child.stderr!]) pipe.on('error', () => undefined); // it ended: `exited` says so
    const read = new Promise<void>((resolve) => { child.stdout!.once('close', resolve); });
    void run.lease.exited.then(async (code) => {
      if (!run.over) await Promise.race([read, pause(LAST_WORDS_MS)]);
      out.end();
      printed.end();
      this.ended(run, code);
    });
  }

  // ---- what it says ----

  private take(run: Run, frame: Record<string, unknown>): void {
    if (run.over) return;
    if (frame.plugin === undefined) {
      if (typeof frame.id === 'number' && typeof frame.method === 'string') run.hear?.({ id: frame.id, method: frame.method, params: frame.params });
      return;
    }
    const word = frame as unknown as FromHost;
    switch (word.plugin) {
      case 'ready': {
        const offers = readOffers(word.offers);
        run.ready = true;
        this.set({ status: 'running', offers });
        this.opening?.resolve(offers);
        this.opening = undefined;
        return;
      }
      case 'answer': {
        const waiting = run.asks.get(word.n);
        run.asks.delete(word.n);
        if (!waiting) return;
        if (word.problem === undefined) waiting.take(word.result);
        else {
          const { message, ...place } = readProblem(word.problem, this.deps.mask);
          waiting.fail(new WorkforceError('internal', message, { details: { plugin: this.id, ...place } }));
        }
        return;
      }
      case 'hear': run.ears.hear(Array.isArray(word.events) ? word.events.filter((event) => typeof event === 'string').slice(0, 200) : []); return;
      case 'trouble': this.set({ problem: readProblem(word.problem, this.deps.mask) }); return;
      case 'failed': this.broke(run, readProblem(word.problem, this.deps.mask), word.final === true); return;
      case 'stopped': run.stopped?.();
    }
  }

  private askOnce(run: Run, kind: AskKind, name: string, input: unknown, { signal, timeoutMs = this.times.askMs, context }: AskOptions): Promise<unknown> {
    if (signal?.aborted) return Promise.reject(signal.reason); // it gave up between the start and here
    const n = ++this.asked;
    return new Promise((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const done = (): void => { clearTimeout(timer); if (timer) run.timers.delete(timer); signal?.removeEventListener('abort', aborted); };
      /** The caller goes on at once; the process still has to say a word, or it hangs. */
      const giveUp = (error: unknown): void => {
        done();
        reject(error);
        run.asks.set(n, { take: () => undefined, fail: () => undefined });
        this.write(run, { plugin: 'cancel', n });
        this.later(run, this.times.silentMs, () => { if (run.asks.has(n)) this.broke(run, { message: `It hangs: "${name}" does not end and nothing else gets through. Is there an endless loop?` }); });
      };
      const aborted = (): void => giveUp(signal!.reason);
      run.asks.set(n, { take: (result) => { done(); resolve(result); }, fail: (error) => { done(); reject(error); } });
      if (!this.write(run, { plugin: 'ask', n, kind, name, input, ...(context ? { context } : {}) })) {
        run.asks.delete(n);
        reject(new WorkforceError('bad_request', `What "${name}" of the plugin "${this.id}" was to get is too big (${MAX_LINE / 1024 / 1024} MB at most).`));
        return;
      }
      timer = this.later(run, timeoutMs, () => giveUp(new WorkforceError('timeout', `"${name}" of the plugin "${this.id}" took longer than ${Math.round(timeoutMs / 1000)} seconds.`)));
      signal?.addEventListener('abort', aborted, { once: true });
    });
  }

  // ---- what it hears ----

  private reply(run: Run, frame: unknown): void {
    if (run.over || !isRecord(frame) || typeof frame.id !== 'number') return; // events come from its own ears (events.ts)
    if (this.write(run, frame)) return;
    this.write(run, { id: frame.id, error: { code: 'bad_request', message: `The answer is too big for a plugin (${MAX_LINE / 1024 / 1024} MB at most). Ask for less at once.` } });
  }

  private event(run: Run, event: string, data: unknown): void {
    if (run.over) return;
    if (run.lease.child.stdin!.writableLength > MAX_BACKLOG) {
      if (!run.missed) this.log.line('(it is too busy to hear every event: some are left out)');
      run.missed = true;
      return;
    }
    run.missed = false;
    this.write(run, { event, data });
  }

  /** False when it is too long to send. A process that is gone takes nothing, and `ended` says so. */
  private write(run: Run, frame: ToHost | Record<string, unknown>): boolean {
    const json = JSON.stringify(frame);
    if (json.length > MAX_LINE) return false;
    const input = run.lease.child.stdin!;
    if (input.writable) input.write(`${json}\n`);
    return true;
  }

  // ---- how it ends ----

  /** The process is gone without a word before. */
  private ended(run: Run, code: number | null): void {
    if (run.over) return;
    if (this.stopping) { this.close(run, this.offError()); run.stopped?.(); return; }
    if (code === 0 && run.ready && !this.now.offers?.stays) {
      this.close(run, RESTED);
      this.set({ status: 'resting' });
      return;
    }
    this.broke(run, /heap out of memory/i.test(run.tail) ? { message: 'It used up its memory. Is something collected without end?', file: this.file }
      : code === 0 ? { message: run.ready ? 'It ended itself although it listens for something.' : 'It ended before it was ready.', file: this.file }
        : { message: `Its process ended unexpectedly${code === null ? '' : ` (code ${code})`}.`, file: this.file });
  }

  /** It broke: whoever waits hears it at once, and it starts again the first time. */
  private broke(run: Run, problem: Problem, final = false): void {
    if (run.over) return;
    this.log.line(`It broke. ${problemLine(problem)}`);
    this.close(run, this.failure(problem));
    if (this.stopping) { run.stopped?.(); return; }
    const last = this.crashedAt;
    this.crashedAt = Date.now();
    if (final || (last !== undefined && this.crashedAt - last < this.times.crashWindowMs)) { this.leave(problem); return; }
    this.opening ??= opening();
    this.set({ status: 'starting', problem });
    void this.leaving.then(() => { if (!this.stopping) this.begin(); });
  }

  private leave(problem: Problem): void {
    this.set({ status: 'failed', problem });
    this.opening?.reject(this.failure());
    this.opening = undefined;
  }

  private close(run: Run, reason: unknown): void {
    run.over = true;
    if (this.run === run) this.run = undefined;
    for (const timer of run.timers) clearTimeout(timer);
    run.ears.close();
    run.detach?.();
    const waiting = [...run.asks.values()];
    run.asks.clear();
    for (const one of waiting) one.fail(reason);
    this.leaving = run.lease.release().catch(() => undefined).then(() => Promise.race([run.lease.exited, pause(GONE_MS)])).then(() => undefined);
  }

  private async end(): Promise<void> {
    const { run } = this;
    if (run) {
      const word = new Promise<void>((resolve) => { run.stopped = resolve; });
      this.write(run, { plugin: 'stop' });
      await Promise.race([word, pause(this.times.stopMs)]);
      if (!run.over) this.close(run, this.offError());
    }
    this.opening?.reject(this.offError());
    this.opening = undefined;
    await this.leaving;
    await this.log.flush();
    this.set({ status: 'off' });
  }

  // ---- small things ----

  private set(change: Partial<PluginRunState>): void {
    const { pid: _before, ...rest } = this.now;
    const pid = this.run?.lease.pid;
    this.now = { ...rest, ...change, ...(pid === undefined ? {} : { pid }) };
    this.deps.onChange?.(this.now);
  }

  private later(run: Run, ms: number, then: () => void): NodeJS.Timeout {
    const timer = setTimeout(() => { run.timers.delete(timer); then(); }, ms);
    timer.unref();
    run.timers.add(timer);
    return timer;
  }

  private failure(problem: Problem = this.now.problem ?? { message: 'It did not start.' }): WorkforceError {
    const { message, ...place } = problem;
    return new WorkforceError('unavailable', `The plugin "${this.id}" broke. ${problemLine(problem)}`, { details: { plugin: this.id, reason: message, ...place } });
  }
  private offError(): WorkforceError { return new WorkforceError('unavailable', `The plugin "${this.id}" is off.`); }
}

function opening(): Opening {
  let resolve!: (offers: Offers) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<Offers>((yes, no) => { resolve = yes; reject = no; });
  promise.catch(() => undefined); // often nobody waits: a restart after a crash
  return { promise, resolve, reject };
}

/** Who gives up while the process still starts goes on at once; the start itself goes on for the next one. */
function orGivenUp<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise((resolve, reject) => {
    const aborted = (): void => reject(signal.reason);
    if (signal.aborted) aborted();
    signal.addEventListener('abort', aborted, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', aborted));
  });
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms).unref(); });
