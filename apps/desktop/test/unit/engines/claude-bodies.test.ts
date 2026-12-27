// What the context view gets of a Claude Code turn (claude/bodies.ts), against the scripted CLI with in-memory files: the
// request body the CLI wrote itself, only the agent's own one, the app's own record when the CLI writes none, the summaries of
// its thoughts, which the CLI leaves out of what it writes, and no body left on disk after the turn – nor, on a real disk, after a crash: the next start deletes what it left, and only that.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clearBodies } from '../../../src/runtime/engines/claude/bodies.ts';
import { ClaudeEngine } from '../../../src/runtime/engines/claude/engine.ts';
import { CORE_TOOLS } from '../../../src/runtime/engines/claude/lean.ts';
import { fakeFinder, fakeSpawn, helpAnswered, memoryFiles, testSupervisor, turnInput, type SpawnCall } from './fakes.ts';
import { BASE_ENV, claudeAccount, claudeSetup, until, TEMP } from './claude-fixture.ts';

type Setup = ReturnType<typeof claudeSetup>;
const started = { type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 1 } } } };
const ok = (session: string) => ({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', session_id: session });
const folderOf = (call: SpawnCall) => String(call.options.env?.OTEL_LOG_RAW_API_BODIES ?? '').replace(/^file:/, '');

const agents = (text: string) => ({ model: 'claude-opus-5-5', max_tokens: 32_000, metadata: { user_id: 'acc-1' }, system: [{ type: 'text', text: 'STABLE' }], tools: [{ name: 'Read', description: 'Reads a file', input_schema: {} }, { name: 'mcp__workforce__chat__send' }], messages: [{ role: 'user', content: text }] });
const search = { model: 'claude-opus-5-5', tool_choice: { type: 'tool', name: 'web_search' }, system: [], tools: [{ type: 'web_search_20250305', name: 'web_search' }], messages: [{ role: 'user', content: 'Perform a web search' }] };
/** What the view gets of it: everything but the account's ids. */
const seen = (text: string) => { const { metadata: _ids, ...request } = agents(text); return ['http', request]; };

const writes = (h: Setup, call: SpawnCall, name: string, body: unknown) => { h.disk.set(path.join(folderOf(call), name), typeof body === 'string' ? body : JSON.stringify(body)); };
function turn(patch: Record<string, unknown> = {}) {
  const records: Array<[string, any]> = [];
  return { records, input: turnInput({ model: 'claude-opus-5-5', account: claudeAccount(), onRequest: (boundary: string, body: unknown) => { records.push([boundary, body]); }, ...patch }).input };
}

test('claude bodies: the request is recorded whole, as Claude Code wrote it, and its folder goes with the turn', async () => {
  const h: Setup = claudeSetup({ turn: (call, session) => { writes(h, call, 'a.request.json', agents('hello')); writes(h, call, 'index.jsonl', '{}'); return [started, ok(session)]; } });
  const { input, records } = turn();
  assert.equal((await h.engine.run(input)).stop, 'done');
  const folder = folderOf(h.cli.of('turn')[0]);
  assert.ok(folder.startsWith(path.join(TEMP, 'claude-run_1-')), 'a folder of this turn in the temp dir');
  assert.deepEqual(records, [seen('hello')], 'once, without the account id');
  assert.equal(h.disk.size, 0, 'no body stays on disk');
  assert.ok(h.removed.includes(folder));
  await h.engine.dispose();
});

test('claude bodies: each model request brings its own body while the turn runs; one sent after the last answer is read at the end', async () => {
  const h: Setup = claudeSetup({ exit: false, turn: (call) => { writes(h, call, 'z.request.json', agents('one')); return [started]; } });
  const { input, records } = turn();
  const running = h.engine.run(input);
  await until(() => records.length === 1);
  const [call] = h.cli.of('turn');
  writes(h, call, 'b.request.json', agents('two'));
  call.child.send(started);
  await until(() => records.length === 2);
  writes(h, call, 'a.request.json', agents('three'));
  call.child.send({ ...ok(''), subtype: 'error_during_execution', is_error: true, result: 'API Error: 529 overloaded' });
  await running;
  assert.deepEqual(records, [seen('one'), seen('two'), seen('three')]);
  writes(h, call, 'late.request.json', agents('late'));
  call.child.exit(0);
  await until(() => h.disk.size === 0);
  assert.equal(h.disk.size, 0, 'what a CLI writes after its turn goes once it ended');
  assert.equal(records.length, 3);
  await h.engine.dispose();
});

test("claude bodies: a body the CLI is still writing when the answer begins is waited for, not replaced by the app's record", async () => {
  const h: Setup = claudeSetup({ exit: false, turn: (call) => { writes(h, call, 'a.request.json', '{"system":['); return [started]; } });
  const { input, records } = turn();
  const running = h.engine.run(input);
  await until(() => h.cli.of('turn').length === 1);
  const [call] = h.cli.of('turn');
  await until(() => records.length > 0); // the look at the answer's begin finds half a body: nothing is recorded yet
  writes(h, call, 'a.request.json', agents('one'));
  call.child.send(ok(''));
  call.child.exit(0);
  await running;
  assert.deepEqual(records, [seen('one')]);
  await h.engine.dispose();
});

test("claude bodies: the web search's own request is not the agent's, and a file that can't be read yet waits for the next request", async () => {
  const h: Setup = claudeSetup({ turn: (call, session) => {
    writes(h, call, 'a.request.json', agents('hello'));
    writes(h, call, 'b.request.json', search);
    writes(h, call, 'c.request.json', '{"system": [');
    return [started, ok(session)];
  } });
  const { input, records } = turn();
  await h.engine.run(input);
  assert.deepEqual(records, [seen('hello')]);
  await h.engine.dispose();
});

test('claude bodies: a request that sends only what is new is recorded whole – the request before, its answer and the new messages', async () => {
  const h: Setup = claudeSetup({ exit: false, turn: (call) => { writes(h, call, 'z.request.json', agents('one')); return [started]; } });
  const { input, records } = turn();
  const running = h.engine.run(input);
  await until(() => records.length === 1);
  const [call] = h.cli.of('turn');
  const index: string[] = [];
  const asked = (n: number) => ({ role: 'assistant', content: [{ type: 'tool_use', id: `t${n}`, name: 'Read', input: {} }] });
  const result = (n: number) => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${n}`, content: 'text' }] });
  const note = { role: 'system', content: 'A note', clear_at: 'next_user_message' };
  const answers = (n: number, request: string) => {
    index.push(JSON.stringify({ message_id: `msg_${n}`, request_file: request, response_file: `req_${n}.response.json` }));
    writes(h, call, 'index.jsonl', `${index.join('\n')}\n`);
    writes(h, call, `req_${n}.response.json`, { id: `msg_${n}`, ...asked(n), usage: { input_tokens: 1 } });
  };
  const next = (n: number, ...messages: unknown[]) => ({ model: 'claude-opus-5-5', system: [{ type: 'text', text: 'billing' }], messages, previous_message_id: `msg_${n}` });
  const whole = (...messages: unknown[]) => { const { metadata: _ids, messages: first, ...request } = agents('one'); return ['http', { ...request, messages: [...first, ...messages] }]; };

  answers(1, 'z.request.json');
  writes(h, call, 'y.request.json', next(1, result(1), note));
  call.child.send(started);
  await until(() => records.length === 2);
  assert.deepEqual(records[1], whole(asked(1), result(1), note));
  assert.ok(![...h.disk.keys()].some((file) => file.endsWith('req_1.response.json')), 'the answer it took goes from the disk');

  // Sent again after an error: the same request, not its messages twice. A search in between is not the agent's.
  writes(h, call, 'x.request.json', next(1, result(1), note));
  writes(h, call, 'w.request.json', search);
  call.child.send(started);
  await until(() => records.length === 3);
  assert.deepEqual(records[2], records[1]);

  answers(2, 'x.request.json');
  writes(h, call, 'v.request.json', next(2, result(2)));
  call.child.send(started);
  await until(() => records.length === 4);
  assert.deepEqual(records[3], whole(asked(1), result(1), asked(2), result(2)), 'the note is gone with the next user message');

  // One that goes on from another request's answer, or from one nobody wrote down, is not put together.
  answers(3, 'w.request.json');
  writes(h, call, 'u.request.json', next(3, result(3)));
  writes(h, call, 't.request.json', next(9, result(9)));
  call.child.send(ok(''));
  call.child.exit(0);
  await running;
  assert.equal(records.length, 4);
  await until(() => h.disk.size === 0);
  await h.engine.dispose();
});

test("claude bodies: a Claude Code that writes none leaves the app's own record, once, at the first model request", async () => {
  const h: Setup = claudeSetup({ turn: (_call, session) => [started, started, ok(session)] });
  const { input, records } = turn();
  await h.engine.run(input);
  assert.equal(records.length, 1);
  assert.equal(records[0][0], 'engine');
  assert.equal(records[0][1].system, 'STABLE');
  assert.deepEqual(records[0][1].builtIn, [...CORE_TOOLS]);
  assert.equal(records[0][1].stdin.message.content.at(-1).text, 'hello');
  await h.engine.dispose();
});

for (const init of [false, true]) test(`claude bodies: result after exit ${init ? "with" : "without"} prior init records the app request once`, async () => {
  const { files, removed } = memoryFiles();
  const cli = fakeSpawn((call) => {
    if (helpAnswered(call)) return;
    const { child } = call;
    child.onLine = (message) => {
      if (message.type !== 'user') return;
      if (init) child.send({ type: 'system', subtype: 'init', session_id: 'session' });
      child.exitCode = 0;
      child.emit('exit', 0, null);
      setImmediate(() => {
        child.send(ok('session'));
        child.stdout.end();
        child.emit('close', 0, null);
      });
    };
  });
  const engine = new ClaudeEngine({ supervisor: testSupervisor(cli.spawn), finder: fakeFinder({ claude: '/fake-bin/claude' }), files, tempDir: TEMP, env: BASE_ENV });
  const { input, records } = turn();
  assert.equal((await engine.run(input)).stop, 'done');
  assert.deepEqual(records.map(([boundary]) => boundary), ['engine']);
  assert.equal(records[0][1].stdin.message.content.at(-1).text, 'hello');
  assert.ok(removed.includes(folderOf(cli.calls.at(-1)!)));
  await engine.dispose();
});

test('claude bodies: a successful result without a stream still prefers the provider request to the app record', async () => {
  const h: Setup = claudeSetup({ turn: (call, session) => { writes(h, call, 'a.request.json', agents('provider input')); return [ok(session)]; } });
  const { input, records } = turn();
  assert.equal((await h.engine.run(input)).stop, 'done');
  assert.deepEqual(records, [seen('provider input')]);
  await h.engine.dispose();
});

test('claude bodies: a turn that never reached the model records nothing; one nobody records asks for no bodies', async () => {
  const h = claudeSetup({ turn: () => [] }); // exits after init without a stream or a result
  const { input, records } = turn();
  assert.equal((await h.engine.run(input)).stop, 'error');
  assert.deepEqual(records, []);
  await h.engine.run(turn({ onRequest: undefined }).input);
  assert.equal(h.cli.of('turn')[1].options.env?.OTEL_LOG_RAW_API_BODIES, undefined);
  await h.engine.dispose();
});

/** A thought in a request as the CLI writes it down, and as the view gets it. */
const hidden = (signature: string) => ({ type: 'thinking', thinking: '<REDACTED>', signature });
const told = (signature: string, summary: string) => ({ type: 'thinking', thinking_summary: summary, signature });
/** The same thought in the stream: its summary in pieces, then its signature. */
const thinks = (signature: string, ...pieces: string[]) => [
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
  ...pieces.map((thinking) => ({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking } })),
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature } },
  { type: 'content_block_stop', index: 0 },
].map((event) => ({ type: 'stream_event', event }));
const said = (...content: unknown[]) => ({ role: 'assistant', content });
/** A request after `messages`: what the CLI writes down, and what the view gets of the same one. */
const after = (...messages: unknown[]) => { const request = agents('hello'); return { ...request, messages: [...request.messages, ...messages] }; };
const viewed = (...messages: unknown[]) => { const { metadata: _ids, ...request } = after(...messages); return ['http', request]; };
/** The account's home holds the transcripts given here, in one project folder; `reads` names each one that was read. */
function transcripts(h: Setup) {
  const projects = path.join(claudeAccount().home, 'projects'), reads: string[] = [];
  const { readFile } = h.files;
  h.files.folders = async (dir) => (dir === projects ? ['C--work'] : []);
  h.files.size = async (file) => h.disk.get(file)?.length;
  h.files.readFile = async (file) => { if (file.endsWith('.jsonl') && file.startsWith(projects)) reads.push(path.basename(file, '.jsonl')); return readFile(file); };
  return { reads, at: (id: string) => path.join(projects, 'C--work', `${id}.jsonl`), put: (id: string, ...lines: unknown[]) => { h.disk.set(path.join(projects, 'C--work', `${id}.jsonl`), lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n')); } };
}

test("claude bodies: a thought of this turn has the summary the stream brought, under a name that says so; one nobody summed up stays as the CLI wrote it", async () => {
  const h: Setup = claudeSetup({ exit: false, turn: (call) => { writes(h, call, 'a.request.json', agents('hello')); return [started, ...thinks('sig-1', 'I look ', 'it up.'), ...thinks('sig-2')]; } });
  const { input, records } = turn();
  const running = h.engine.run(input);
  await until(() => records.length === 1);
  const [call] = h.cli.of('turn');
  const text = { type: 'text', text: 'One moment.' };
  writes(h, call, 'b.request.json', after(said(hidden('sig-1'), text), said(hidden('sig-2')), said(hidden('sig-3')), { role: 'user', content: '<REDACTED>' }));
  call.child.send(started);
  await until(() => records.length === 2);
  call.child.send(ok(''));
  call.child.exit(0);
  await running;
  assert.deepEqual(records[1], viewed(said(told('sig-1', 'I look it up.'), text), said(hidden('sig-2')), said(hidden('sig-3')), { role: 'user', content: '<REDACTED>' }));
  assert.deepEqual(Object.keys(records[1]![1].messages[1].content[0]), ['type', 'thinking_summary', 'signature'], 'in the place of the text');
  await h.engine.dispose();
});

test('claude bodies: a thought of an earlier turn has its summary from the transcript of the session the turn resumes, read once', async () => {
  const big = 'x'.repeat(5 * 1024 * 1024);
  const h: Setup = claudeSetup({ turn: (call, session) => {
    for (const name of ['a', 'b']) writes(h, call, `${name}.request.json`, name === 'a' ? after(said(hidden('sig-1')), said(hidden('sig-2'))) : after(said(hidden('sig-1')), said(hidden('sig-2')), said(hidden('sig-9'))));
    return [started, started, ok(session)];
  } });
  const { reads, put } = transcripts(h);
  const first = await h.engine.run(turn().input);
  assert.deepEqual(reads, [], 'a new session goes on from no transcript');
  const ref = first.session!.ref;
  put(ref, { type: 'user', message: { role: 'user', content: 'hello' } },
    { type: 'assistant', message: said({ type: 'thinking', thinking: 'Größe 😀\nzwei', signature: 'sig-1' }) }, { type: 'user', message: { role: 'user', content: big } },
    '{"half":"signature", "signature"', { type: 'assistant', message: said({ type: 'thinking', thinking: 'And then.', signature: 'sig-2' }, { type: 'thinking', thinking: '', signature: 'sig-9' }) });
  const { input, records } = turn({ session: { ref, generation: 1 } });
  assert.equal((await h.engine.run(input)).stop, 'done');
  assert.deepEqual(records.at(-1), viewed(said(told('sig-1', 'Größe 😀\nzwei')), said(told('sig-2', 'And then.')), said(hidden('sig-9'))));
  assert.deepEqual(reads, [ref], 'once, although one thought stayed without a summary');
  await h.engine.dispose();
});

test("claude bodies: a split's first turn finds the thoughts in the transcript of the session it is forked from, also from another folder", async () => {
  for (const cwd of ['/work', '/work/.worktrees/wf-split-1']) {
    const h: Setup = claudeSetup({ turn: (call, session) => { writes(h, call, 'a.request.json', after(said(hidden('sig-1')))); return [started, ok(call.args.includes('--session-id') ? call.args[call.args.indexOf('--session-id') + 1]! : session)]; } });
    const { reads, put } = transcripts(h);
    const parent = (await h.engine.run(turn().input)).session!.ref;
    put(parent, { type: 'assistant', message: said({ type: 'thinking', thinking: 'I share it out.', signature: 'sig-1' }) });
    const fork = await h.engine.fork({ runId: 'run_w1', agentId: 'ag_1', account: claudeAccount(), parentRef: parent, cwd, model: 'claude-opus-5-5' });
    const { input, records } = turn({ runId: 'run_w1', cwd, session: { ref: fork.ref, generation: 1 } });
    await h.engine.run(input);
    assert.deepEqual(records.at(-1), viewed(said(told('sig-1', 'I share it out.'))), cwd);
    assert.deepEqual(reads, [parent]);
    await h.engine.dispose();
  }
});

test('claude bodies: a transcript that is gone or cannot be read leaves the thoughts as the CLI wrote them; the turn and the record go on', async () => {
  for (const broken of [true, false]) {
    const h: Setup = claudeSetup({ turn: (call, session) => { writes(h, call, 'a.request.json', after(said(hidden('sig-1')))); return [started, ok(session)]; } });
    const { put, at } = transcripts(h);
    const ref = (await h.engine.run(turn().input)).session!.ref;
    const { readFile } = h.files;
    if (broken) {
      put(ref, { type: 'assistant', message: said({ type: 'thinking', thinking: 'Hm.', signature: 'sig-1' }) });
      h.files.readFile = async (file) => { if (file === at(ref)) throw new Error('EBUSY'); return readFile(file); };
    }
    const { input, records } = turn({ session: { ref, generation: 1 } });
    assert.equal((await h.engine.run(input)).stop, 'done');
    assert.deepEqual(records, [viewed(said(hidden('sig-1')))]);
    await h.engine.dispose();
  }
});

/** A data folder as a crash leaves it: `left` are bodies of two turns and a Codex process's recording (codex/recording.ts); `at` makes a file with its folders. */
function crashed(t: TestContext) {
  const data = mkdtempSync(path.join(os.tmpdir(), 'wf-bodies-'));
  t.after(() => rmSync(data, { recursive: true, force: true, maxRetries: 5 }));
  const temp = path.join(data, 'tmp');
  const at = (...names: string[]) => { const file = path.join(...names); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, 'hunter2'); return file; };
  const left = ['claude-run_1-0a1b2c3d.bodies', 'claude-run_01KC-x-ffffffff.bodies', 'codex-acc_1-0a1b2c3d.trace'].map((name) => path.join(temp, name));
  for (const dir of left) at(dir, 'a.request.json');
  const running = (pid: number) => writeFileSync(path.join(data, 'runtime.json'), JSON.stringify({ port: 4100, token: 'token', pid }));
  return { data, temp, at, left, running };
}

test('claude bodies: a start deletes the folders a crash left, and nothing else in the temp folder', (t) => {
  const { data, temp, at, left } = crashed(t);
  const keep = [
    at(temp, 'claude-run_1-0a1b2c3d.prompt.md'), at(temp, 'claude-run_1-0a1b2c3d.bodies.txt', 'a.request.json'), at(temp, 'claude-run_1.bodies', 'a.request.json'),
    at(temp, 'my-claude-run_1-0a1b2c3d.bodies', 'a.request.json'), at(temp, 'claude-run_2-0a1b2c3d.bodies'), // the last one is a file of that name
    at(temp, 'codex-audio-0a1b2c3d.wav'), at(temp, 'codex-acc_1-0a1b2c3d.trace.txt', 'trace.jsonl'),
    at(temp, 'other', 'claude-run_1-0a1b2c3d.bodies', 'a.request.json'), at(data, 'claude-run_1-0a1b2c3d.bodies', 'a.request.json'),
  ];
  const target = at(data, 'elsewhere', 'a.request.json'), link = path.join(temp, 'claude-run_3-0a1b2c3d.bodies');
  symlinkSync(path.dirname(target), link, 'junction');
  clearBodies(temp, data);
  assert.deepEqual(left.map((dir) => existsSync(dir)), [false, false, false]);
  assert.deepEqual([...keep, target, link].filter((file) => !existsSync(file)), [], 'a link is not followed, and stays');
  clearBodies(path.join(data, 'missing'), data); // no temp folder yet: nothing to do
});

test('claude bodies: never through a link in place of tmp, even with the exact names a crash would leave', (t) => {
  const { data } = crashed(t);
  const other = crashed(t);
  const link = path.join(data, 'linked-tmp');
  symlinkSync(other.temp, link, 'junction');
  clearBodies(link, data);
  assert.deepEqual(other.left.filter((file) => !existsSync(file)), []);
});

test('claude bodies: while another runtime runs on this data folder its turns keep their bodies; an ended one, or this one, holds none back', (t) => {
  const { data, temp, left, running } = crashed(t);
  running(process.ppid); // a process that runs and is not this one
  clearBodies(temp, data);
  assert.deepEqual(left.map((dir) => existsSync(dir)), [true, true, true]);
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  running(gone);
  clearBodies(temp, data);
  assert.deepEqual(left.map((dir) => existsSync(dir)), [false, false, false]);
  mkdirSync(left[0]!);
  running(process.pid); // the system gave this process the number of the one that crashed
  clearBodies(temp, data);
  assert.equal(existsSync(left[0]!), false);
});
