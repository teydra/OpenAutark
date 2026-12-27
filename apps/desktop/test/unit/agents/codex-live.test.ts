// Same native session through TurnExecutor and CodexEngine. Only the app-server is scripted.
// A fallback accepted as user input must not leave the old developer catalogue in force.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { fakeFinder, fakeSpawn, testSupervisor } from '../engines/fakes.ts';
import { setup } from './fixture.ts';

for (const refusal of [-32600, -32601]) {
  test(`codex: removing the last skill after a developer refusal (${refusal})`, async (t) => {
    const h = setup();
    const attempts: string[] = [], inputs: string[] = [];
    let starts = 0;
    const { spawn } = fakeSpawn(({ child }) => {
      child.onLine = ({ method, params, id }) => {
        if (id === undefined) return;
        const reply = (result: unknown) => child.send({ id, result });
        if (method === 'initialize') return reply({ userAgent: 'workforce/0.165.0 (x)' });
        if (method === 'thread/start') return reply({ thread: { id: 'thread_' + ++starts } });
        if (method === 'thread/inject_items' && params.items[0]?.role === 'developer') {
          attempts.push(JSON.stringify(params.items));
          if (inputs.length === 1) return child.send({ id, error: { code: refusal, message: 'refused' } });
        }
        if (method === 'turn/start') {
          inputs.push(JSON.stringify(params.input));
          const threadId = params.threadId;
          const turn = { id: 'turn_' + inputs.length, status: 'completed' };
          reply({ turn });
          child.send({ method: 'item/completed', params: { threadId, turnId: turn.id, item: { id: 'm', type: 'agentMessage', text: 'OK' } } });
          return child.send({ method: 'turn/completed', params: { threadId, turn } });
        }
        reply({});
      };
    });
    const engine = new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/work', version: '0.2.0', realpath: async (dir) => dir });
    t.after(() => engine.dispose());
    h.account.provider = 'codex';
    h.route.engine = 'codex';
    h.route.modelId = 'codex:gpt-test';
    Object.assign(h.services, { engines: { get: () => engine }, router: { route: async () => h.route } });
    for (let n = 1; n <= 4; n++) {
      const line = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, authorKind: 'human', body: 'Question ' + n });
      const sections = n === 1 ? [{ name: 'skills', text: '# My skills\n- invoice – Check the bill' }] : [];
      h.context.prompt = () => ({ stable: 'stable', volatile: '', sections });
      h.context.delta = () => ({ text: line.body, images: [], lastSeq: line.seq, shown: [line.id] });
      assert.equal((await new TurnExecutor(() => h.services).execute(h.request({ runId: 'run_live_' + n }))).status, 'done');
    }
    assert.equal(starts, 1);
    assert.equal(inputs.length, 4);
    assert.match(attempts[0]!, /Check the bill/);
    assert.match(attempts[1]!, /No skills are available/);
    assert.match(inputs[1]!, /No skills are available/);
    assert.doesNotMatch(inputs.slice(2).join(''), /# My skills/);
    assert.doesNotMatch(attempts.join(''), /Question/);
    if (refusal === -32601) {
      assert.equal(attempts.length, 2, 'method unavailable: no repeated full catalogue on this process');
    } else {
      assert.equal(attempts.length, 3, 'one retry of the removal, nothing after success');
      assert.equal(attempts[2], attempts[1]);
    }
  });
}
