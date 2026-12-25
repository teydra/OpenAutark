// The requests of a Codex turn as Codex really sends them: started with CODEX_ROLLOUT_TRACE_ROOT, the app-server records every
// loaded thread in a folder of its own, each model request included (CEO 23.12.2026: the context view shows the whole real
// context, also of a GPT agent; read from codex-rs/rollout-trace at 0.180.0, format 3). A body that repeats stands there
// once: a request names its parts, and the parts of those. Over a WebSocket Codex posts only what is new and names the answer
// it goes on from (previous_response_id), also from one turn to the next; the whole input is then what the provider has: the
// last input posted whole, and after it each answer and each new part. Not the prompt Codex prepared, which stands beside each
// request: Codex still changes its items before it posts them (seen 24.12.2026: it leaves out an image's detail).
// Owns: the recording folder of one app-server process, a turn's requests from it, and that nothing of it stays – a thread's
// folder goes when the thread leaves the process, everything when the process ends, a crash's rest at the next start
// (claude/bodies.ts clearBodies). Never: hands a request on that isn't whole, or lets a recording it cannot read end a turn –
// then the app's own record stands in the view, under its own name ('engine').

import { promises as fsp, mkdirSync, readdirSync, statSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import type { RpcNote } from '../line-rpc.ts';
import { isRecord, str } from '../shared.ts';
import type { EngineTurnInput } from '../types.ts';
import type { RpcClient } from './rpc.ts';

type Show = NonNullable<EngineTurnInput['onRequest']>;

/** Where a turn's requests come from: the recording of its connection, or without one the app's own record (OWN_RECORDS). */
export interface TurnRequests {
  /** A turn is about to start on the thread: `show` gets each of its requests, or `own`, the app's record, when none is found. */
  begin(threadId: string, show: Show | undefined, own: Record<string, unknown>): void;
  /** The turn is over; once this resolves its last request is shown. */
  end(threadId: string): Promise<void>;
  /** Codex would stop recording the thread soon: it opens anew for its next turn. */
  full(threadId: string): boolean;
}
export const OWN_RECORDS: TurnRequests = { begin: (_thread, show, own) => show?.('engine', own), end: () => Promise.resolve(), full: () => false };

/** Codex writes its recording beside its work, on a busy PC a moment after the answer is there. So a look comes again this often … */
const AGAIN_MS = 25;
/** … for the next request this long, before the app's own record stands in for a turn's first; */
const NEXT_MS = 1_000;
/** … and once the turn is over until its end stands in the recording, as then no request of it is still to come. A turn never waits longer than this, however slow the disk is. */
const END_MS = 2_000;
/** From this many body files on (Codex starts a new one every 8 MB) a thread opens anew: at 256 MB Codex stops recording it. */
const FULL_SHARDS = 8;
/** Unpacked in pieces of this size: with Node's 16 KB, each a round trip of its own, a full body file took 2.9 s; so 0.03 s (23.12.2026). */
const UNPACK_BYTES = 1 << 20;
/** Items a turn starts with; every other one is the model's, so its request is out. */
const INPUT_ITEMS: ReadonlySet<string> = new Set(['userMessage', 'hookPrompt']);
/** What only the connection and the account need, not the model. */
const WIRE_KEYS: ReadonlySet<string> = new Set(['type', 'previous_response_id', 'client_metadata', 'generate']);

const GONE = { recursive: true, force: true, maxRetries: 5 } as const;

/** The recordings of one app-server process: a folder in the company's temp folder, in it one per loaded thread. */
export class CodexRecording implements TurnRequests {
  readonly dir: string;
  private readonly turns = new Map<string, TurnWatch>();
  private removed?: Promise<void>;

  private constructor(dir: string) { this.dir = dir; }

  /** For a process about to start; undefined where nothing could be read back, or there is no place for it. */
  static open(tempDir: string | undefined, key: string): CodexRecording | undefined {
    if (!tempDir || typeof zlib.zstdDecompress !== 'function') return undefined;
    const dir = path.join(tempDir, `codex-${key.replace(/[^\w-]/g, '_')}-${randomBytes(4).toString('hex')}.trace`); // clearBodies knows this name
    try { mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch { return undefined; }
    return new CodexRecording(dir);
  }

  attach(rpc: RpcClient): void {
    rpc.recording = this;
    rpc.onNotification((note) => this.heard(note));
  }

  begin(threadId: string, show: Show | undefined, own: Record<string, unknown>): void {
    if (!show) return;
    const [dir] = this.folders(threadId);
    if (dir) this.turns.set(threadId, new TurnWatch(new ThreadRecording(dir), show, own));
    else show('engine', own); // a Codex that records nothing
  }

  async end(threadId: string): Promise<void> {
    const turn = this.turns.get(threadId);
    this.turns.delete(threadId);
    await turn?.end();
  }

  full(threadId: string): boolean {
    const [dir] = this.folders(threadId);
    try { return dir !== undefined && readdirSync(path.join(dir, 'payloads')).length >= FULL_SHARDS; } catch { return false; }
  }

  /** The process ended: nothing in it is masked, so all of it goes. */
  remove(): Promise<void> {
    return this.removed ??= fsp.rm(this.dir, GONE).catch(() => undefined); // still held: the next start clears it
  }

  private heard({ method, params }: RpcNote): void {
    const threadId = str(params.threadId);
    if (!threadId) return;
    const turn = this.turns.get(threadId);
    if (method === 'thread/status/changed') { if (isRecord(params.status) && params.status.type === 'notLoaded') this.left(threadId); }
    else if (method === 'turn/started') turn?.started(isRecord(params.turn) ? str(params.turn.id) : undefined);
    else if (method === 'item/started' && isRecord(params.item) && !INPUT_ITEMS.has(String(params.item.type))) turn?.look();
  }

  /** The thread left the process (unsubscribed, deleted or long idle). When it was opened again before this came, its newest folder is in use. */
  private left(threadId: string): void {
    const folders = this.folders(threadId);
    for (const dir of folders.length > 1 ? folders.slice(1) : folders) void fsp.rm(dir, GONE).catch(() => undefined);
  }

  /** The thread's folders (trace-<uuid>-<thread>), the newest first. */
  private folders(threadId: string): string[] {
    try {
      const all = readdirSync(this.dir).filter((name) => name.endsWith(`-${threadId}`)).map((name) => path.join(this.dir, name));
      return all.length > 1 ? all.map((dir) => ({ dir, at: statSync(dir).birthtimeMs })).sort((a, b) => b.at - a.at).map(({ dir }) => dir) : all;
    } catch { return []; }
  }
}

/** One turn's requests, handed on as they are written down. Whatever fails here, the turn goes on. */
class TurnWatch {
  private readonly recording: ThreadRecording;
  private readonly show: Show;
  private readonly own: Record<string, unknown>;
  private turnId?: string;
  private shown = false;
  private over = false;
  private closed = false;
  private queued = false;
  private looking: Promise<void> = Promise.resolve();

  constructor(recording: ThreadRecording, show: Show, own: Record<string, unknown>) {
    this.recording = recording;
    this.show = show;
    this.own = own;
  }

  started(turnId: string | undefined): void {
    this.turnId = turnId;
    this.look();
  }

  /** A request went out or is about to: it is shown once it is written down. */
  look(): void {
    if (this.queued) return;
    this.queued = true;
    this.looking = this.looking.then(async () => {
      this.queued = false;
      await this.find(NEXT_MS, (found) => found || this.over);
      if (!this.shown && !this.over) this.tell('engine', this.own);
    });
  }

  /** The turn is over: its last request is shown, or the app's own record when it had none. */
  async end(): Promise<void> {
    this.over = true;
    let late: NodeJS.Timeout | undefined;
    await Promise.race([
      this.looking.then(() => this.find(END_MS, () => this.recording.ended === this.turnId)),
      new Promise((resolve) => { late = setTimeout(resolve, END_MS); }),
    ]);
    clearTimeout(late);
    if (!this.shown) this.tell('engine', this.own);
    this.closed = true;
  }

  /** Shows each request it finds, until `done` or for `ms` at most. */
  private async find(ms: number, done: (found: boolean) => boolean): Promise<void> {
    const until = performance.now() + ms;
    while (this.turnId && !this.closed) { // none: Codex never began the turn
      let body: Record<string, unknown> | undefined;
      try { body = await this.recording.newest(this.turnId); } catch { return; } // not readable: Codex writes a body before the line that names it, so only a next look tries it again
      if (body) this.tell('http', body);
      if (done(body !== undefined) || performance.now() >= until) return;
      await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
    }
  }

  private tell(...record: Parameters<Show>): void {
    if (this.closed) return; // read too late: the turn has gone on without it
    this.shown = true;
    this.show(...record);
  }
}

/** A reference as the event log names it; undefined when it is none or when Codex cut its body short. */
function refOf(value: unknown): Ref | undefined {
  if (!isRecord(value) || typeof value.raw_payload_id !== 'string' || typeof value.shard !== 'number') return undefined;
  if (isRecord(value.capture) && value.capture.status !== 'complete') return undefined;
  const parts = Array.isArray(value.parts) ? value.parts.map(refOf) : [];
  return parts.every((part) => part !== undefined) ? { id: value.raw_payload_id, shard: value.shard, parts: parts as Ref[] } : undefined;
}

/** A body file's records – [u16 id length][u64 body length][id][body], little endian. Codex still writes it: a record without its end stays out. */
async function shardBodies(file: string, wanted: (id: string) => boolean, found: Map<string, string>): Promise<void> {
  const unpack = promisify(zlib.zstdDecompress) as (data: Buffer, options: zlib.ZstdOptions) => Promise<Buffer>;
  const raw = await unpack(await fsp.readFile(file), { finishFlush: zlib.constants.ZSTD_e_flush, chunkSize: UNPACK_BYTES });
  for (let at = 0; at + 10 <= raw.length;) {
    const body = at + 10 + raw.readUInt16LE(at), end = body + Number(raw.readBigUInt64LE(at + 2));
    if (end > raw.length) return;
    const id = raw.toString('utf8', at + 10, body);
    if (wanted(id)) found.set(id, raw.toString('utf8', body, end));
    at = end;
  }
}

/** A stored body: its id, the file it is in, and the parts of it that stand on their own (its text is then the list of pieces around them). */
interface Ref { id: string; shard: number; parts: Ref[] }
/** One model request of the event log. `start`: its whole input, which Codex adds when the request goes on from one it doesn't record (the one that opens a connection ahead of a turn). */
interface Sent { call: string; turn?: string; request: Ref; start?: Ref }
/** The answer to a request, kept under the id that a later request goes on from. */
interface Answer { call: string; body: Ref }

/** One thread's recording as a turn reads it: the event log from where it stands now, and the bodies the last request needed. */
export class ThreadRecording {
  private readonly dir: string;
  private at: number;
  /** The turn whose end the event log named last. */
  ended?: string;
  /** The bodies of the last request read: the next one repeats nearly all of them, so only its new ones are unpacked. */
  private bodies = new Map<string, string>();
  /** A request the event log names whose bodies could not be read yet: the next look tries it again. */
  private unread?: Sent;
  /** The last request handed on, with its whole input: the next one goes on from there. */
  private last?: { call: string; input: unknown[] };
  /** What the event log named since then: the requests by their call, the answers by their id. */
  private readonly calls = new Map<string, Sent>();
  private readonly answers = new Map<string, Answer>();
  /** They hold the log from its beginning, not only since this turn began. */
  private fromStart = false;

  constructor(dir: string) {
    this.dir = dir;
    try { this.at = statSync(path.join(dir, 'trace.jsonl')).size; } catch { this.at = 0; }
  }

  /** The turn's newest request since the last read, as the model has it. */
  async newest(turnId: string): Promise<Record<string, unknown> | undefined> {
    const { sent: logged, end } = await this.log(this.at);
    this.at = end;
    const sent = logged.findLast((one) => one.turn === undefined || one.turn === turnId) ?? this.unread;
    this.unread = sent;
    if (!sent) return undefined;
    await this.load([sent]);
    const request = this.json(sent.request);
    const goesOn = isRecord(request) && request.previous_response_id !== undefined;
    const input = goesOn ? await this.inputOf(sent, request) : undefined;
    this.unread = undefined;
    if (!isRecord(request) || (goesOn && !input)) return undefined; // only the new part of it: not the context
    const body = Object.fromEntries(Object.entries(request).filter(([key]) => !WIRE_KEYS.has(key)));
    if (input) body.input = input;
    if (Array.isArray(body.input)) this.keep(sent.call, body.input);
    return body;
  }

  /** The whole input of a request that names only the answer it goes on from; undefined when the recording doesn't hold all of it. */
  private async inputOf(sent: Sent, request: Record<string, unknown>): Promise<unknown[] | undefined> {
    for (;;) {
      await this.load([sent, ...this.calls.values()], [...this.answers.values()]);
      const input = this.join(sent, request);
      if (input || this.fromStart) return input;
      this.fromStart = true;
      await this.log(0, this.at); // a turn's first request goes on from an earlier turn
    }
  }

  /** Back from the request to the last input that is whole, through each answer and what was posted after it. */
  private join(sent: Sent, request: Record<string, unknown>): unknown[] | undefined {
    const parts: unknown[][] = [];
    let one = sent, body: unknown = request;
    while (parts.length <= 2 * this.answers.size) { // each answer once: a log that names itself ends too
      if (!isRecord(body) || !Array.isArray(body.input)) return undefined;
      const posted: unknown[] = body.input;
      parts.unshift(posted);
      if (body.previous_response_id === undefined) return parts.flat();
      if (one.start) { // its end is what was posted now
        const all = this.json(one.start);
        if (!isRecord(all) || !Array.isArray(all.input) || all.input.length < posted.length) return undefined;
        const prefix: unknown[] = all.input.slice(0, all.input.length - posted.length);
        // Codex 0.180 restores the original ids after posting the warmup. A prefixed id went out unchanged;
        // for an opaque id the recording cannot tell whether Codex kept it or stripped it. Never guess.
        if (prefix.some((item) => !isRecord(item) || (item.id !== undefined && (typeof item.id !== 'string' || !/^[^_]+_.+/.test(item.id))))) return undefined;
        return [prefix, ...parts].flat();
      }
      const answer = this.answers.get(String(body.previous_response_id));
      const said = answer && this.json(answer.body);
      if (!answer || !isRecord(said) || !Array.isArray(said.output_items)) return undefined;
      parts.unshift(said.output_items);
      if (answer.call === this.last?.call) return [this.last.input, ...parts].flat();
      const before = this.calls.get(answer.call);
      if (!before) return undefined;
      one = before;
      body = this.json(one.request);
    }
    return undefined;
  }

  /** The next request goes on from this one: of all before it only its input is still needed. */
  private keep(call: string, input: unknown[]): void {
    this.last = { call, input };
    this.calls.clear();
    for (const [id, answer] of this.answers) if (answer.call !== call) this.answers.delete(id);
    this.fromStart = false;
  }

  /** Reads the event log up to its last whole line, or to `to`: its requests, `calls` and `answers` with them. A line still being written stays for the next look. */
  private async log(from: number, to = Infinity): Promise<{ sent: Sent[]; end: number }> {
    const file = await fsp.open(path.join(this.dir, 'trace.jsonl'), 'r');
    let text: string, end: number;
    try {
      const size = Math.min(to, (await file.stat()).size);
      if (size <= from) return { sent: [], end: from };
      const { buffer, bytesRead } = await file.read(Buffer.alloc(size - from), 0, size - from, from);
      const length = buffer.subarray(0, bytesRead).lastIndexOf(10) + 1;
      end = from + length;
      text = buffer.toString('utf8', 0, length);
    } finally { await file.close(); }
    const sent: Sent[] = [];
    for (const line of text.split('\n')) {
      if (!/"(inference_started|inference_completed|codex_turn_ended)"/.test(line)) continue;
      let event: unknown;
      try { event = JSON.parse(line); } catch { continue; } // the rest of a line that was being written when the turn began
      const said = isRecord(event) && isRecord(event.payload) ? event.payload : {};
      const call = str(said.inference_call_id) ?? '';
      if (said.type === 'codex_turn_ended') this.ended = str(said.codex_turn_id);
      else if (said.type === 'inference_started') {
        const request = refOf(said.request_payload);
        if (!request) continue;
        const one: Sent = { call, turn: str(said.codex_turn_id), request, start: refOf(said.warmup_context_payload) };
        this.calls.set(call, one);
        sent.push(one);
      } else if (said.type === 'inference_completed') {
        const id = str(said.response_id), body = refOf(said.response_payload);
        if (id && call && body) this.answers.set(id, { call, body });
      }
    }
    return { sent, end };
  }

  /** Unpacks what these need, each body file once for all of them, and lets go of every other body. */
  private async load(sent: Sent[], answers: Answer[] = []): Promise<void> {
    const needed = new Map<string, number>();
    const need = (one: Ref): void => { needed.set(one.id, one.shard); one.parts.forEach(need); };
    for (const { request, start } of sent) { need(request); if (start) need(start); }
    for (const { body } of answers) need(body);
    const bodies = new Map([...this.bodies].filter(([id]) => needed.has(id)));
    const shards = new Set([...needed].filter(([id]) => !bodies.has(id)).map(([, shard]) => shard));
    for (const shard of shards) await shardBodies(path.join(this.dir, 'payloads', `${String(shard).padStart(6, '0')}.zst`), (id) => needed.has(id), bodies);
    this.bodies = bodies;
  }

  /** A loaded body: its own text, or the pieces of it with its parts between them. */
  private json(ref: Ref): unknown {
    const text = (one: Ref): string => {
      const own = this.bodies.get(one.id);
      if (own === undefined) throw new Error('a body is missing');
      if (!one.parts.length) return own;
      const pieces = JSON.parse(own) as string[];
      return pieces.map((piece, i) => piece + (i < one.parts.length ? text(one.parts[i]) : '')).join('');
    };
    return JSON.parse(text(ref));
  }
}
