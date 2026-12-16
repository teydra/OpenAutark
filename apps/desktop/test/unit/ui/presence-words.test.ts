// The four words of presence in the UI (src/ui/lib/working.ts shownPresence, round 04.12.2026): the runtime's lists – the
// running runs and the `open` list of agent.activity – map to Working · Not finished · Free · Paused, with a tooltip for
// one that stopped with work open.
// Owns: these assertions only. Never: renders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activity } from '../../../src/ui/lib/store.ts';
import { openWork, presenceOfAgent, shownPresence } from '../../../src/ui/lib/working.ts';

test('a paused agent is Paused, a running one Working, whatever is open', () => {
  assert.deepEqual(shownPresence({ status: 'paused' }, true, { agentId: 'a', open: 2 }), { key: 'paused', label: 'Paused' });
  assert.deepEqual(shownPresence({ status: 'idle' }, true, { agentId: 'a', open: 2 }), { key: 'working', label: 'Working' });
});

test('stopped with work open: Not finished, with why when it waits for a model; nothing open: Free', () => {
  assert.deepEqual(shownPresence({ status: 'idle' }, false, { agentId: 'a', open: 1 }), { key: 'open', label: 'Not finished', tip: 'Stopped with work open.' });
  assert.equal(shownPresence({ status: 'idle' }, false, { agentId: 'a', open: 1, held: { why: 'The quota resets at 5.' } as never }).tip, 'Waiting for an AI model. The quota resets at 5.');
  assert.deepEqual(shownPresence({ status: 'idle' }, false, undefined), { key: 'idle', label: 'Free' });
});

test('the signals map each agent: running run, open list, paused', () => {
  const previous = [activity.value, openWork.value] as const;
  try {
    activity.value = [{ agentId: 'ag_mika', runId: 'run_1', note: '', startedAt: 0 }];
    openWork.value = [{ agentId: 'ag_lea', open: 2 }];
    const key = (id: string, status = 'idle') => presenceOfAgent({ id, status }).key;
    assert.deepEqual([key('ag_mika'), key('ag_lea'), key('ag_ivo'), key('ag_max', 'paused')], ['working', 'open', 'idle', 'paused']);
    openWork.value = [];
    assert.equal(key('ag_lea'), 'idle', 'the next list says nobody: nobody stays open');
  } finally {
    [activity.value, openWork.value] = previous;
  }
});
