// The plan-image turn (media/codex-image.ts, EngineTurnInput.nativeTools 'image') opens a Codex thread whose
// one native tool is image_generation: shell, exec, patch, view_image, web search, browser and computer use off, no
// environment, isolation as for every thread. A Codex that refuses these settings never gets a plainer thread.
// Owns: nothing in production. Never starts a real binary (scripted app-server over fakes.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { agentLeanConfig } from '../../../src/runtime/engines/codex/helper-thread.ts';
import { WORKSPACE_FEATURES } from '../../../src/runtime/engines/codex/isolation.ts';
import { fakeFinder, fakeSpawn, testSupervisor, turnInput } from './fakes.ts';

const SHUT = ['shell_tool', 'unified_exec', 'shell_snapshot', 'view_image', 'computer_use', 'browser_use', 'apps', 'plugins', 'skill_search', 'tool_suggest', 'memories'];

function assertImageOnly(params: any, label: string): void {
  const features = params.config.features as Record<string, boolean>;
  assert.equal(features.image_generation, true, `${label}: image_generation on`);
  for (const name of SHUT) assert.equal(features[name], false, `${label}: ${name} off`);
  for (const name of WORKSPACE_FEATURES) assert.equal(features[name], false, `${label}: ${name} off`);
  assert.equal(params.config.web_search, 'disabled', `${label}: no web search`);
  assert.deepEqual(params.environments, [], `${label}: no environment (no shell, exec or patch tool)`);
}

/** A scripted app-server; `refuse(msg)` answers a thread/start with an error. */
function appServer(refuse: (msg: any) => boolean = () => false) {
  const requests: any[] = [];
  const { spawn } = fakeSpawn(({ child }) => {
    child.onLine = (msg) => {
      if (!msg.method) return;
      requests.push(msg);
      if (msg.id === undefined) return;
      if (msg.method === 'thread/start' && refuse(msg)) { child.send({ id: msg.id, error: { code: -32602, message: 'unknown feature' } }); return; }
      switch (msg.method) {
        case 'initialize': child.send({ id: msg.id, result: { userAgent: 'fake' } }); break;
        case 'thread/start': child.send({ id: msg.id, result: { thread: { id: `thr_${requests.length}` } } }); break;
        case 'turn/start':
          child.send({ id: msg.id, result: { turn: { id: 'turn_1', status: 'inProgress' } } });
          child.send({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id: 'turn_1', status: 'completed' } } });
          break;
        default: child.send({ id: msg.id, error: { code: -32601, message: 'nope' } });
      }
    };
  });
  return { spawn, starts: () => requests.filter((r) => r.method === 'thread/start') };
}

const engineOf = (spawn: any) => new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/engine-cwd', version: '0.2.0', realpath: async (dir) => dir });

test('a turn with nativeTools "image" opens the image-only thread; an ordinary agent turn keeps the lean agent thread', async () => {
  const fake = appServer();
  const e = engineOf(fake.spawn);
  assert.equal((await e.run(turnInput({ runId: 'img_1', nativeTools: 'image', readOnly: true }).input)).stop, 'done');
  const [image] = fake.starts();
  assertImageOnly(image.params, 'image turn');
  assert.equal(image.params.sandbox, 'read-only', 'isolation as for every thread');
  assert.equal(image.params.dynamicTools.length, 1, 'our one tool (image.unable in codex-image.ts)');
  assert.equal((await e.run(turnInput({ runId: 'run_2' }).input)).stop, 'done');
  const agent = fake.starts()[1].params;
  assert.deepEqual(agent.config.features, agentLeanConfig().features, 'an agent thread is unchanged');
  assert.equal(agent.environments, undefined);
  await e.dispose();
});
