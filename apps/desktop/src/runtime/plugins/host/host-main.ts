// The program a plugin's code runs in: app/plugin-host.mjs, one process for each plugin that has a plugin.ts or plugin.js,
// started and ended by process.ts. It reads frames from its input, loads the plugin's file, gives it `autark` (api.ts) and
// carries what Autark asks to the plugin's functions and their answers back.
// The process ends by itself when nothing of the plugin keeps it: its input is not held, and one timer, set again at each
// use, stands for "was used lately". A plugin that listens to events or turns holds it for good; so does its own timer or server.
// Everything the plugin prints, console.log too, goes to the error output and from there into its log (process.ts).
// Owns: the pipe on this side, asks and calls under way, and what holds the process. Never: whether it is started again.

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { format } from 'node:util';
import { createAutark, Registered, type Asked, type Autark, type Turn } from './api.ts';
import { failsAlways, isSaid, placeIn, problemOf } from './problem.ts';
import { isRecord, Lines, MAX_LINE, parseLine, problemLine, TURN_MS, type FromHost, type Problem, type ToHost } from './protocol.ts';

/** Calls into Autark under way at once; the others wait here (the interface refuses more than 64). */
const MAX_CALLS = 32;
/** The runtime ends a broken or finished process with all it started. When it does not, the process goes by itself. */
const LEAVE_MS = 2500;

type Start = Extract<ToHost, { plugin: 'start' }>;
type Ask = Extract<ToHost, { plugin: 'ask' }>;

const write = process.stdout.write.bind(process.stdout);
process.stdout.write = ((chunk: string, ...rest: []) => process.stderr.write(chunk, ...rest)) as typeof process.stdout.write;
process.stdout.on('error', () => process.exit(0)); // nobody reads any more: the runtime is gone
process.stderr.on('error', () => undefined);

const own = new Registered();
let start: Start | undefined;
let ready = false;
/** It broke or was told to end: nothing new is taken. */
let ending = false;
let told = false;

function send(frame: FromHost | Record<string, unknown>): void { sendText(JSON.stringify(frame)); }
function sendText(json: string): void { write(`\n${start?.mark ?? ''}${json}\n`); }
const note = (text: string): void => { process.stderr.write(`${text}\n`); };

// ---- what holds the process ----

const asks = new Map<number, AbortController>();
const calls = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; trace: Error; method: string }>();
const queue: Array<() => void> = [];
let used: NodeJS.Timeout | undefined;
let held: NodeJS.Timeout | undefined;

function use(): void {
  clearTimeout(used);
  used = setTimeout(() => { if (!ready || asks.size || calls.size || queue.length) use(); }, start?.idleMs ?? 1000);
}

function hold(): void {
  if (own.stays() && !held) held = setInterval(() => undefined, 1 << 30);
  else if (!own.stays() && held) { clearInterval(held); held = undefined; }
}

// ---- what the plugin offers ----

let telling = false;
/** The offers go out once its function is through, and again after each change; many changes in one go are one frame. */
function changed(): void {
  hold();
  if (telling || !ready) return;
  telling = true;
  queueMicrotask(() => { telling = false; tell(); });
}
function tell(): void {
  if (ending) return;
  send({ plugin: 'hear', events: own.events() });
  send({ plugin: 'ready', offers: own.offers() });
}

async function load(begin: Start): Promise<void> {
  use();
  const autark = createAutark({ id: begin.id, dir: begin.dir, data: begin.data, settings: begin.settings, call, log: note, changed }, own);
  const done = (): void => { if (!ready && !ending) { ready = true; use(); tell(); } };
  try {
    const module = await import(pathToFileURL(path.join(begin.dir, begin.file)).href) as { default?: unknown };
    const inner = isRecord(module.default) ? module.default.default : undefined;
    const main = (typeof module.default === 'function' ? module.default : inner) as ((autark: Autark) => unknown) | undefined;
    if (typeof main !== 'function') {
      broke({ message: 'It has no function for Autark to start. Write: export default (autark) => { … }', file: begin.file }, true);
      return;
    }
    // A function that goes on for long (it waits for a server, say) counts as ready with what it registered so far.
    const late = setTimeout(done, begin.readyMs);
    await main(autark);
    clearTimeout(late);
    done();
  } catch (error) { fatal(error); }
}

// ---- when it breaks ----

function fatal(error: unknown): void {
  if (told) return;
  note(error instanceof Error ? String(error.stack ?? error.message) : format('Thrown: %o', error));
  broke(problemOf(error, start?.dir ?? process.cwd()), failsAlways(error));
}
function broke(problem: Problem, final = false): void {
  if (told) return;
  told = true;
  ending = true;
  process.exitCode = 1;
  send({ plugin: 'failed', problem, ...(final ? { final } : {}) });
  setTimeout(() => process.exit(1), LEAVE_MS);
}
/** Something in a listener went wrong: the plugin goes on, the person sees it. */
function trouble(error: unknown): void {
  const problem = problemOf(error, start?.dir ?? process.cwd());
  note(problemLine(problem));
  if (!ending) send({ plugin: 'trouble', problem });
}

process.on('uncaughtException', fatal); // a promise nobody caught arrives here too
process.on('exit', (code) => {
  if (!code || told) return;
  told = true;
  send({ plugin: 'failed', problem: { message: `Its code ended the process (process.exit(${code})).`, ...placeIn(String(new Error().stack), start?.dir ?? process.cwd()) } });
});

// ---- the plugin calls Autark ----

