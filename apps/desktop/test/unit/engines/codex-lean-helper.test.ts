// A Codex helper turn (no tools, no hub, no session) starts a lean thread – no environment, Codex's built-in tool
// features off for that thread, no permission/app/collaboration/environment blocks, web search disabled, no empty
// developer message – on top of the workspace isolation; an agent turn's thread is lean too but keeps its environment
// and the shell (codex-lean-agent.test.ts). A Codex that refuses the lean thread fails the helper call.
// warm() says whether an account's app-server is up; prewarm() starts it with one lean
// thread and no turn (no model call), shares a running start and leaves a running server alone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { HELPER_NOTE } from '../../../src/runtime/engines/codex/helper-thread.ts';
import { fakeSpawn, fakeFinder, testSupervisor, turnInput } from './fakes.ts';

function appServer() {
  const requests: any[] = [];
  let threads = 0;
  const { spawn, calls } = fakeSpawn(({ child }) => {
    child.onLine = (msg) => {
      if (!msg.method) return;
      requests.push(msg);
      switch (msg.method) {
        case 'initialize': child.send({ id: msg.id, result: { userAgent: 'fake' } }); break;
        case 'thread/start': child.send({ id: msg.id, result: { thread: { id: `thr_${++threads}` } } }); break;
        case 'thread/unsubscribe': child.send({ id: msg.id, result: { status: 'unsubscribed' } }); break;
        case 'turn/start': {
          const threadId = msg.params.threadId;
          child.send({ id: msg.id, result: { turn: { id: 'turn_1', status: 'inProgress' } } });
          child.send({ method: 'item/completed', params: { threadId, turnId: 'turn_1', item: { id: 'm1', type: 'agentMessage', text: '{"ok":true}' } } });
          child.send({ method: 'turn/completed', params: { threadId, turn: { id: 'turn_1', status: 'completed' } } });
          break;
        }
        default: if (msg.id !== undefined) child.send({ id: msg.id, error: { code: -32601, message: 'nope' } });
      }
    };
  });
  return { spawn, calls, requests };
}

const engineWith = (fake: ReturnType<typeof appServer>) =>
  new CodexEngine({ supervisor: testSupervisor(fake.spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/engine-cwd', version: '0.2.0' });

test('a helper turn starts the lean thread; an agent turn keeps its environment, with the native Codex shells off (0.3.19)', async () => {
  const fake = appServer();
  const engine = engineWith(fake);
  const helper = await engine.run(turnInput({ runId: 'run_h', agentId: 'system', tools: [], system: { stable: 'Decide.', volatile: '' }, outputSchema: { type: 'object' } }).input);
  assert.equal(helper.stop, 'done');
  assert.deepEqual(helper.structured, { ok: true });
  const [helperStart] = fake.requests.filter((r) => r.method === 'thread/start');
  assert.deepEqual(helperStart.params.environments, [], 'no shell/exec/patch environment');
  assert.equal(helperStart.params.ephemeral, true);
  assert.equal(helperStart.params.config.features.shell_tool, false);
  assert.equal(helperStart.params.config.include_environment_context, false);
  assert.equal(helperStart.params.config.project_doc_max_bytes, 0, 'workspace isolation kept');
  assert.equal(helperStart.params.sandbox, 'read-only');
  assert.equal(helperStart.params.baseInstructions, 'Decide.');
  assert.equal(helperStart.params.developerInstructions, HELPER_NOTE);
  assert.deepEqual(helperStart.params.dynamicTools, []);

  await engine.run(turnInput({ runId: 'run_a' }).input);
  const agentStart = fake.requests.filter((r) => r.method === 'thread/start')[1];
  assert.equal(agentStart.params.environments, undefined, 'an agent keeps its environment');
  assert.equal(agentStart.params.ephemeral, undefined, 'and its history');
  // 0.3.19 (managed shell, 18.11.2026): this asserted that the agent kept Codex's own shell – the path by which command output
  // reached the provider unmasked. Its commands now go through Autark's masked shell.exec, so the native shells are off (helper-thread.ts NATIVE_SHELL_OFF).
  for (const name of ['shell_tool', 'unified_exec', 'shell_snapshot', 'shell_zsh_fork', 'js_repl']) assert.equal(agentStart.params.config.features[name], false, name);
  assert.equal(agentStart.params.config.features.plugins, false);
  assert.equal(agentStart.params.config.include_permissions_instructions, false);
  assert.equal(agentStart.params.dynamicTools.length, 1);
  await engine.dispose();
});
