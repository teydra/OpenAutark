// The condition of a wait: one JavaScript expression over what its source gave. It sees four plain values and nothing of the
// app: `value` (the text), `before` (the text before it; at the first look the same text, so nothing has changed yet), `json`
// (the text read as JSON, else undefined) and `code` (the exit code of a command).
// A condition about a state (`json.done`) comes when it turns true, so a value that stays so does not come twice. One that
// compares with `before` is about a step from one value to the next and comes at every step for which it holds.
// It is the agent's own code, so it can be wrong in every way. So it runs in a thread of its own: one that does not end is ended
// with its thread, and the app never waits for it. A time limit of node:vm in the app's own thread is not enough: ending a loop
// that was put off into a promise breaks Node's async bookkeeping, and the whole process dies of that.
// Owns: reading and running that expression. Never: looks at a source, or lets the code reach the app, the disk or the net.

import vm from 'node:vm';
import { Worker } from 'node:worker_threads';

export const WHEN_MAX = 2000;
/** It takes a millisecond; on a PC short of memory the clock runs on while nothing does, and that is not the condition's fault. */
const WHEN_MS = 5000;
/** …nor is a thread that takes long to begin. */
const BEGIN_MS = 30_000;
const IDLE_MS = 30_000;
const MEMORY_MB = 64;

export interface Seen { value: string; before?: string; code?: number }

const body = (when: string) => `({ value, before, json, code }) => (
${when}
)`;

/** Why `when` cannot be a condition, undefined when it can. */
export function whenError(when: string): string | undefined {
  try { new vm.Script(`[\n${when}\n]`); new vm.Script(body(when)); /* two kinds of brackets: what closes one early breaks in the other */ return undefined; } catch (error) { return error instanceof Error ? error.message : String(error); }
}

/** Compares two values, so each step counts for itself. */
export const aboutSteps = (when: string | undefined): boolean => when === undefined || /\bbefore\b/.test(when);
export const readsCode = (when: string | undefined): boolean => when !== undefined && /\bcode\b/.test(when);

/** For each of `seen` whether the condition holds; fails with the code's own words when it does. Without one: the value changed. */
export async function whichHold(when: string | undefined, seen: readonly Seen[]): Promise<boolean[]> {
  if (when === undefined) return seen.map((one) => one.before !== undefined && one.value !== one.before);
  const answer = await inTurn(`(() => {
  const read = (text) => { try { return JSON.parse(text); } catch { return undefined; } };
  const all = read(seen);
  try {
    const holds = ${body(when)};
    return all.map((one) => {
      const answer = holds({ ...one, json: read(one.value) });
      if (answer && typeof answer.then === 'function') throw 'it gives a promise; it has to give its answer at once';
      return answer ? '1' : '0';
    }).join('');
  } catch (error) { try { return 'failed: ' + String(error && error.message || error); } catch { return 'failed: it threw'; } }
})()`, JSON.stringify(seen));
  if (answer.length === seen.length && /^[01]*$/.test(answer)) return [...answer].map((one) => one === '1');
  throw new Error(`the condition ${answer.slice(0, 300)}`);
}

export const holds = async (when: string | undefined, seen: Seen): Promise<boolean> => (await whichHold(when, [seen]))[0];

// ---- the thread -------------------------------------------------------------------------------------------------------

// Only a string goes in and only a string comes out. `afterEvaluate`: what the code puts off runs before the answer, not after it.
// Without `constructor` on its functions the thread's own world makes no code from text, should the condition get hold of it.
const THREAD = `
const { parentPort } = require('node:worker_threads');
const vm = require('node:vm');
process.on('unhandledRejection', () => {});
for (const kind of [function () {}, async function () {}, function* () {}, async function* () {}]) delete Object.getPrototypeOf(kind).constructor;
parentPort.on('message', ({ code, seen }) => {
  let answer;
  try {
    const place = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false }, microtaskMode: 'afterEvaluate' });
    place.seen = seen;
    answer = vm.runInContext(code, place);
  } catch { }
  parentPort.postMessage(typeof answer === 'string' ? answer : 'could not run');
});
parentPort.postMessage('');
`;

let thread: { worker: Worker; begun: Promise<string> } | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let last: Promise<unknown> = Promise.resolve();

/** One at a time: a condition takes a millisecond, and so one that hangs is known by its own time. */
function inTurn(code: string, seen: string): Promise<string> {
  const mine = last.then(() => run(code, seen));
  last = mine.catch(() => {});
  return mine;
}

async function run(code: string, seen: string): Promise<string> {
  clearTimeout(idle);
  thread ??= begin();
  const { worker, begun } = thread;
  worker.ref();
  try {
    await within(begun, BEGIN_MS, 'could not run: its thread did not begin');
    const answer = said(worker);
    worker.postMessage({ code, seen });
    const answered = await within(answer, WHEN_MS, `did not end within ${WHEN_MS / 1000} s`);
    worker.unref();
    idle = setTimeout(end, IDLE_MS);
    idle.unref?.();
    return answered;
  } catch (error) {
    end();
    throw error;
  }
}

function begin(): { worker: Worker; begun: Promise<string> } {
  const worker = new Worker(THREAD, {
    eval: true, env: {}, execArgv: [], stdout: true, stderr: true, // nothing of the app's own environment or output
    resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB }, trackUnmanagedFds: false,
  });
  worker.on('error', () => {}); // whoever waits for its answer hears it (said)
  worker.on('exit', () => { if (thread?.worker === worker) thread = undefined; });
  const begun = said(worker);
  begun.catch(() => {});
  return { worker, begun };
}

function end(): void {
  clearTimeout(idle);
  void thread?.worker.terminate();
  thread = undefined;
}

/** The next word of the thread; fails when it ends without one. */
function said(worker: Worker): Promise<string> {
  return new Promise((resolve, reject) => {
    const off = () => { worker.off('message', heard); worker.off('error', broke); worker.off('exit', gone); };
    const heard = (answer: string) => { off(); resolve(answer); };
    const broke = (error: NodeJS.ErrnoException) => { off(); reject(new Error(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? `the condition needs more than ${MEMORY_MB} MB` : 'the condition could not run')); };
    const gone = () => { off(); reject(new Error('the condition could not run')); };
    worker.on('message', heard);
    worker.on('error', broke);
    worker.on('exit', gone);
  });
}

async function within<T>(work: Promise<T>, ms: number, otherwise: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`the condition ${otherwise}`)), ms); });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); work.catch(() => {}); }
}
