// What the context view gets of a Claude Code turn (claude/bodies.ts), against the scripted CLI with in-memory files: the
// request body the CLI wrote itself, only the agent's own one, the app's own record when the CLI writes none, the summaries of
// its thoughts, which the CLI leaves out of what it writes, and no body left on disk after the turn – nor, on a real disk, after a crash: the next start deletes what it left, and only that.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clearBodies } from '../../../src/runtime/engines/claude/bodies.ts';
import { turnInput, type SpawnCall } from './fakes.ts';
import { claudeAccount, claudeSetup, until } from './claude-fixture.ts';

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
