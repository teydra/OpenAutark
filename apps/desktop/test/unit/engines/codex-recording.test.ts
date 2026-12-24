// What the context view gets of a Codex turn (codex/recording.ts), against a scripted app-server that records its threads as
// Codex 0.180.0 does (CODEX_ROLLOUT_TRACE_ROOT): each request whole, the app's own record where Codex records none, and no
// recording left on disk once its thread or its process is gone. What a crash leaves: claude-bodies.test.ts (clearBodies).
// Owns: these assertions. Never starts a real binary.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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

// ------------------------------------------------------------------ the recording

test('codex recording: a request posted whole is read once, without what only the connection needs, and only in its own turn', async (t) => {
  const codex = new Recorder(folder(t));
  codex.sent('turn_1', posted('from before'));
  const recording = new ThreadRecording(codex.dir);
  assert.equal(await recording.newest('turn_1'), undefined, 'what stood there when the turn began is not its own');
  codex.sent('turn_1', posted('one'));
  codex.sent('turn_1', posted('one', 'two'));
  codex.sent('turn_9', posted('of another turn'));
  assert.deepEqual(await recording.newest('turn_1'), seen('one', 'two'), 'the newest of the turn');
  assert.equal(await recording.newest('turn_1'), undefined);
});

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

test("codex recording: a turn's first request goes on from an earlier turn, or from a request Codex doesn't record", async (t) => {
  const codex = new Recorder(folder(t));
  codex.sent('turn_1', whole(said('one')));
  codex.answered('resp_1', [reply('two')]);
  codex.sent('turn_1', delta('resp_1', said('three')));
  const line = codex.answer('resp_2', [reply('four')]);
  appendFileSync(codex.log, line.slice(0, 90));
  const second = new ThreadRecording(codex.dir); // the turn begins while Codex still writes down the answer before it
  appendFileSync(codex.log, line.slice(90));
  codex.sent('turn_2', delta('resp_2', said('five')));
  const five = [said('one'), reply('two'), said('three'), reply('four'), said('five')];
  assert.deepEqual(await second.newest('turn_2'), whole(...five));
  codex.answered('resp_3', [reply('six')]);
  codex.sent('turn_2', delta('resp_3', said('seven')));
  assert.deepEqual(await second.newest('turn_2'), whole(...five, reply('six'), said('seven')));

  const third = new ThreadRecording(codex.dir);
  const start = codex.body(JSON.stringify({ input: [said('a'), said('b'), { ...said('c'), id: 'not posted' }] }));
  codex.sent('turn_3', delta('resp_unrecorded', said('c')), { warmup_context_payload: start });
  assert.deepEqual(await third.newest('turn_3'), whole(said('a'), said('b'), said('c')), 'its whole input stands beside it; its end as it was posted');
  codex.answered('resp_4', [reply('d')]);
  codex.sent('turn_3', delta('resp_4', said('e')));
  codex.answered('resp_5', [reply('f')]);
  const fourth = new ThreadRecording(codex.dir);
  codex.sent('turn_4', delta('resp_5', said('g')));
  assert.deepEqual(await fourth.newest('turn_4'), whole(said('a'), said('b'), said('c'), reply('d'), said('e'), reply('f'), said('g')), 'also when an earlier turn began so');
});

test('codex recording: a warmup must cover the posted tail and leave no doubt about the ids before it', async (t) => {
  const codex = new Recorder(folder(t));
  const read = (input: unknown[]) => {
    const recording = new ThreadRecording(codex.dir);
    codex.sent('turn_1', delta('resp_warmup', said('b')), { warmup_context_payload: codex.body(JSON.stringify({ input })) });
    return recording.newest('turn_1');
  };
  assert.equal(await read([]), undefined, 'the recorded whole is shorter than its tail');
  for (const id of ['opaque', 'msg_', '_abc']) {
    assert.equal(await read([{ ...said('a'), id }, said('b')]), undefined, 'the id in the warmup may not have been posted');
  }
  const first = { ...said('a'), id: 'msg_abc' };
  assert.deepEqual(await read([first, { ...said('b'), id: 'opaque' }]), whole(first, said('b')), 'the tail is known from the actual request');
});

