// What the context view gets of a Claude Code turn (claude/bodies.ts), against the scripted CLI with in-memory files: the
// request body the CLI wrote itself, only the agent's own one, the app's own record when the CLI writes none, and no body
// left on disk after the turn.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { CORE_TOOLS } from '../../../src/runtime/engines/claude/lean.ts';
import { turnInput, type SpawnCall } from './fakes.ts';
import { claudeAccount, claudeSetup, until, TEMP } from './claude-fixture.ts';

type Setup = ReturnType<typeof claudeSetup>;
const started = { type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 1 } } } };
const ok = (session: string) => ({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', session_id: session });
const folderOf = (call: SpawnCall) => String(call.options.env?.OTEL_LOG_RAW_API_BODIES ?? '').replace(/^file:/, '');

const agents = (text: string) => ({ model: 'claude-opus-5-5', max_tokens: 32_000, metadata: { user_id: 'acc-1' }, system: [{ type: 'text', text: 'STABLE' }], tools: [{ name: 'Read', description: 'Reads a file', input_schema: {} }, { name: 'mcp__workforce__chat__send' }], messages: [{ role: 'user', content: text }] });
const search = { model: 'claude-opus-5-5', tool_choice: { type: 'tool', name: 'web_search' }, system: [], tools: [{ type: 'web_search_20250305', name: 'web_search' }], messages: [{ role: 'user', content: 'Perform a web search' }] };
const seen = (text: string) => { const { system, tools, messages } = agents(text); return ['http', { system, tools, messages }]; };

const writes = (h: Setup, call: SpawnCall, name: string, body: unknown) => { h.disk.set(path.join(folderOf(call), name), typeof body === 'string' ? body : JSON.stringify(body)); };
function turn(patch: Record<string, unknown> = {}) {
  const records: Array<[string, any]> = [];
  return { records, input: turnInput({ model: 'claude-opus-5-5', account: claudeAccount(), onRequest: (boundary: string, body: unknown) => { records.push([boundary, body]); }, ...patch }).input };
}

test('claude bodies: the request is recorded as Claude Code wrote it – prompt, tools and messages – and its folder goes with the turn', async () => {
  const h: Setup = claudeSetup({ turn: (call, session) => { writes(h, call, 'a.request.json', agents('hello')); writes(h, call, 'index.jsonl', '{}'); return [started, ok(session)]; } });
  const { input, records } = turn();
  assert.equal((await h.engine.run(input)).stop, 'done');
  const folder = folderOf(h.cli.of('turn')[0]);
  assert.ok(folder.startsWith(path.join(TEMP, 'claude-run_1-')), 'a folder of this turn in the temp dir');
  assert.deepEqual(records, [seen('hello')], 'once, without the account id and limits');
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

test('claude bodies: a turn that never reached the model records nothing; one nobody records asks for no bodies', async () => {
  const h = claudeSetup();
  const { input, records } = turn();
  await h.engine.run(input);
  assert.deepEqual(records, []);
  await h.engine.run(turn({ onRequest: undefined }).input);
  assert.equal(h.cli.of('turn')[1].options.env?.OTEL_LOG_RAW_API_BODIES, undefined);
  await h.engine.dispose();
});
