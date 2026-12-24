// The requests of a Codex turn as Codex really sends them: started with CODEX_ROLLOUT_TRACE_ROOT, the app-server records every
// loaded thread in a folder of its own, each model request included (CEO 23.12.2026: the context view shows the whole real
// context, also of a GPT agent; read from codex-rs/rollout-trace at 0.180.0, format 3). A body that repeats stands there
// once: a request names its parts, and the parts of those. Over a WebSocket Codex posts only what is new
// (previous_response_id); the whole input is then the prompt it prepared.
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
/** What Codex keeps for itself on the items of a prompt it prepared; it posts them without. */
const NOT_POSTED = 'internal_chat_message_metadata_passthrough';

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
/** One model request of the event log. */
interface Sent { turn?: string; request: Ref; prompt?: Ref }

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

  constructor(dir: string) {
    this.dir = dir;
    try { this.at = statSync(path.join(dir, 'trace.jsonl')).size; } catch { this.at = 0; }
  }

  /** The turn's newest request since the last read, as the model has it. */
  async newest(turnId: string): Promise<Record<string, unknown> | undefined> {
    const sent = (await this.events()).findLast((event) => event.turn === undefined || event.turn === turnId) ?? this.unread;
    this.unread = sent;
    if (!sent) return undefined;
    const request = JSON.parse(await this.text(sent.request)) as unknown;
    const prompt = isRecord(request) && request.previous_response_id !== undefined && sent.prompt ? JSON.parse(await this.text(sent.prompt)) as unknown : undefined;
    this.unread = undefined;
    if (!isRecord(request)) return undefined;
    const body = Object.fromEntries(Object.entries(request).filter(([key]) => !WIRE_KEYS.has(key)));
    if (request.previous_response_id === undefined) return body;
    if (!isRecord(prompt) || !Array.isArray(prompt.input)) return undefined; // only the new part of it: not the context
    return { ...body, input: prompt.input.map((item: unknown) => { if (isRecord(item)) delete item[NOT_POSTED]; return item; }) };
  }

  /** The requests logged since the last read; a line still being written stays for the next. */
  private async events(): Promise<Sent[]> {
    const file = await fsp.open(path.join(this.dir, 'trace.jsonl'), 'r');
    let text: string;
    try {
      const { size } = await file.stat();
      if (size <= this.at) return [];
      const { buffer, bytesRead } = await file.read(Buffer.alloc(size - this.at), 0, size - this.at, this.at);
      const end = buffer.subarray(0, bytesRead).lastIndexOf(10) + 1;
      this.at += end;
      text = buffer.toString('utf8', 0, end);
    } finally { await file.close(); }
    return text.split('\n').flatMap((line): Sent[] => {
      if (!/"(inference_started|codex_turn_ended)"/.test(line)) return [];
      const event: unknown = JSON.parse(line);
      const said = isRecord(event) && isRecord(event.payload) ? event.payload : {};
      if (said.type === 'codex_turn_ended') this.ended = str(said.codex_turn_id);
      const request = refOf(said.request_payload);
      return said.type === 'inference_started' && request ? [{ turn: str(said.codex_turn_id), request, prompt: refOf(said.prepared_prompt_payload) }] : [];
    });
  }

  /** A body's whole text: its own, or the pieces of it with its parts between them. */
  private async text(ref: Ref): Promise<string> {
    const needed = new Map<string, number>();
    const need = (one: Ref): void => { needed.set(one.id, one.shard); one.parts.forEach(need); };
    need(ref);
    const bodies = new Map([...this.bodies].filter(([id]) => needed.has(id)));
    const shards = new Set([...needed].filter(([id]) => !bodies.has(id)).map(([, shard]) => shard));
    for (const shard of shards) await shardBodies(path.join(this.dir, 'payloads', `${String(shard).padStart(6, '0')}.zst`), (id) => needed.has(id), bodies);
    if (ref.parts.length) this.bodies = bodies;
    const join = (one: Ref): string => {
      const own = bodies.get(one.id);
      if (own === undefined) throw new Error('a body is missing');
      if (!one.parts.length) return own;
      const pieces = JSON.parse(own) as string[];
      return pieces.map((piece, i) => piece + (i < one.parts.length ? join(one.parts[i]) : '')).join('');
    };
    return join(ref);
  }
}
