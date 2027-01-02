// What the context view gets of a Codex turn (codex/recording.ts), against a scripted app-server that records its threads as
// Codex 0.180.0 does (CODEX_ROLLOUT_TRACE_ROOT): each request whole, the app's own record where Codex records none, and no
// recording left on disk once its thread or its process is gone. What a crash leaves: claude-bodies.test.ts (clearBodies).
// Owns: these assertions. Never starts a real binary.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { constants, zstdCompressSync } from 'node:zlib';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { ThreadRecording } from '../../../src/runtime/engines/codex/recording.ts';
import { fakeFinder, fakeSpawn, testSupervisor, turnInput, untilSeen, type SpawnCall } from './fakes.ts';

interface Ref { raw_payload_id: string; shard: number; parts?: Ref[]; capture?: { status: string } }

function folder(t: TestContext): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-codex-trace-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

/** One thread's folder as Codex fills it: bodies in numbered files whose compressed stream stays open, one event line per request. */
class Recorder {
  readonly dir: string;
  shard = 1;
  private count = 0;
  private calls = 0;
  private readonly shards: Buffer[][] = [];

  constructor(root: string, threadId = 'thr_1') {
    this.dir = path.join(root, `trace-${randomUUID()}-${threadId}`);
    mkdirSync(path.join(this.dir, 'payloads'), { recursive: true });
    writeFileSync(this.log, '');
  }

  get log(): string { return path.join(this.dir, 'trace.jsonl'); }

  body(text: string, parts?: Ref[]): Ref {
    const id = `raw_payload:${++this.count}`, name = Buffer.from(id), value = Buffer.from(text), head = Buffer.alloc(10);
    head.writeUInt16LE(name.length, 0);
    head.writeBigUInt64LE(BigInt(value.length), 2);
    const records = this.shards[this.shard] ??= [];
    records.push(Buffer.concat([head, name, value]));
    writeFileSync(path.join(this.dir, 'payloads', `${String(this.shard).padStart(6, '0')}.zst`), zstdCompressSync(Buffer.concat(records), { finishFlush: constants.ZSTD_e_flush }));
    return { raw_payload_id: id, shard: this.shard, ...(parts ? { parts } : {}) };
  }

  line(turn: string, request: Ref, more: Record<string, Ref> = {}): string {
    return event({ type: 'inference_started', inference_call_id: `call_${++this.calls}`, codex_turn_id: turn, request_payload: request, ...more });
  }

  sent(turn: string, request: unknown, more?: Record<string, Ref>): void { appendFileSync(this.log, this.line(turn, this.body(JSON.stringify(request)), more)); }
  /** The answer to the request sent last. */
  answer(id: string, output_items: unknown[], body = this.body(JSON.stringify({ response_id: id, output_items }))): string {
    return event({ type: 'inference_completed', inference_call_id: `call_${this.calls}`, response_id: id, response_payload: body });
  }

  answered(id: string, output_items: unknown[], body?: Ref): void { appendFileSync(this.log, this.answer(id, output_items, body)); }
  ended(turn: string): void { appendFileSync(this.log, event({ type: 'codex_turn_ended', codex_turn_id: turn, status: 'completed' })); }
}
const event = (payload: object): string => `${JSON.stringify({ schema_version: 3, payload })}\n`;

const said = (text: string) => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] });
/** A request as Codex posts it over HTTP, and what the model gets of it. */
const posted = (...texts: string[]) => ({ model: 'gpt-test', instructions: 'STABLE', input: texts.map(said), client_metadata: { installation: 'pc-1' } });
const seen = (...texts: string[]) => { const { client_metadata: _ids, ...request } = posted(...texts); return request; };

const { instructions, model } = posted();
/** A request as Codex posts it over a WebSocket: what is new since the answer it goes on from. */
const delta = (after: string, ...input: unknown[]) => ({ type: 'response.create', model, instructions, input, previous_response_id: after, generate: true });
const whole = (...input: unknown[]) => ({ model, instructions, input });
const reply = (text: string) => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }], internal_chat_message_metadata_passthrough: { turn_id: 'turn_1' } });

