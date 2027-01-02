// Codex code mode over a scripted app-server: an agent thread/start asks for raw Responses items
// (experimentalRawEvents; never on thread/resume or a helper thread); the
// turn's raw exec call becomes a native tool_start/tool_end (the printed text with its header as output), a wait call
// too; calls made inside a script ("exec-" ids – ours and Codex's own) are marked nested with the open script as parent;
// raw items of an injection or of another tool are ignored (no duplicates); a script still open at the end ends with
// what it printed; R63: a full code-mode host ends the turn as 'unavailable' and the next turn runs on a new process.
// Owns: these assertions only. Never starts a real binary.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { hostFullText, hostMissingText } from '../../../src/runtime/engines/code-mode.ts';
import type { EngineEvent } from '../../../src/runtime/engines/types.ts';
import { fakeFinder, fakeSpawn, testSupervisor, turnInput, type FakeChild } from './fakes.ts';

const SOURCE = 'const r = await tools.tasks__create({title:"A"});\ntext(r);\n';
const HEADER = 'Script completed\nWall time 0.1 seconds\nOutput:\n';
/** A Codex CLI on managed-path.ts's verified list (its shell switches checked). */
const VERIFIED_AGENT = 'workforce/0.167.0-alpha.3.2 (Windows)';

interface Options { userAgent?: string; refuseRaw?: boolean; onTurn?: (child: FakeChild, threadId: string) => void; onAnswer?: (child: FakeChild, msg: any) => void; refuseCustom?: boolean }

function appServer(options: Options = {}) {
  const requests: any[] = [];
  let threads = 0;
  let thread = '';
  const { spawn } = fakeSpawn(({ child }) => {
    child.onLine = (msg) => {
      if (!msg.method) { if (msg.id !== undefined) options.onAnswer?.(child, msg); return; }
      requests.push(msg);
      if (msg.id === undefined) return;
      switch (msg.method) {
        case 'initialize': child.send({ id: msg.id, result: { userAgent: options.userAgent ?? 'workforce/0.165.0-alpha.1.2 (x)' } }); break;
        case 'thread/start':
          if (options.refuseRaw && msg.params.experimentalRawEvents) { child.send({ id: msg.id, error: { code: -32602, message: 'unknown field `experimentalRawEvents`' } }); break; }
          child.send({ id: msg.id, result: { thread: { id: `thr_${++threads}` } } });
          break;
        case 'thread/resume': child.send({ id: msg.id, result: { thread: { id: msg.params.threadId } } }); break;
        case 'thread/inject_items':
          if (options.refuseCustom && msg.params.items.some((item: any) => item.type === 'custom_tool_call')) child.send({ id: msg.id, error: { code: -32600, message: 'unknown variant `custom_tool_call`' } });
          else child.send({ id: msg.id, result: {} });
          break;
        case 'thread/items/list': child.send({ id: msg.id, result: { data: [], nextCursor: null } }); break;
        case 'thread/delete': case 'thread/unsubscribe': child.send({ id: msg.id, result: {} }); break;
        case 'turn/start':
          thread = msg.params.threadId;
          child.send({ id: msg.id, result: { turn: { id: 'turn_1', status: 'inProgress' } } });
          // A real model answers long after turn/start: the client knows its turn id by then.
          if (options.onTurn) { const onTurn = options.onTurn; setTimeout(() => onTurn(child, thread), 5); } else done(child, thread);
          break;
        default: child.send({ id: msg.id, error: { code: -32601, message: 'nope' } });
      }
    };
  });
  return { spawn, requests, sent: (method: string) => requests.filter((r) => r.method === method) };
}

const raw = (child: FakeChild, threadId: string, item: Record<string, unknown>, turnId = 'turn_1') =>
  child.send({ method: 'rawResponseItem/completed', params: { threadId, turnId, item } });
const done = (child: FakeChild, threadId: string) => {
  child.send({ method: 'item/completed', params: { threadId, turnId: 'turn_1', item: { id: 'm1', type: 'agentMessage', text: 'ok' } } });
  child.send({ method: 'turn/completed', params: { threadId, turn: { id: 'turn_1', status: 'completed' } } });
};
const engineOf = (spawn: any) => new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/engine-cwd', version: '0.2.0', realpath: async (dir) => dir });