test('codex recording: what is not whole is not handed on, and a line still being written waits for the next look', async (t) => {
  const codex = new Recorder(folder(t));
  const recording = new ThreadRecording(codex.dir);
  const cut = (body: Ref): Ref => ({ ...body, capture: { status: 'truncated' } });
  appendFileSync(codex.log, codex.line('turn_1', cut(codex.body(JSON.stringify(posted('cut'))))));
  assert.equal(await recording.newest('turn_1'), undefined, 'Codex cut the body short');
  codex.answered('resp_1', [reply('to the cut one')]);
  codex.sent('turn_1', delta('resp_1', said('new')));
  assert.equal(await recording.newest('turn_1'), undefined, 'goes on from a request that was cut');
  codex.sent('turn_1', posted('whole'));
  codex.answered('resp_2', [], cut(codex.body(JSON.stringify({ output_items: [] }))));
  codex.sent('turn_1', delta('resp_2', said('new')));
  assert.equal(await recording.newest('turn_1'), undefined, 'goes on from an answer that was cut');
  codex.sent('turn_1', delta('resp_unknown', said('new')));
  assert.equal(await recording.newest('turn_1'), undefined, 'goes on from an answer nobody recorded');
  codex.sent('turn_1', delta('resp_3', said('new')));
  codex.answered('resp_3', [reply('to itself')]);
  assert.equal(await recording.newest('turn_1'), undefined, 'a log that names itself ends');
  const line = codex.line('turn_1', codex.body(JSON.stringify(posted('one'))));
  appendFileSync(codex.log, line.slice(0, 40));
  assert.equal(await recording.newest('turn_1'), undefined);
  appendFileSync(codex.log, line.slice(40));
  assert.deepEqual(await recording.newest('turn_1'), seen('one'));
  const next = codex.body(JSON.stringify(posted('one', 'two')));
  appendFileSync(codex.log, codex.line('turn_1', { ...next, shard: 2 }));
  await assert.rejects(recording.newest('turn_1'), /ENOENT/, 'named before its body is there');
  copyFileSync(path.join(codex.dir, 'payloads', '000001.zst'), path.join(codex.dir, 'payloads', '000002.zst'));
  assert.deepEqual(await recording.newest('turn_1'), seen('one', 'two'), 'the next look has it');
  assert.equal(await recording.newest('turn_1'), undefined, 'and only once');
  codex.answered('resp_4', [], { ...codex.body(JSON.stringify({ output_items: [reply('three')] })), shard: 3 });
  codex.sent('turn_1', delta('resp_4', said('four')));
  await assert.rejects(recording.newest('turn_1'), /ENOENT/, 'its request is there, the answer before it is not');
  copyFileSync(path.join(codex.dir, 'payloads', '000001.zst'), path.join(codex.dir, 'payloads', '000003.zst'));
  assert.deepEqual(await recording.newest('turn_1'), whole(said('one'), said('two'), reply('three'), said('four')), 'the next look has this one too');
  appendFileSync(codex.log, codex.line('turn_1', { raw_payload_id: 'raw_payload:99', shard: 1 }));
  await assert.rejects(recording.newest('turn_1'), /missing/);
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

test("codex requests: the app's own record stands in, once, when Codex records nothing, nothing readable, or no request of the turn", async (t) => {
  const opened = (root: string, threadId: string) => new Recorder(root, threadId);
  const broken = (root: string, threadId: string) => { const codex = opened(root, threadId); codex.ended = () => rmSync(codex.log, { force: true }); rmSync(codex.log); return codex; };
  for (const [name, script] of [['no folder', {}], ['no event log', { opened: broken }], ['no request', { opened }], ['no end of the turn either', { opened, turn: ({ done }: Turn) => done() }]] as const) {
    const h = setup(t, script);
    assert.equal((await h.run()).stop, 'done', name);
    assert.deepEqual(h.records.map(([kind, body]) => [kind, body.baseInstructions, body.method]), [['engine', 'STABLE', 'turn/start']], name);
  }
  const silent = setup(t, { opened });
  assert.equal((await silent.run({ onRequest: undefined })).stop, 'done', 'a turn nobody records');
});

test("codex requests: a recording that takes long to read holds the turn 2 s at most; the app's own record stands in, and what comes later is left out", async (t) => {
  const reads: Array<(body: Record<string, unknown>) => void> = [];
  t.mock.method(ThreadRecording.prototype, 'newest', () => new Promise((resolve) => { reads.push(resolve); }));
  const h = setup(t, { opened: (root, threadId) => new Recorder(root, threadId) });
  const from = performance.now();
  assert.equal((await h.run()).stop, 'done');
  const took = performance.now() - from;
  assert.ok(took >= 1_900 && took < 10_000, `${Math.round(took)} ms`);
  for (const resolve of reads) resolve(posted('late'));
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(h.records.map(([kind]) => kind), ['engine']);
  assert.equal(reads.length, 1, 'and nobody goes on looking');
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

test('codex requests: a thread that left the process takes its folder along; one opened again keeps the new one', async (t) => {
  const h = setup(t, { opened: (root, threadId) => new Recorder(root, threadId) });
  await h.run();
  const root = rootOf(h.calls[0]!);
  const [first] = readdirSync(root);
  const other = new Recorder(root, 'thr_2');
  const status = (type: string) => h.calls[0]!.child.send({ method: 'thread/status/changed', params: { threadId: 'thr_1', status: { type } } });
  status('idle');
  await new Promise((resolve) => setTimeout(resolve, 30));
  const again = new Recorder(root, 'thr_1'); // resumed before the notice of its leaving came
  status('notLoaded');
  await untilSeen(() => !existsSync(path.join(root, first!)), 'the old folder gone');
  assert.deepEqual(readdirSync(root).sort(), [path.basename(other.dir), path.basename(again.dir)].sort());
  status('notLoaded');
  await untilSeen(() => !existsSync(again.dir), 'the thread is gone for good');
  assert.deepEqual(readdirSync(root), [path.basename(other.dir)]);
  await h.engine.dispose();
  assert.deepEqual(readdirSync(h.temp), [], 'nothing stays after the app');
});

test('codex requests: a thread whose recording is nearly full opens anew for its next turn, so Codex goes on recording it', async (t) => {
  let codex: Recorder | undefined;
  const h = setup(t, { opened: (root, threadId) => codex = new Recorder(root, threadId) });
  const { session } = await h.run();
  await h.run({ session });
  assert.deepEqual([h.sent('thread/unsubscribe'), h.sent('thread/resume')], [0, 0], 'it stays in memory');
  for (codex!.shard = 1; codex!.shard <= 8; codex!.shard++) codex!.body('{}');
  await h.run({ session });
  assert.deepEqual([h.sent('thread/unsubscribe'), h.sent('thread/resume')], [1, 1]);
});

test('codex requests: without a temp folder of the company nothing is recorded', async (t) => {
  const { spawn, calls } = fakeSpawn(({ child }) => { child.onLine = (msg) => { if (msg.id !== undefined) child.send({ id: msg.id, error: { code: 1, message: 'nope' } }); }; });
  const engine = new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/engine-cwd', version: '0.2.0', realpath: async (dir) => dir });
  t.after(() => engine.dispose());
  await engine.run(turnInput().input).catch(() => undefined);
  assert.equal(calls[0]!.options.env?.CODEX_ROLLOUT_TRACE_ROOT, undefined);
});