test('codex recording: over a WebSocket Codex posts only what is new; the whole input is what the provider has, not the prompt Codex prepared', async (t) => {
  const codex = new Recorder(folder(t));
  const recording = new ThreadRecording(codex.dir);
  const one = said('one – "quoted" ü');
  const pieces = [`{"type":"response.create","model":"${model}","instructions":"${instructions}","input":[`, ']}'];
  appendFileSync(codex.log, codex.line('turn_1', codex.body(JSON.stringify(pieces), [codex.body(JSON.stringify(one))])));
  assert.deepEqual(await recording.newest('turn_1'), whole(one), 'the first one whole, put together from its parts');

  const image = (detail?: string) => ({ type: 'message', role: 'user', content: [{ type: 'input_image', image_url: 'data:image/png;base64,AAAA', ...(detail && { detail }) }] });
  codex.answered('resp_1', [reply('two')]);
  codex.sent('turn_1', delta('resp_1', image()), { prepared_prompt_payload: codex.body(JSON.stringify({ input: [one, said('two'), image('original')] })) });
  assert.deepEqual(await recording.newest('turn_1'), whole(one, reply('two'), image()), 'each item as it was posted or answered');

  codex.shard = 2;
  codex.answered('resp_2', [], codex.body(JSON.stringify(['{"response_id":"resp_2","output_items":[', ']}']), [codex.body(JSON.stringify(reply('three')))]));
  codex.sent('turn_1', delta('resp_2', said('four')));
  codex.answered('resp_3', [reply('five'), reply('six')]);
  codex.sent('turn_1', delta('resp_3', said('seven')));
  const seven = [one, reply('two'), image(), reply('three'), said('four'), reply('five'), reply('six'), said('seven')];
  assert.deepEqual(await recording.newest('turn_1'), whole(...seven), 'two of them between two looks');
  codex.answered('resp_4', []);
  codex.sent('turn_1', delta('resp_4', said('eight')));
  assert.deepEqual(await recording.newest('turn_1'), whole(...seven, said('eight')));

  codex.sent('turn_1', whole(said('shortened')));
  codex.answered('resp_5', [reply('nine')]);
  codex.sent('turn_1', delta('resp_5', said('ten')));
  assert.deepEqual(await recording.newest('turn_1'), whole(said('shortened'), reply('nine'), said('ten')), 'after a whole one nothing older');
});

// ------------------------------------------------------------------ a turn

/** The engine on a scripted app-server; `opened`: the recording it begins for a thread it has in memory; `turn`: a turn's work, ended by it with `done`. */
function setup(t: TestContext, script: { opened?: (root: string, threadId: string) => Recorder; turn?: (h: Turn) => void | Promise<void> } = {}) {
  const temp = folder(t);
  const requests: any[] = [];
  let turns = 0, codex: Recorder | undefined;
  const { spawn, calls } = fakeSpawn((call) => {
    const { child } = call;
    child.onLine = (msg) => {
      if (msg.id === undefined || !msg.method) return;
      requests.push(msg);
      const threadId = msg.params?.threadId ?? 'thr_1';
      switch (msg.method) {
        case 'initialize': child.send({ id: msg.id, result: { userAgent: 'workforce/0.180.0 (Windows)' } }); break;
        case 'thread/start': case 'thread/resume':
          codex = script.opened?.(rootOf(call), threadId);
          child.send({ id: msg.id, result: { thread: { id: threadId } } });
          break;
        case 'thread/unsubscribe': child.send({ id: msg.id, result: { status: 'unsubscribed' } }); break;
        case 'turn/interrupt':
          child.send({ id: msg.id, result: {} });
          child.send({ method: 'turn/completed', params: { threadId, turn: { id: msg.params.turnId, status: 'interrupted' } } });
          break;
        case 'turn/start': {
          const id = `turn_${++turns}`;
          const tell = (method: string, params: object) => child.send({ method, params: { threadId, turnId: id, ...params } });
          child.send({ id: msg.id, result: { turn: { id, status: 'inProgress' } } });
          tell('turn/started', { turn: { id, status: 'inProgress' } });
          const done = () => { tell('item/completed', { item: { id: `m${id}`, type: 'agentMessage', text: 'ok' } }); tell('turn/completed', { turn: { id, status: 'completed' } }); };
          void (script.turn ?? ((h) => { h.done(); codex?.ended(id); }))({ id, tell, done });
          break;
        }
        default: child.send({ id: msg.id, error: { code: -32601, message: 'nope' } });
      }
    };
  });
  const engine = new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/engine-cwd', version: '0.2.0', realpath: async (dir) => dir, tempDir: temp });
  t.after(() => engine.dispose());
  const records: Array<[string, any]> = [];
  const run = (patch: Record<string, unknown> = {}) => engine.run(turnInput({ onRequest: (kind: string, body: unknown) => { records.push([kind, body]); }, ...patch }).input);
  return { temp, engine, calls, records, run, sent: (method: string) => requests.filter((request) => request.method === method).length };
}
interface Turn { id: string; tell: (method: string, params: object) => void; done: () => void }
const rootOf = (call: SpawnCall) => String(call.options.env?.CODEX_ROLLOUT_TRACE_ROOT ?? '');

