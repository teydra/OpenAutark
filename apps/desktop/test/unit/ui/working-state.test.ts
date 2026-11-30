// The UI's one helper for who is working (src/ui/lib/working.ts): every view derives it from the running runs the runtime
// pushes (store.activity) – a chat's runs by their `chats`, an agent's by its id (its own turn apart from its split parts,
// which still make it work); nothing stays "working" once the list says otherwise.
// Owns: these assertions only. Never: renders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { activity } from '../../../src/ui/lib/store.ts';
import { isWorking, ownRun, runsIn, workingIn } from '../../../src/ui/lib/working.ts';

const run = (runId: string, agentId: string, chats: string[], extra: Partial<AgentActivity> = {}): AgentActivity => ({ agentId, runId, note: '', startedAt: 0, chats, ...extra });

test('a chat\'s runs by their chats in start order; an agent works while any run of it runs; its own run is not a part', () => {
  const previous = activity.value;
  try {
    activity.value = [
      run('run_part', 'ag_mira', ['ch_a'], { startedAt: 5, split: { id: 'sp_1', groupId: 'sg_1', idx: 1, of: 2, parentRunId: 'run_x', title: 'Part' } }),
      run('run_tom', 'ag_tom', ['ch_a', 'ch_given'], { startedAt: 1 }),
      run('run_far', 'ag_lea', ['ch_b'], { startedAt: 3, deviceId: 'pc_b' }),
      run('run_sched', 'ag_ben', []),
    ];
    assert.deepEqual(runsIn('ch_a').map((entry) => entry.runId), ['run_tom', 'run_part']);
    assert.deepEqual(workingIn('ch_given'), ['ag_tom'], 'the chat its work was given from');
    assert.deepEqual(workingIn('ch_b'), ['ag_lea'], 'another PC\'s run too');
    assert.deepEqual(runsIn('ch_none'), []);
    assert.ok(isWorking('ag_ben'), 'a run with no chat still makes its agent work');
    assert.ok(isWorking('ag_mira'), 'a part makes its agent work');
    assert.equal(ownRun('ag_mira'), undefined, 'a part is not its own run');
    assert.equal(ownRun('ag_tom')?.runId, 'run_tom');
    activity.value = [];
    assert.deepEqual([runsIn('ch_a').length, isWorking('ag_tom'), ownRun('ag_tom')], [0, false, undefined], 'the list says nobody: nobody');
  } finally {
    activity.value = previous;
  }
});
