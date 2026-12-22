// splits/ended.ts and what follows from it – how a part stands when its turn ended: its last words say it did not finish
// (failed with that line), it compacted last (it goes on from its handover without using an attempt, GOES_ON turns at
// most); and that whoever split the work hears of every end: a part that failed or was stopped from outside at once while
// its siblings work, a whole group ended from outside once – by a person, with its chat, by a lost turn – and never when
// the person stopped the origin's own work with it. Real split service, run journal and wake queue; FakeLanes.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { splitThread } from '../../../src/shared/model/splits.ts';
import { applyFold } from '../../../src/runtime/agents/compact.ts';
import { journalAnswer } from '../../../src/runtime/agents/publishing.ts';
import { FROM_HANDOVER, GOES_ON, SELF_STOPPED, comesAtOnce, notFinished, partEnd } from '../../../src/runtime/splits/ended.ts';
import { CHAT_REMOVED } from '../../../src/runtime/splits/service.ts';
import { CHAT, HANDOVER, part, splitAndEnd, world, type World } from './fixture.ts';

const runOf = (w: World, splitId: string) => w.lanes.lanes.get(splitId)!.runId;
const split = (w: World, splitId: string) => w.splits.get(splitId)!.split;
const wakes = (w: World) => w.wakes.list('ag_ava');
const answer = (w: World, runId: string, text: string) => w.runs.item(runId, { kind: 'note', name: 'Answer', effectStatus: 'none', data: { answer: true, text, visibility: 'internal' } });
/** The part calls compact with a handover, as its turn's last step. */
function compacts(w: World, splitId: string): void {
  w.runs.item(runOf(w, splitId), { kind: 'tool_call', name: 'compact', effectStatus: 'none', data: { callId: 'c1' } });
  applyFold(w.db, 'ag_ava', splitThread(splitId), { handover: HANDOVER }, [], w.clock.now());
}
const goesOn = (w: World, splitId: string) => w.lanes.end(splitId, 'failed', { retryable: true, goesOn: true, error: FROM_HANDOVER });

test('the first words say whether a part finished; only an opening "Not finished" counts', () => {
  assert.equal(notFinished('Not finished: the build needs a key.\nMore.'), 'Not finished: the build needs a key.');
  assert.equal(notFinished('\n**Not finished.** The site is down.'), 'Not finished. The site is down.');
  assert.ok(notFinished('## Not yet done – two of five files are checked'));
  for (const text of ['Finished. Three files changed.', 'Finished; one thing is not finished by design.', 'Nothing is broken.', 'Notes are done.', '', undefined]) assert.equal(notFinished(text), undefined, String(text));
  assert.ok(notFinished(`Not finished: ${'x'.repeat(900)}`)!.length <= 300);
});

test('what reaches the origin while siblings work: notify, a failure, a stop from outside – not its own stop', () => {
  assert.equal(comesAtOnce({ status: 'done' }), false);
  assert.equal(comesAtOnce({ status: 'done', notify: true }), true);
  assert.equal(comesAtOnce({ status: 'failed', error: 'x' }), true);
  assert.equal(comesAtOnce({ status: 'stopped', error: 'Stopped by the person.' }), true);
  assert.equal(comesAtOnce({ status: 'stopped', error: SELF_STOPPED }), false);
  assert.equal(comesAtOnce({ status: 'stopped', error: SELF_STOPPED, notify: true }), false);
});

test('a part that ended itself is over, also when it compacted after that', () => {
  const w = world();
  splitAndEnd(w, [part('A')]);
  const [a] = w.lanes.started;
  assert.equal(journalAnswer(w.services, runOf(w, a), 'All five files are checked.', 'internal', undefined, { id: 'c0', wake: true }), true);
  compacts(w, a);
  assert.equal(partEnd(w.deps, { agentId: 'ag_ava', splitId: a }, runOf(w, a)), undefined);
});

test('a part whose turn ended right after it compacted goes on from its handover: no attempt used, nobody woken', () => {
  const w = world();
  splitAndEnd(w, [part('A')]);
  const [a] = w.lanes.started;
  const runId = runOf(w, a);
  compacts(w, a);
  answer(w, runId, 'I compacted and go on with the second file.');
  assert.deepEqual(partEnd(w.deps, { agentId: 'ag_ava', splitId: a }, runId), { goesOn: true });
  for (let turn = 0; turn < 5; turn++) goesOn(w, a); // more turns than a part has attempts
  assert.equal(split(w, a).status, 'running', 'its next turn runs');
  assert.equal(split(w, a).attempts, 1);
  assert.equal(w.lanes.started.length, 6);
  assert.equal(wakes(w).length, 0);
  w.lanes.end(a, 'done', { answer: 'Finished. Both files are checked.' });
  assert.equal(wakes(w).length, 1);
});

