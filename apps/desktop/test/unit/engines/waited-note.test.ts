// 11.12.2026, task 24.4.44 (after #478 for Autark's own tools): in Secure mode a native step of Claude Code, Codex or an ACP
// agent that was held for the person's permission and let through says so first in its result (tool_end.output) – the one
// text of security/gate-words.ts, carried by the gate's `note`; a step that was open is left as it was. The asks of these
// engines carry only the run, so the service finds the task for "Waits for you: allow a step" (service.ts whereFrom).
// Owns: these assertions only. Never: a real Claude Code, Codex or ACP CLI (scripted ones, as the *-secure tests).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { secureTurn } from '../../../src/runtime/engines/claude/permissions.ts';
import { gateNote, WaitedSteps } from '../../../src/runtime/engines/codex/native-gate.ts';
import { closeAppNotes, openAppNotes, takeAppNotes } from '../../../src/runtime/agents/app-notes.ts';
import { waitedText } from '../../../src/runtime/security/gate-words.ts';
import { fakeFinder, fakeSpawn, testSupervisor, turnInput } from './fakes.ts';
import { OPTIONS, setup, until as acpUntil } from './acp-fixture.ts';
import { claudeAccount, claudeSetup, until } from './claude-fixture.ts';
import { fakeSecurity } from './security-fake.ts';

const NOTE = waitedText('Stanislaus', 'Stanislaus clicked "Allow once"');
const held = () => ({ ok: true as const, held: true as const, note: NOTE });
const ended = (events: any[], callId: string) => events.find((event) => event.type === 'tool_end' && event.callId === callId);

test('waited steps: the note goes first in the result of its call, once; other calls and events stay as they are', () => {
  const waited = new WaitedSteps();
  waited.note('a', held());
  waited.note('b', { ok: true });
  waited.note('c', { ok: false, text: 'BLOCKED' });
  waited.note(undefined, held());
  assert.deepEqual(waited.stamp({ type: 'tool_end', callId: 'a', ok: true, summary: 'exit 0', output: 'added 3 packages' }), { type: 'tool_end', callId: 'a', ok: true, summary: 'exit 0', output: `${NOTE}\nadded 3 packages` });
  assert.deepEqual(waited.stamp({ type: 'tool_end', callId: 'a', ok: true, summary: 'exit 0', output: 'again' }), { type: 'tool_end', callId: 'a', ok: true, summary: 'exit 0', output: 'again' });
  for (const callId of ['b', 'c', 'd']) assert.equal((waited.stamp({ type: 'tool_end', callId, ok: true, summary: '' }) as any).output, undefined);
  waited.note('e', held());
  assert.equal((waited.stamp({ type: 'tool_end', callId: 'e', ok: true, summary: '' }) as any).output, NOTE, 'a step with no output still says it waited');
  const text = { type: 'text' as const, delta: 'x' };
  assert.equal(waited.stamp(text), text);
});

test('the note names its own step and says it is not the call it comes with (23.12.2026: it stood in front of a declined command and read as if that one ran)', () => {
  const note = gateNote(NOTE, 'Write /work/allowed.txt');
  assert.equal(note, `Security gate, about an earlier step of mine ("Write /work/allowed.txt"), not the call this note comes with: ${NOTE}`);
  assert.equal(gateNote('BLOCKED'), 'Security gate, about an earlier step of mine, not the call this note comes with: BLOCKED', 'a request the app does not know has no line');
  assert.ok(gateNote(NOTE, `Run: ${'x'.repeat(500)}`).includes(`("Run: ${'x'.repeat(194)}…")`), 'a long command is cut as in the request');
  assert.ok(gateNote(NOTE, 'Run: cat <<EOF\n  a\nEOF').includes('("Run: cat <<EOF a EOF")'), 'one line');
});

