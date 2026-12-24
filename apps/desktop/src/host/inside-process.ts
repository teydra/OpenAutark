// Program starts on a device that lets an app start none (the iPhone, 2.1.120): a shell line runs in a worker thread of this process,
// in the shell that comes with the app (apps/ios/Inside/shell-worker.mjs), and looks to its caller like a child process without a pid.
// One line at a time per thread: a busy line never holds the runtime up, and ending the thread ends the line at once, whatever it does.
// Owns: the threads, one kept for the next line (loading the shell costs a phone about two seconds), and what a caller sees of them.
// Never: starts a program. A start without a shell ends like a program that is not installed (ENOENT).
// Not there: a start's own `timeout` and `maxBuffer` (the shell tool stops its line itself, by kill), and output before the line ends.

import { EventEmitter } from 'node:events';
import { PassThrough, Writable, type Readable } from 'node:stream';
import { Worker } from 'node:worker_threads';
import type { ChildProcess, SpawnOptions } from './child-process.ts';

/** `worker`: the shell's file. `mounts`: the folders a line sees, `dir` at the path `at`; nothing else of the device is there. */
export interface Inside { worker: string; mounts: ReadonlyArray<{ at: string; dir: string }>; memoryMb?: number }
/** What the thread gets for each line, and what it answers to each. `busy`: the line has ended, but something it began is still at work there. */
export interface InsideLine { line: string; cwd: string; env: Record<string, string> }
export interface InsideResult { stdout: string; stderr: string; code: number; busy?: boolean }

const MEMORY_MB = 256;
let inside: Inside | undefined;
/** A thread with nothing to do: new, or done with its last line. */
let warm: Worker | undefined;

/** From now on no program is started and every shell line runs in a thread; undefined ends that (tests). */
export function runInside(next: Inside | undefined): void {
  void warm?.terminate();
  warm = undefined;
  inside = next;
}
export const isInside = (): boolean => inside !== undefined;

function startThread(from: Inside): Worker {
  const thread = new Worker(from.worker, {
    workerData: { mounts: from.mounts }, env: {}, stdout: true, stderr: true, // nothing of the runtime's own environment or output
    resourceLimits: { maxOldGenerationSizeMb: from.memoryMb ?? MEMORY_MB },
    // Node would close the file numbers it still has on this thread's list when the thread ends, also one that another thread owns by then.
    trackUnmanagedFds: false,
  });
  thread.unref();
  const gone = () => { if (warm === thread) warm = undefined; }; // a line given to a thread that has ended would wait for nothing
  thread.on('error', gone);
  thread.on('exit', gone);
  return thread;
}

/** The error of a program that is not there, as Node words it. */
export function missingProgram(call: string, file: string, args: readonly string[] = []): NodeJS.ErrnoException {
  return Object.assign(new Error(`${call} ${file} ENOENT`), { errno: -2, code: 'ENOENT', syscall: `${call} ${file}`, path: file, spawnargs: [...args] });
}

const wants = (stdio: SpawnOptions['stdio'], index: number): boolean => {
  const one = Array.isArray(stdio) ? stdio[index] : stdio;
  return one === undefined || one === null || one === 'pipe' || one === 'overlapped';
};

class InsideProcess extends EventEmitter {
  readonly pid = undefined;
  readonly connected = false;
  readonly spawnfile: string;
  readonly spawnargs: string[];
  readonly stdin: Writable | null;
  readonly stdout: PassThrough | null;
  readonly stderr: PassThrough | null;
  readonly stdio: Array<Writable | Readable | null>;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  killed = false;
  private readonly from = inside;
  private thread?: Worker;
  private deaf: Array<() => void> = [];
  private ended = false;

  constructor(file: string, args: string[], options: SpawnOptions) {
    super();
    this.spawnfile = file;
    this.spawnargs = args;
    this.stdin = wants(options.stdio, 0) ? new Writable({ write: (_chunk, _encoding, done) => { done(); } }) : null; // a line reads no input
    this.stdout = wants(options.stdio, 1) ? new PassThrough() : null;
    this.stderr = wants(options.stdio, 2) ? new PassThrough() : null;
    this.stdio = [this.stdin, this.stdout, this.stderr];
    if (!inside || !options.shell) {
      process.nextTick(() => { this.emit('error', missingProgram('spawn', file, args)); this.end(-2, null); });
      return;
    }
    const thread = this.thread = warm ?? startThread(inside);
    warm = undefined;
    thread.ref();
    const hear = <T,>(event: string, listener: (value: T) => void) => { thread.on(event, listener); this.deaf.push(() => { thread.off(event, listener); }); };
    hear('message', (result: InsideResult) => { this.say(result.stdout, result.stderr); this.end(result.code, null, !result.busy); });
    hear('error', (error: NodeJS.ErrnoException) => {
      const full = error.code === 'ERR_WORKER_OUT_OF_MEMORY';
      this.say('', full ? 'The command needed more memory than it gets on this device.\n' : `The shell failed: ${error.message}\n`);
      this.end(full ? 137 : 1, null);
    });
    hear('exit', () => { this.end(1, null); }); // without an answer
    const env = Object.fromEntries(Object.entries(options.env ?? process.env).filter((one): one is [string, string] => typeof one[1] === 'string'));
    thread.postMessage({ line: [file, ...args].join(' '), cwd: String(options.cwd ?? process.cwd()), env } satisfies InsideLine);
    process.nextTick(() => { this.emit('spawn'); });
  }

  kill(signal?: NodeJS.Signals | number): boolean {
    if (this.ended) return false;
    if (signal === 0) return true;
    this.killed = true;
    this.end(null, typeof signal === 'string' ? signal : 'SIGTERM');
    return true;
  }
  ref(): void { if (!this.ended) this.thread?.ref(); }
  unref(): void { if (!this.ended) this.thread?.unref(); } // after its end the thread may have another line
  disconnect(): void { /* no channel */ }
  send(): boolean { return false; }

  private say(stdout: string, stderr: string): void {
    if (this.ended) return;
    if (stdout) this.stdout?.write(stdout);
    if (stderr) this.stderr?.write(stderr);
  }

  /** Once: 'exit' now, 'close' when both outputs are read, as with a real process. `well`: the thread answered, is done and can take the next line. */
  private end(code: number | null, signal: NodeJS.Signals | null, well = false): void {
    if (this.ended) return;
    this.ended = true;
    this.exitCode = code;
    this.signalCode = signal;
    for (const off of this.deaf) off();
    if (this.thread) {
      if (well && !warm && inside === this.from) { warm = this.thread; warm.unref(); } else void this.thread.terminate();
      if (inside) warm ??= startThread(inside);
    }
    const open = [this.stdout, this.stderr].filter((one) => one !== null);
    let left = open.length;
    const closed = () => { this.emit('close', code, signal); };
    for (const stream of open) { stream.once('close', () => { left -= 1; if (!left) closed(); }); stream.end(); }
    process.nextTick(() => {
      this.emit('exit', code, signal);
      for (const stream of open) stream.resume(); // an output nobody reads must not keep 'close' away
      if (!open.length) closed();
    });
  }
}

export function spawnInside(file: string, args: readonly string[], options: SpawnOptions = {}): ChildProcess {
  return new InsideProcess(file, [...args], options) as unknown as ChildProcess;
}