test('compacting does not hold a part that says it finished, or that did more afterwards; its turns have an end', () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B'), part('C')]);
  const [a, b, c] = w.lanes.started;
  compacts(w, a);
  answer(w, runOf(w, a), 'Finished. All of it is in the report.');
  assert.equal(partEnd(w.deps, { agentId: 'ag_ava', splitId: a }, runOf(w, a)), undefined);

  compacts(w, b);
  w.runs.item(runOf(w, b), { kind: 'tool_call', name: 'files.read', effectStatus: 'none', data: { callId: 'c2' } });
  answer(w, runOf(w, b), 'The list is in the report.');
  assert.equal(partEnd(w.deps, { agentId: 'ag_ava', splitId: b }, runOf(w, b)), undefined);

  for (let turn = 1; turn < GOES_ON; turn++) goesOn(w, c);
  compacts(w, c);
  const end = partEnd(w.deps, { agentId: 'ag_ava', splitId: c }, runOf(w, c));
  assert.ok(end && 'unfinished' in end, 'the last turn it may have ends it, not finished');
});

test('a part that failed wakes its origin at once while its siblings work; a quiet one that ended comes with it', () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B'), part('C')]);
  const [a, b, c] = w.lanes.started;
  w.lanes.end(b, 'done', { answer: 'B is done' });
  assert.equal(wakes(w).length, 0, 'a quiet part that finished wakes nobody');
  w.lanes.end(a, 'failed', { error: 'Not finished: the server refuses my key.' });
  assert.equal(wakes(w).length, 1);
  const early = w.splits.pendingResults('ag_ava', CHAT)!;
  assert.deepEqual(early.splitIds, [a, b]);
  assert.match(early.text, /B is done/);
  assert.match(early.text, /Not finished: the server refuses my key\./);
  assert.equal(split(w, c).status, 'running');
});

test('the person stops one part: its origin hears it at once; a part it stops itself is no news', () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B'), part('C')]);
  const [a, b] = w.lanes.started;
  w.splits.stop({ splitId: b }, 'ag_ava');
  assert.equal(wakes(w).length, 0);
  w.splits.stop({ splitId: a }, HUMAN_ID);
  assert.equal(wakes(w).length, 1);
});

test('a whole group stopped from outside tells its origin once, with who stopped it and what came back; quiet tells nobody', () => {
  const w = world();
  const groupId = splitAndEnd(w, [part('A'), part('B')]);
  const [a, b] = w.lanes.started;
  w.lanes.end(a, 'done', { answer: 'A is done' });
  w.splits.stop({ groupId }, HUMAN_ID);
  w.lanes.end(b, 'stopped');
  assert.equal(wakes(w).length, 1);
  const [wake] = wakes(w);
  assert.equal(wake.conversationId, CHAT);
  assert.match(wake.note!, /Stopped by the person\. 1 of 2 finished/);
  assert.ok(wake.note!.includes(`agents.split_results {"groupId":"${groupId}"}`));

  const v = world();
  v.splits.stop({ groupId: splitAndEnd(v, [part('A')]) }, HUMAN_ID, undefined, true);
  assert.equal(wakes(v).length, 0, 'the person stopped the origin\'s own work with it');
});

test('the chat of a group is deleted: its origin reads so outside that chat, with the task the work was for', () => {
  const w = world();
  const group = w.splits.create(w.ctx({ taskId: 'task_A' }), { goal: 'Review', parts: [part('A')] });
  w.splits.afterParentTurn(group.parentRunId, 'done');
  w.bus.emit('conversation.removed', { id: CHAT });
  const [wake, ...more] = wakes(w);
  assert.equal(more.length, 0);
  assert.equal(wake.conversationId, undefined);
  assert.equal(wake.taskId, 'task_A');
  assert.ok(wake.note!.includes(CHAT_REMOVED));
});

test('its agent is paused or archived, all work is stopped, the turn that split is lost: the origin reads which it was', () => {
  const ended = (end: (w: World) => void) => {
    const w = world();
    const groupId = splitAndEnd(w, [part('A')]);
    end(w);
    assert.equal(w.splits.list({ groupId })[0].splits[0].status, 'stopped');
    const notes = wakes(w).map((wake) => wake.note!);
    assert.equal(notes.length, 1, 'one wake: it waits in the queue while its agent is paused or all work is stopped, an archived agent\'s is dropped when due');
    return notes[0];
  };
  const agentBecomes = (w: World, change: { status: 'paused' } | { archivedAt: number }) => w.bus.emit('agent.upserted', Object.assign(w.org.require('ag_ava'), change));
  assert.match(ended((w) => agentBecomes(w, { status: 'paused' })), /Stopped: Ava was paused\./);
  assert.match(ended((w) => agentBecomes(w, { archivedAt: 1 })), /Stopped: Ava was archived\./);
  assert.match(ended((w) => w.bus.emit('work.state', { stopped: true } as never)), /Stopped: the person stopped all agent work\./);

  const w = world();
  w.db.run(`INSERT INTO split_groups (id, agent_id, parent_run_id, thread, goal, status, created_at) VALUES ('sgr_gone', 'ag_ava', 'run_gone', ?, 'Gone', 'pending', ?)`, [CHAT, w.clock.now()]);
  w.db.run(`INSERT INTO splits (id, group_id, agent_id, idx, title, brief, created_at) VALUES ('spl_gone', 'sgr_gone', 'ag_ava', 1, 'Y', 'Do y.', ?)`, [w.clock.now()]);
  w.splits.reconcile();
  assert.deepEqual(wakes(w).map((wake) => /the turn that split is gone/.test(wake.note!)), [true]);
});