test('a raw exec call becomes a native tool call; calls inside it are nested under it; injections and other raw items are ignored', async () => {
  const fake = appServer({
    userAgent: VERIFIED_AGENT,
    onTurn: (child, threadId) => {
      raw(child, threadId, { type: 'custom_tool_call', name: 'exec', call_id: 'call_inj', input: 'old' }, 'auto-compact-0'); // an injection's item
      raw(child, threadId, { type: 'reasoning', summary: [] });
      raw(child, threadId, { type: 'custom_tool_call', name: 'exec', call_id: 'call_x1', input: SOURCE });
      child.send({ id: 900, method: 'item/tool/call', params: { threadId, turnId: 'turn_1', callId: 'exec-aaa', tool: 'tasks__create', arguments: { title: 'A' } } });
    },
    onAnswer: (child, msg) => {
      if (msg.id !== 900) return;
      const threadId = 'thr_1';
      child.send({ method: 'item/started', params: { threadId, turnId: 'turn_1', item: { id: 'exec-bbb', type: 'commandExecution', command: 'git status', cwd: '/work' } } });
      child.send({ method: 'item/completed', params: { threadId, turnId: 'turn_1', item: { id: 'exec-bbb', type: 'commandExecution', command: 'git status', status: 'completed', exitCode: 0, aggregatedOutput: 'clean' } } });
      raw(child, threadId, { type: 'function_call', name: 'tasks__create', call_id: 'call_top', arguments: '{}' }); // covered by item/tool/call: no event
      raw(child, threadId, { type: 'custom_tool_call_output', call_id: 'call_x1', output: [{ type: 'input_text', text: HEADER }, { type: 'input_text', text: 'created' }, { type: 'input_text', text: 'second line' }] });
      done(child, threadId);
    },
  });
  const { input, events, toolCalls } = turnInput();
  assert.equal((await engineOf(fake.spawn).run(input)).stop, 'done');
  const tools = events.filter((event: EngineEvent) => event.type === 'tool_start' || event.type === 'tool_end');
  // 0.3.19: an agent thread runs without Codex's native shell, so under a verified CLI its script call carries the managed-shell row mark (turn-attempt.ts journals it).
  assert.deepEqual(tools[0], { type: 'tool_start', callId: 'call_x1', name: 'exec', args: { source: SOURCE }, own: true, managed: true });
  assert.deepEqual(tools[1], { type: 'tool_start', callId: 'exec-aaa', name: 'tasks.create', args: { title: 'A' }, own: false, nested: true, parent: 'call_x1' });
  assert.equal(toolCalls[0].callId, 'exec-aaa', 'our tool still runs');
  const command = tools.find((event: any) => event.type === 'tool_start' && event.callId === 'exec-bbb');
  assert.equal(command.nested, true);
  assert.equal(command.parent, 'call_x1');
  const end = tools.find((event: any) => event.type === 'tool_end' && event.callId === 'call_x1');
  assert.deepEqual(end, { type: 'tool_end', callId: 'call_x1', ok: true, summary: 'Script completed', output: `${HEADER}created\nsecond line` });
  assert.equal(tools.filter((event: any) => event.callId === 'call_inj' || event.callId === 'call_top').length, 0, 'no duplicates, no injected items');
});

const HOST = 'C:\\Users\\p\\AppData\\Local\\OpenAI\\Codex\\bin\\0ab0e7a8f3779036\\codex-code-mode-host.exe';

test('a Codex that cannot start its helper: the turn stops at once with a clear error, and the next process runs what this PC has now', async () => {
  let turns = 0;
  const fake = appServer({
    onTurn: (child, threadId) => {
      if (++turns > 1) { done(child, threadId); return; }
      raw(child, threadId, { type: 'custom_tool_call', name: 'exec', call_id: 'call_x1', input: SOURCE });
      raw(child, threadId, { type: 'custom_tool_call_output', call_id: 'call_x1', output: `failed to spawn code-mode host ${HOST}: ` });
      const stopped = setInterval(() => { // the model would go on; Codex answers the interrupt by ending the turn
        if (!fake.sent('turn/interrupt').length) return;
        clearInterval(stopped);
        child.send({ method: 'turn/completed', params: { threadId, turn: { id: 'turn_1', status: 'interrupted' } } });
      }, 1);
    },
  });
  const spawned: string[] = [];
  const spawn = ((command: string, args: string[], options: any) => { spawned.push(command); return fake.spawn(command, args, options); }) as typeof fake.spawn;
  let command = '/bin/old/codex'; // the finder keeps what a forced lookup found (executables.ts)
  const finder = { find: async (_id: string, options?: { force?: boolean }) => { if (options?.force) command = '/bin/new/codex'; return { command, prefixArgs: [], path: command }; }, clear: () => {} };
  const e = new CodexEngine({ supervisor: testSupervisor(spawn), finder: finder as never, cwd: '/engine-cwd', version: '0.2.0', realpath: async (dir) => dir });
  const { input, events } = turnInput({ runId: 'run_1' });
  const result = await e.run(input);
  assert.equal(result.stop, 'error');
  assert.equal(result.error?.code, 'unavailable');
  assert.equal(result.error?.message, hostMissingText(HOST));
  assert.equal(events.find((event: any) => event.type === 'tool_end').ok, false);
  assert.deepEqual(spawned, ['/bin/old/codex']);

  assert.equal((await e.run(turnInput({ runId: 'run_2', session: { ref: result.session?.ref ?? 'thr_1', generation: 1 } }).input)).stop, 'done');
  assert.deepEqual(spawned, ['/bin/old/codex', '/bin/new/codex'], 'between turns the process is replaced');
  await e.dispose();
});

