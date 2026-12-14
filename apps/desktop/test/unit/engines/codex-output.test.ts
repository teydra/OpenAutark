// Codex engine over a scripted app-server: every agent turn's result names its Codex turn id (a helper turn has no
// session), and native tool output (command output, file diffs) rides on tool_end.output, bounded.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { nativeOutput } from '../../../src/runtime/engines/codex/turn.ts';
import { OUTPUT_CAP, boundOutput } from '../../../src/runtime/engines/output.ts';
import { account, fakeFinder, fakeSpawn, testSupervisor, turnInput, type FakeChild } from './fakes.ts';

function appServer(onTurn: (child: FakeChild, threadId: string, turnId: string) => void) {
  let threads = 0;
  let turns = 0;
  const { spawn } = fakeSpawn(({ child }) => {
    child.onLine = (msg) => {
      if (msg.id === undefined || !msg.method) return;
      switch (msg.method) {
        case 'initialize': child.send({ id: msg.id, result: { userAgent: 'workforce/0.165.0 (Windows)' } }); break;
        case 'thread/start': child.send({ id: msg.id, result: { thread: { id: `thr_${++threads}` } } }); break;
        case 'thread/resume': child.send({ id: msg.id, result: { thread: { id: msg.params.threadId } } }); break;
        case 'turn/start': {
          const id = `turn_${++turns}`;
          child.send({ id: msg.id, result: { turn: { id, status: 'inProgress' } } });
          onTurn(child, msg.params.threadId, id);
          child.send({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id, status: 'completed' } } });
          break;
        }
        default: child.send({ id: msg.id, error: { code: -32601, message: 'nope' } });
      }
    };
  });
  return new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/engine-cwd', version: '0.2.0', realpath: async (dir) => dir });
}

test('an agent turn names its Codex turn id in the result; a helper turn has no session', async () => {
  const e = appServer((child, threadId, turnId) => child.send({ method: 'item/completed', params: { threadId, turnId, item: { id: `m_${turnId}`, type: 'agentMessage', text: 'ok' } } }));
  const first = await e.run(turnInput({ runId: 'run_1', account: account() }).input);
  assert.deepEqual(first.session, { ref: 'thr_1', generation: 1, turn: 'turn_1' });
  const second = await e.run(turnInput({ runId: 'run_2', session: { ref: 'thr_1', generation: 1 } }).input);
  assert.deepEqual(second.session, { ref: 'thr_1', generation: 1, turn: 'turn_2' });
  const helper = await e.run(turnInput({ runId: 'run_h', tools: [], system: { stable: 'Decide.', volatile: '' } }).input);
  assert.equal(helper.session, undefined);
  await e.dispose();
});
test('codex native output: command output and file diffs ride on tool_end.output, bounded to 64k (head and tail)', () => {
  assert.deepEqual(nativeOutput('commandExecution', { aggregatedOutput: '12 passing\n' }), { output: '12 passing\n' });
  assert.deepEqual(nativeOutput('fileChange', { changes: [{ path: 'a.ts', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-a\n+b' }, { path: 'b.ts', kind: 'add' }] }),
    { output: 'update a.ts\n@@ -1 +1 @@\n-a\n+b\nadd b.ts' });
  assert.deepEqual(nativeOutput('mcpToolCall', { result: { content: [{ type: 'text', text: 'found 3' }] } }), { output: 'found 3' });
  assert.deepEqual(nativeOutput('commandExecution', {}), {});
  const long = `HEAD${'x'.repeat(100_000)}TAIL`;
  const cut = nativeOutput('commandExecution', { aggregatedOutput: long }).output!;
  assert.ok(cut.length <= OUTPUT_CAP + 80);
  assert.ok(cut.startsWith('HEAD') && cut.endsWith('TAIL') && /characters cut/.test(cut));
  assert.equal(boundOutput('short'), 'short');
});

test('codex turn: a completed command item emits tool_end with its aggregated output', async () => {
  const e = appServer((child, threadId) => {
    child.send({ method: 'item/started', params: { threadId, turnId: 'turn_1', item: { id: 'c1', type: 'commandExecution', command: 'npm test', cwd: '/work' } } });
    child.send({ method: 'item/completed', params: { threadId, turnId: 'turn_1', item: { id: 'c1', type: 'commandExecution', command: 'npm test', status: 'completed', exitCode: 0, aggregatedOutput: '12 passing' } } });
  });
  const { input, events } = turnInput();
  await e.run(input);
  assert.deepEqual(events.filter((event: any) => event.type === 'tool_end'), [{ type: 'tool_end', callId: 'c1', ok: true, summary: 'exit 0', output: '12 passing' }]);
});

