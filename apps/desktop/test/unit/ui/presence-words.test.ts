// The five words of presence in the UI (src/ui/lib/working.ts shownPresence, round 04.12.2026): the runtime's lists – the
// running runs and the `open` list of agent.activity – map to Working · Not finished · Stuck · Free · Paused, each with its
// tooltip for the two that stopped with work open (a stuck one's names no lead: nobody is told, 04.12.2026); the Team
// headline adds how many are not finished or stuck.
// Owns: these assertions only. Never: renders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activity } from '../../../src/ui/lib/store.ts';
import { openHeadline, openWork, presenceOfAgent, shownPresence } from '../../../src/ui/lib/working.ts';

const at = (ms: number): string => `T${ms}`;

test('a paused agent is Paused, a running one Working, whatever is open', () => {
  assert.deepEqual(shownPresence({ status: 'paused' }, true, { agentId: 'a', open: 2 }), { key: 'paused', label: 'Paused' });
  assert.deepEqual(shownPresence({ status: 'idle' }, true, { agentId: 'a', open: 2 }), { key: 'working', label: 'Working' });
});

test('stopped with work open: Not finished with its next look, Stuck with its check-ins ended; nothing open: Free', () => {
  assert.deepEqual(shownPresence({ status: 'idle' }, false, { agentId: 'a', open: 2, nextLookAt: 5 }, at), {
    key: 'open', label: 'Not finished', tip: 'Stopped with work open. Autark asks again at T5.',
  });
  assert.equal(shownPresence({ status: 'idle' }, false, { agentId: 'a', open: 1 }).tip, 'Stopped with work open.', 'no look set: no time');
  assert.deepEqual(shownPresence({ status: 'idle' }, false, { agentId: 'a', open: 0, stuck: 9 }, at), {
    key: 'stuck', label: 'Stuck', tip: 'Stopped with work open and did not go on. Its check-ins ended.',
  });
  assert.deepEqual(shownPresence({ status: 'idle' }, false, undefined), { key: 'idle', label: 'Free' });
});

test('the signals map each agent: running run, open list, paused', () => {
  const previous = [activity.value, openWork.value] as const;
  try {
    activity.value = [{ agentId: 'ag_mika', runId: 'run_1', note: '', startedAt: 0 }];
    openWork.value = [{ agentId: 'ag_lea', open: 2, nextLookAt: 1 }, { agentId: 'ag_tom', open: 0, stuck: 1 }];
    const key = (id: string, status = 'idle') => presenceOfAgent({ id, status }).key;
    assert.deepEqual([key('ag_mika'), key('ag_lea'), key('ag_tom'), key('ag_ivo'), key('ag_max', 'paused')], ['working', 'open', 'stuck', 'idle', 'paused']);
    openWork.value = [];
    assert.equal(key('ag_lea'), 'idle', 'the next list says nobody: nobody stays open');
  } finally {
    [activity.value, openWork.value] = previous;
  }
});

test('the Team headline counts the not finished and the stuck, not the working, paused or archived', () => {
  const agents = [
    { id: 'a', status: 'idle' }, { id: 'b', status: 'idle' }, { id: 'c', status: 'idle' }, { id: 'd', status: 'paused' },
    { id: 'e', status: 'idle' }, { id: 'f', status: 'idle', archivedAt: 1 },
  ];
  const open = [
    { agentId: 'a', open: 1 }, { agentId: 'b', open: 0, stuck: 1 }, { agentId: 'd', open: 3 }, { agentId: 'e', open: 1 }, { agentId: 'f', open: 1 },
  ];
  assert.equal(openHeadline(agents, (id) => id === 'e', open), '1 not finished · 1 stuck');
  assert.equal(openHeadline(agents, () => false, []), '');
});