let nextCall = 0;
function call(method: string, params: unknown): Promise<unknown> {
  const trace = new Error(); // its place is the plugin's own line; the answer comes from elsewhere
  return new Promise((resolve, reject) => {
    if (typeof method !== 'string' || !method) { reject(new Error('rpc(…) starts with the name of a call, for example autark.rpc(\'agents.list\').')); return; }
    const id = ++nextCall;
    const json = JSON.stringify({ id, method, params: params ?? {} });
    if (json.length > MAX_LINE) { reject(new Error(`What ${method} was to send is too big (${MAX_LINE / 1024 / 1024} MB at most).`)); return; }
    const go = (): void => { calls.set(id, { resolve, reject, trace, method }); sendText(json); };
    if (calls.size < MAX_CALLS) go(); else queue.push(go);
    use();
  });
}
function settle(id: number, frame: Record<string, unknown>): void {
  const waiting = calls.get(id);
  if (!waiting) return;
  calls.delete(id);
  use();
  queue.shift()?.();
  if (!('error' in frame)) { waiting.resolve(frame.result); return; }
  const said = isRecord(frame.error) ? frame.error : {};
  const message = typeof said.message === 'string' ? said.message : `${waiting.method} failed.`;
  const error = Object.assign(new Error(message), { code: said.code, ...(said.details === undefined ? {} : { details: said.details }) });
  error.stack = `Error: ${message}\n${String(waiting.trace.stack).split('\n').slice(1).join('\n')}`;
  waiting.reject(error);
}

// ---- Autark asks the plugin ----

async function answer(ask: Ask): Promise<void> {
  const abort = new AbortController();
  asks.set(ask.n, abort);
  use();
  try {
    const gone = new Promise<never>((_, reject) => { abort.signal.addEventListener('abort', () => reject(new Error('Nobody waits for this any more.')), { once: true }); });
    const result = await Promise.race([run(ask, { ...(isRecord(ask.context) ? ask.context : {}), signal: abort.signal }), gone]);
    const json = JSON.stringify({ plugin: 'answer', n: ask.n, result: result ?? null });
    if (json.length > MAX_LINE) throw new Error(`Its answer is too big (${MAX_LINE / 1024 / 1024} MB at most).`);
    sendText(json);
  } catch (error) {
    const problem = problemOf(error, start!.dir);
    if (!abort.signal.aborted) note(`${ask.name}: ${problemLine(problem)}`); // the log has the place of both kinds
    send({ plugin: 'answer', n: ask.n, problem: isSaid(error) ? { message: problem.message } : problem });
  } finally {
    asks.delete(ask.n);
    use();
  }
}

async function run(ask: Ask, asked: Asked): Promise<unknown> {
  const input = ask.input ?? {};
  if (ask.kind === 'hook') return turnText(input as Turn, asked);
  if (ask.kind === 'key') return own.providers.get(ask.name)?.key?.();
  const one = ask.kind === 'tool' ? own.tools.get(ask.name)?.run : own.methods.get(ask.name);
  if (!one) throw new Error(`This plugin has no ${ask.kind} "${ask.name}".`);
  return one(input, asked);
}

/** Each hook gives its text; one that fails, or gives something else, is told and the others still count. Only the beginning of a
 *  very long text goes to the runtime: more than turn-lines.ts reads of it (RAW_CHARS), so that it sees there was more. */
async function turnText(input: Turn, asked: Asked): Promise<string> {
  const texts = await Promise.all(own.turns.map(async ({ run, place }) => {
    /** Told with the line of its autark.hook(…). */
    const slip = (message: string): void => trouble(Object.assign(new Error(message), { stack: place.stack }));
    const late = (): void => slip(`hook('turn') took longer than ${TURN_MS / 1000} seconds, so a turn went on without its text. Prepare the text beforehand and only return it here. After 3 late turns in a row it is left out for 10 minutes, or until its files change.`);
    asked.signal.addEventListener('abort', late, { once: true });
    try {
      const given: unknown = await run(input, asked);
      const all: unknown[] = Array.isArray(given) ? given : [given];
      if (all.every((one) => typeof one === 'string' || one === undefined || one === null || one === false)) return all.filter((one) => typeof one === 'string' && one.trim());
      slip(`hook('turn') gave ${format('%j', given).slice(0, 200)}. It can give a text, a list of texts, or nothing.`);
    } catch (error) { if (!asked.signal.aborted) trouble(error); } finally { asked.signal.removeEventListener('abort', late); }
    return [];
  }));
  return texts.flat().join('\n').slice(0, 10_000);
}

// ---- events and the end ----

function hear(event: string, data: unknown): Promise<unknown> {
  return Promise.all([...own.listeners.get(event) ?? []].map(async (listener) => {
    try { await listener(data); } catch (error) { trouble(error); }
  }));
}

async function stop(): Promise<void> {
  if (ending) return;
  ending = true;
  await hear('stop', undefined);
  told = true;
  send({ plugin: 'stopped' });
  setTimeout(() => process.exit(0), LEAVE_MS);
}

// ---- the pipe ----

function take(line: string): void {
  const frame = parseLine(line);
  if (!frame) return;
  if (frame.plugin === undefined) {
    if (typeof frame.id === 'number') settle(frame.id, frame);
    else if (typeof frame.event === 'string' && !ending) void hear(frame.event, frame.data);
    return;
  }
  const word = frame as unknown as ToHost;
  if (word.plugin === 'start') { if (!start) { start = word; void load(word); } }
  else if (word.plugin === 'ask') { if (!ending) void answer(word); }
  else if (word.plugin === 'cancel') asks.get(word.n)?.abort();
  else if (word.plugin === 'stop') void stop();
}

const lines = new Lines(take);
process.stdin.on('data', (chunk: Buffer) => lines.push(chunk));
process.stdin.on('end', () => process.exit(0)); // the runtime is gone
process.stdin.on('error', () => process.exit(0));
use(); // until `start` is there
process.stdin.unref();
