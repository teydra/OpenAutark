// 6.1.16: a person's Stop writes the stopped turn and its parts in one transaction, and the room it makes starts other
// parts. When that transaction could not be kept, a part it had started already ran a second time and lost its first result.
// Owns: these assertions only. Never: what a Stop writes (test/unit/dispatcher/lanes-stop.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { stopInChat } from '../../../src/runtime/agents/stop-in-chat.ts';
import { CHAT, part, splitAndEnd, world, type World } from './fixture.ts';

/** A part at work in the chat, and one of another chat that is ready while nobody has looked for a lane yet. */
function waiting() {
  const w = world();
  const here = splitAndEnd(w, [part('Here')], 'In this chat');
  w.lanes.usable = false;
  w.runs.start({ id: 'run_there', agentId: 'ag_ben', conversationId: 'ch_there', trigger: 'message' });
  const there = w.splits.create(w.ctx({ runId: 'run_there', conversationId: 'ch_there', thread: 'ch_there', agentId: 'ag_ben' }), { goal: 'Elsewhere', parts: [part('There')] }).id;
  w.runs.finish('run_there', { status: 'done', endedAt: w.clock.now() });
  w.splits.afterParentTurn('run_there', 'done');
  w.lanes.usable = true;
  const only = (group: string) => w.splits.list({ groupId: group })[0]!.splits[0]!;
  assert.deepEqual([only(here).status, only(there).status, w.lanes.started.length], ['running', 'queued', 1]);
  return { w, here, there, only };
}

/** Whether a transaction is open; the first `fails` outer ones fail after everything was written in them. */
function transactions(t: TestContext, w: World, fails: number) {
  const state = { open: 0, failed: 0 };
  const tx = w.db.tx.bind(w.db);
  // Counted inside the callback: what waits for the COMMIT runs when the transaction is over.
  t.mock.method(w.db, 'tx', (fn: () => unknown) => tx(() => {
    const outer = state.open++ === 0;
    try {
      const out = fn();
      if (outer && state.failed < fails) { state.failed++; throw new Error('disk full'); }
      return out;
    } finally { state.open--; }
  }));
  return state;
}

for (const fails of [0, 1]) {
  test(`a Stop starts another part, and tells the windows, only once it is kept (first tries that fail: ${fails})`, async (t) => {
    const { w, here, there, only } = waiting();
    const { id } = only(there);
    const state = transactions(t, w, fails);
    const early: string[] = [];
    const told: string[] = [];
    const start = w.lanes.startSplit.bind(w.lanes);
    t.mock.method(w.lanes, 'startSplit', (input: Parameters<typeof start>[0]) => { if (state.open) early.push('started'); return start(input); });
    w.bus.on('split.upserted', (view) => { told.push(view.id); if (state.open) early.push('told'); });

    await stopInChat(w.services, CHAT, undefined, 'human');
    assert.deepEqual([state.failed, early], [fails, []]);
    assert.deepEqual([w.splits.list({ groupId: here })[0]!.status, only(here).status, only(there).status], ['stopped', 'stopped', 'running']);
    assert.ok(told.includes(here) && told.includes(there), 'the windows hear of both');

    const runId = w.lanes.end(id, 'done', { answer: 'Found the cause.' });
    assert.deepEqual([only(there).status, w.splits.list({ groupId: there })[0]!.status], ['done', 'settled'], 'its first result counts');
    assert.deepEqual([w.lanes.started.filter((one) => one === id).length, w.runs.listBySplit([id]).map((run) => run.id)], [1, [runId]], 'it ran once');
  });
}