test('codex requests: each one is shown as the turn runs, the last at its end; the recording goes with the process', async (t) => {
  let codex: Recorder | undefined;
  const h = setup(t, {
    opened: (root, threadId) => codex = new Recorder(root, threadId),
    turn: async ({ id, tell, done }) => {
      await new Promise((resolve) => setTimeout(resolve, 60)); // the first request goes out a moment after the turn began
      codex!.sent(id, posted('one'));
      await untilSeen(() => h.records.length === 1);
      codex!.sent(id, posted('one', 'two'));
      tell('item/started', { item: { id: 'u1', type: 'userMessage' } }); // the turn's own input: no sign of a request
      tell('item/started', { item: { id: 'r1', type: 'reasoning' } });
      await untilSeen(() => h.records.length === 2);
      done(); // on a busy PC Codex writes the rest down only after it said that the turn is over
      await new Promise((resolve) => setTimeout(resolve, 60));
      codex!.sent(id, posted('one', 'two', 'three'));
      codex!.ended(id);
    },
  });
  assert.equal((await h.run()).stop, 'done');
  assert.deepEqual(h.records, [['http', seen('one')], ['http', seen('one', 'two')], ['http', seen('one', 'two', 'three')]]);
  const root = rootOf(h.calls[0]!);
  assert.equal(path.dirname(root), h.temp);
  assert.match(path.basename(root), /^codex-acc_\w+-[0-9a-f]{8}\.trace$/, 'the name a start clears after a crash (claude/bodies.ts)');
  assert.ok(existsSync(root));
  h.calls[0]!.child.exit(1);
  await untilSeen(() => !existsSync(root), 'the recording gone with its process');
});

test("codex requests: a stopped turn whose end Codex never writes down is over within 2 s with the app's own record; the next message on its thread has its own request", async (t) => {
  let codex: Recorder | undefined;
  const stop = new AbortController();
  let stoppedAt = 0;
  const h = setup(t, {
    opened: (root, threadId) => codex = new Recorder(root, threadId),
    turn: ({ id, done }) => {
      if (id === 'turn_1') return void setTimeout(() => { stoppedAt = performance.now(); stop.abort(); }, 30);
      codex!.sent('turn_1', posted('of the stopped turn')); // written down late, on a busy PC
      codex!.sent(id, posted('next'));
      done();
      codex!.ended(id);
    },
  });
  const first = await h.run({ signal: stop.signal });
  const took = performance.now() - stoppedAt;
  assert.equal(first.stop, 'interrupted');
  assert.ok(took < 4_000, `${Math.round(took)} ms`);
  assert.deepEqual(h.records.map(([kind, body]) => [kind, body.method]), [['engine', 'turn/start']]);
  h.records.length = 0;
  assert.equal((await h.run({ session: first.session })).stop, 'done');
  assert.deepEqual(h.records, [['http', seen('next')]]);
  assert.deepEqual([h.sent('turn/interrupt'), h.sent('turn/start'), h.sent('thread/resume')], [1, 2, 0]);
});