test('a full code-mode host: the turn stops at once as unavailable (it runs again) and the next turn gets a new process of the same Codex', async () => {
  let turns = 0;
  const fake = appServer({
    onTurn: (child, threadId) => {
      if (++turns > 1) { done(child, threadId); return; }
      raw(child, threadId, { type: 'custom_tool_call', name: 'exec', call_id: 'call_x1', input: SOURCE });
      raw(child, threadId, { type: 'custom_tool_call_output', call_id: 'call_x1', output: 'code-mode host has too many active cells' });
      const stopped = setInterval(() => {
        if (!fake.sent('turn/interrupt').length) return;
        clearInterval(stopped);
        child.send({ method: 'turn/completed', params: { threadId, turn: { id: 'turn_1', status: 'interrupted' } } });
      }, 1);
    },
  });
  const spawned: string[] = [];
  const spawn = ((command: string, args: string[], options: any) => { spawned.push(command); return fake.spawn(command, args, options); }) as typeof fake.spawn;
  const e = engineOf(spawn);
  const result = await e.run(turnInput({ runId: 'run_1' }).input);
  assert.equal(result.stop, 'error');
  assert.equal(result.error?.code, 'unavailable');
  assert.equal(result.error?.message, hostFullText);
  assert.deepEqual(result.error?.details, { codeCells: true }, 'not codeHost: the Codex install is fine, nothing is looked up again');
  assert.equal(fake.sent('turn/interrupt').length, 1);
  assert.equal((await e.run(turnInput({ runId: 'run_2', session: { ref: result.session?.ref ?? 'thr_1', generation: 1 } }).input)).stop, 'done');
  assert.deepEqual(spawned, ['/bin/codex', '/bin/codex'], 'between turns the full process was replaced');
  await e.dispose();
});

// The time with each request (codex/clock.ts): an item behind the results, before the call's answer. One that comes while the
// model writes its last answer would make Codex ask it again, so a script's call that ends then gives none.
test('a call gives the time before its answer goes back; one that ends while the model answers gives none', async () => {
  const given: number[] = [];
  const call = (child: FakeChild, id: number, callId: string) => child.send({ id, method: 'item/tool/call', params: { threadId: 'thr_1', turnId: 'turn_1', callId, tool: 'tasks__create', arguments: {} } });
  const fake = appServer({
    onTurn: (child, threadId) => { raw(child, threadId, { type: 'custom_tool_call', name: 'exec', call_id: 'call_x1', input: SOURCE }); call(child, 900, 'exec-a'); },
    onAnswer: (child, msg) => {
      given.push(fake.sent('thread/inject_items').length);
      if (msg.id === 901) { done(child, 'thr_1'); return; }
      raw(child, 'thr_1', { type: 'custom_tool_call_output', call_id: 'call_x1', output: HEADER });
      child.send({ method: 'item/started', params: { threadId: 'thr_1', turnId: 'turn_1', item: { id: 'm1', type: 'agentMessage', text: '' } } });
      call(child, 901, 'exec-b'); // the script ran on in the background
    },
  });
  let time = '14:02';
  const { input } = turnInput({ clock: () => time, callTool: async () => { time = '14:09'; return { content: [{ type: 'text', text: 'ok' }] }; } });
  assert.equal((await engineOf(fake.spawn).run(input)).stop, 'done');
  assert.deepEqual(given, [1, 1]);
  assert.deepEqual(fake.sent('thread/inject_items')[0].params.items, [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: '14:09' }] }]);
});
