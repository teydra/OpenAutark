// FX2 of the Sicher-Runde (19.11.2026), M3 and the mode change: a native step's fingerprint holds what it does (command,
// files, URL), never the description or title the model words anew; every engine's request carries the turn's run (the
// service finds its chat and task); a Codex thread loaded under another security mode leaves memory and is resumed, so
// no "for the session" approval of Trust mode reaches a Secure turn – and a turn in the same mode resumes nothing.
// Owns: these assertions only. Never: a real Claude Code, Codex or ACP CLI.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GATE_FAILED, secureService, securityMode } from '../../../src/runtime/engines/codex/native-gate.ts';
import { secureTurn } from '../../../src/runtime/engines/claude/permissions.ts';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { fakeFinder, fakeSpawn, testSupervisor, turnInput } from './fakes.ts';
import { fakeSecurity } from './security-fake.ts';

test('claude: the same command with another description is the same step; another command is not', async () => {
  const fake = fakeSecurity();
  const turn = secureTurn(fake.service, { agentId: 'ag_1', runId: 'run_9' }, 'linux');
  const ask = (input: Record<string, unknown>) => turn.answer({ tool_name: 'Bash', input }, new AbortController().signal);
  await ask({ command: 'npm install', description: 'Install deps' });
  await ask({ command: 'npm install', description: 'Install the dependencies again', timeout: 120000 });
  await ask({ command: 'npm ci', description: 'Install deps' });
  const [a, b, c] = fake.gates.map((g) => g.fingerprint);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.ok(fake.gates.every((g) => g.runId === 'run_9' && g.agentId === 'ag_1'), 'the run goes with every request');
});

test('a mode that cannot be read counts as Secure: the turn asks the gate, and what the gate cannot check does not run', async () => {
  const unread = () => { throw new Error('settings.json cannot be read'); };
  const { service } = fakeSecurity();
  const broken = { ...service, current: unread, check: unread, fileScope: unread, gate: async () => unread() };
  assert.equal(secureService(() => broken), broken, 'not undefined: that would be Trust mode, every step open');
  assert.equal(securityMode(() => broken), 'secure', 'the same answer for a loaded Codex thread');
  const turn = secureTurn(broken, { agentId: 'ag_1', runId: 'run_9' }, 'linux');
  for (const step of [{ tool_name: 'Bash', input: { command: 'npm ci' } }, { tool_name: 'Edit', input: { file_path: '/work/a.ts' } }]) {
    assert.deepEqual(await turn.answer(step, new AbortController().signal), { behavior: 'deny', message: GATE_FAILED }, step.tool_name);
  }
  // As before: Trust mode, and a runtime without the service, run without the gate.
  assert.deepEqual([secureService(fakeSecurity({ mode: 'trust' }).lookup), securityMode(fakeSecurity({ mode: 'trust' }).lookup)], [undefined, 'trust']);
  assert.deepEqual([secureService(undefined), secureService(() => undefined), securityMode(undefined), securityMode(() => undefined)], [undefined, undefined, 'trust', 'trust']);
});

/** An app-server whose turns end at once; it answers thread/start, thread/resume and thread/unsubscribe. */
function appServer() {
  const requests: any[] = [];
  const { spawn } = fakeSpawn(({ child }) => {
    child.onLine = (msg) => {
      if (msg.id === undefined || !msg.method) return;
      requests.push(msg);
      if (msg.method === 'initialize') child.send({ id: msg.id, result: { userAgent: 'fake' } });
      else if (msg.method === 'thread/start' || msg.method === 'thread/resume') child.send({ id: msg.id, result: { thread: { id: 'thr_1' } } });
      else if (msg.method === 'thread/unsubscribe') child.send({ id: msg.id, result: { status: 'unsubscribed' } });
      else if (msg.method === 'turn/start') {
        child.send({ id: msg.id, result: { turn: { id: 'turn_1', status: 'inProgress' } } });
        setImmediate(() => child.send({ method: 'turn/completed', params: { threadId: 'thr_1', turn: { id: 'turn_1', status: 'completed' } } }));
      } else child.send({ id: msg.id, error: { code: -32601, message: 'nope' } });
    };
  });
  return { spawn, requests };
}

test('codex: a thread loaded under Trust AI mode is resumed anew for the first Secure turn – not for a turn in the same mode', async () => {
  const trust = fakeSecurity({ mode: 'trust' });
  const secure = fakeSecurity({ mode: 'secure', gate: () => ({ ok: true }) });
  let lookup = trust.lookup;
  const server = appServer();
  const e = new CodexEngine({ supervisor: testSupervisor(server.spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/tmp', version: '0.2.0', realpath: async (dir) => dir, security: () => lookup() });
  const session = { ref: 'thr_1', generation: 1 };
  assert.equal((await e.run(turnInput().input)).stop, 'done');
  assert.equal((await e.run(turnInput({ session }).input)).stop, 'done');
  const methods = () => server.requests.map((r) => r.method).filter((m) => m.startsWith('thread/'));
  assert.deepEqual(methods(), ['thread/start'], 'the same mode: the loaded thread goes on');
  lookup = secure.lookup;
  assert.equal((await e.run(turnInput({ session }).input)).stop, 'done');
  assert.deepEqual(methods(), ['thread/start', 'thread/unsubscribe', 'thread/resume'], 'out of memory and back, its history kept');
  assert.equal((await e.run(turnInput({ session }).input)).stop, 'done');
  assert.deepEqual(methods(), ['thread/start', 'thread/unsubscribe', 'thread/resume'], 'once per mode change');
  await e.dispose();
});