test('claude: a Bash step the person held up has the wait first in its result; an open one has none', async () => {
  const fake = fakeSecurity({ gate: (request) => (request.summary.includes('npm install') ? held() : { ok: true }) });
  const h = claudeSetup({
    exit: false,
    turn: () => [
      { type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'npm install' }, tool_use_id: 'tu_1' } },
      { type: 'control_request', request_id: 'r2', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'tu_2' } },
    ],
  }, { security: fake.lookup });
  const t = turnInput({ model: 'claude-opus-5-5', account: claudeAccount(), cwd: '/work', mcp: { url: 'http://127.0.0.1:4555/mcp', token: 'hub-token-for-test' } });
  openAppNotes('run_1');
  const running = h.engine.run(t.input);
  await until(() => (h.cli.of('turn')[0]?.child.lines ?? []).filter((line: any) => line?.type === 'control_response').length >= 2);
  const call = h.cli.of('turn')[0];
  const result = (id: string, text: string) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] } });
  call.child.send(result('tu_1', 'added 3 packages'));
  call.child.send(result('tu_2', 'a.txt'));
  call.child.send({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', session_id: 's' });
  call.child.exit(0);
  assert.equal((await running).stop, 'done');
  assert.equal(ended(t.events, 'tu_1').output, `${NOTE}\nadded 3 packages`);
  assert.equal(ended(t.events, 'tu_2').output, 'a.txt', 'a step that did not wait is left as it was');
  const steered = (call.child.lines as any[]).filter((line) => line?.type === 'user' && /security gate/i.test(JSON.stringify(line.message)));
  assert.deepEqual(steered, [], 'CEO 19.12.2026: no line in the person\'s channel');
  assert.deepEqual(takeAppNotes('run_1'), [gateNote(NOTE, 'Run: npm install')], 'the agent is told too: one app note, only for the step that waited');
  closeAppNotes('run_1');
  assert.ok(fake.gates.every((g) => g.runId === 'run_1'), 'the ask carries the run: the service finds its task (whereFrom)');
});

/** An app-server that asks for a command, and ends once it was answered and the command's item completed. */
function appServer(requests: any[] = [], command = 'npm install') {
  const { spawn } = fakeSpawn(({ child }) => {
    child.onLine = (msg) => {
      if (msg.id !== undefined && !msg.method) {
        const base = { threadId: 'thr_1', turnId: 'turn_1' };
        child.send({ method: 'item/completed', params: { ...base, item: { type: 'commandExecution', id: 'c1', status: 'completed', command, exitCode: 0, aggregatedOutput: 'added 3 packages' } } });
        child.send({ method: 'turn/completed', params: { threadId: 'thr_1', turn: { id: 'turn_1', status: 'completed' } } });
        return;
      }
      requests.push(msg);
      if (msg.method === 'initialize') child.send({ id: msg.id, result: { userAgent: 'fake' } });
      else if (msg.method === 'thread/start') child.send({ id: msg.id, result: { thread: { id: 'thr_1' } } });
      else if (msg.method === 'turn/steer') child.send({ id: msg.id, result: { turnId: 'turn_1' } });
      else if (msg.method === 'turn/start') {
        child.send({ id: msg.id, result: { turn: { id: 'turn_1', status: 'inProgress' } } });
        setImmediate(() => {
          const base = { threadId: 'thr_1', turnId: 'turn_1' };
          child.send({ method: 'item/started', params: { ...base, item: { type: 'commandExecution', id: 'c1', status: 'inProgress', command } } });
          child.send({ id: 902, method: 'item/commandExecution/requestApproval', params: { ...base, itemId: 'c1', startedAtMs: 1, command, cwd: '/work' } });
        });
      } else if (msg.id !== undefined) child.send({ id: msg.id, error: { code: -32601, message: 'nope' } });
    };
  });
  return { spawn };
}

test('codex: a command the person held up has the wait first in its result', async () => {
  const fake = fakeSecurity({ gate: () => held() });
  const requests: any[] = [];
  const e = new CodexEngine({ supervisor: testSupervisor(appServer(requests).spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/tmp', version: '0.2.0', realpath: async (dir) => dir, security: fake.lookup });
  const t = turnInput();
  openAppNotes('run_1');
  assert.equal((await e.run(t.input)).stop, 'done');
  await e.dispose();
  assert.equal(ended(t.events, 'c1').output, `${NOTE}\nadded 3 packages`);
  assert.equal(requests.find((request) => request.method === 'turn/steer'), undefined, 'CEO 19.12.2026: no line in the person\'s channel');
  assert.deepEqual(takeAppNotes('run_1'), [gateNote(NOTE, 'Run: npm install')], 'the agent is told too: an app note with its next Autark tool result');
  closeAppNotes('run_1');
  assert.equal(fake.gates[0].runId, 'run_1', 'the ask carries the run: the service finds its task (whereFrom)');
});

// 23.12.2026: the line was cut at 200 characters first and masked later, so a key lying across the cut kept its first characters.
const KEY = 'k7Qz-4mWv-9tLx-2bNs-8pRd';
const LONG = `curl ${'x'.repeat(180)} ${KEY} https://example.com`; // "Run: " and this: the key starts at character 191
const redact = (text: string) => text.replaceAll(KEY, 'secret://k');
const whole = (line: string) => assert.ok(!line.includes(KEY.slice(0, 4)), `part of the key is left: ${line}`);

test('claude: a stored key across the cut of a step\'s line is masked whole, in the request and in the note', async () => {
  const fake = fakeSecurity({ gate: () => held(), redact });
  const notes: string[] = [];
  const secure = secureTurn(fake.service, { agentId: 'a1', runId: 'run_1' }, 'linux', (note, summary) => notes.push(gateNote(note, summary)));
  await secure.answer({ tool_name: 'Bash', input: { command: LONG }, tool_use_id: 'tu_1' }, new AbortController().signal);
  assert.equal(fake.gates.length, 1);
  assert.equal(notes.length, 1);
  whole(fake.gates[0].summary);
  whole(notes[0]);
});

test('codex: a stored key across the cut of a step\'s line is masked whole, in the request and in the note', async () => {
  const fake = fakeSecurity({ gate: () => held(), redact });
  const e = new CodexEngine({ supervisor: testSupervisor(appServer([], LONG).spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/tmp', version: '0.2.0', realpath: async (dir) => dir, security: fake.lookup });
  openAppNotes('run_1');
  assert.equal((await e.run(turnInput().input)).stop, 'done');
  await e.dispose();
  const notes = takeAppNotes('run_1');
  closeAppNotes('run_1');
  assert.equal(notes.length, 1);
  whole(fake.gates[0].summary);
  whole(notes[0]);
});

test('acp: a step the person held up has the wait first in its result', async () => {
  const fake = fakeSecurity({ gate: (request) => (request.summary.includes('npm install') ? held() : { ok: true }) });
  const { agent, engine } = setup({
    onPrompt: (turn) => {
      turn.request(901, 'session/request_permission', { sessionId: turn.sessionId, toolCall: { toolCallId: 'c1', title: 'npm install', kind: 'execute', rawInput: { command: 'npm install' } }, options: OPTIONS });
      turn.request(902, 'session/request_permission', { sessionId: turn.sessionId, toolCall: { toolCallId: 'c2', title: 'ls', kind: 'execute', rawInput: { command: 'ls' } }, options: OPTIONS });
    },
  }, { security: fake.lookup });
  const t = turnInput();
  const running = engine.run(t.input);
  await acpUntil(() => agent.state.replies.size >= 2);
  const call = agent.calls[0];
  const pending = [...agent.state.prompts.values()][0];
  for (const id of ['c1', 'c2']) call.child.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: pending.params?.sessionId, update: { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed' } } });
  call.child.send({ jsonrpc: '2.0', id: pending.id, result: { stopReason: 'end_turn' } });
  assert.equal((await running).stop, 'done');
  await engine.dispose();
  assert.equal(ended(t.events, 'c1').output, NOTE);
  assert.equal(ended(t.events, 'c2').output, undefined, 'a step that did not wait is left as it was');
});
