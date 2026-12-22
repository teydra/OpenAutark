// Each part comes back on its own the moment it ended (22.12.2026, splits/gather.ts): a quiet result is in the origin's
// next turn while the siblings work, a running turn of the origin reads it once at its next step, the part's own choice
// (comesBack) decides about the wake and outlives a restart, its origin's call with "wake" holds over it, a part that did
// not finish always wakes – and no result is lost or given twice.
// Owns: these checks over the real split service (fixture.ts). Never: an engine or the real dispatcher.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { journalAnswer } from '../../../src/runtime/agents/publishing.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { applyFold } from '../../../src/runtime/agents/compact.ts';
import { CHAT, HANDOVER, part, splitAndEnd, world, type World } from './fixture.ts';

const LATER = 'run_later';

/** The origin's main turn LATER runs; what it is told is read (`take`) or left lying. */
function atWork(w: World) {
  const offered: Array<{ runId: string; read: () => string; take: () => void }> = [];
  Object.assign(w.lanes, {
    activity: (): AgentActivity[] => [{ agentId: 'ag_ava', runId: LATER, conversationId: CHAT, note: '', startedAt: 0 }],
    tell: async (_agentId: string, runId: string, text: string | (() => string), _onLost?: () => void, onTold?: () => void) => {
      offered.push({ runId, read: () => (typeof text === 'string' ? text : text()), take: () => onTold?.() });
      return 'all';
    },
  });
  w.runs.start({ id: LATER, agentId: 'ag_ava', conversationId: CHAT, trigger: 'message' });
  return offered;
}

const wakesOf = (w: World) => w.wakes.list('ag_ava').length;

test('a quiet result is in the next turn while the long sibling works, and wakes nobody', () => {
  const w = world();
  const groupId = splitAndEnd(w, [part('Short'), part('Long')]);
  const [short, long] = w.lanes.started;
  w.lanes.end(short, 'done', { answer: 'The short one is done.' });
  assert.equal(wakesOf(w), 0, 'quiet');
  const next = w.splits.pendingResults('ag_ava', CHAT)!;
  assert.deepEqual(next.splitIds, [short]);
  assert.match(next.text, /2 parts: 1 done, 1 running/);
  assert.match(next.text, /The short one is done\./);
  w.splits.markGathered('run_next', next.splitIds);
  assert.equal(w.splits.pendingResults('ag_ava', CHAT), undefined, 'given once');
  w.lanes.end(long, 'done', { answer: 'The long one is done.' });
  assert.equal(wakesOf(w), 1, 'the last end wakes');
  const last = w.splits.pendingResults('ag_ava', CHAT)!;
  assert.deepEqual(last.splitIds, [long]);
  w.splits.markGathered('run_last', last.splitIds);
  assert.equal(w.splits.list({ groupId })[0].status, 'gathered');
});

test('a running turn of the origin reads a quiet result at its next step, once', () => {
  const w = world();
  const groupId = splitAndEnd(w, [part('Short'), part('Long')]);
  const [short, long] = w.lanes.started;
  const offered = atWork(w);
  w.lanes.end(short, 'done', { answer: 'The short one is done.' });
  assert.equal(offered.length, 1);
  assert.equal(offered[0].runId, LATER);
  assert.match(offered[0].read(), /^A part of me came back while I work\.[\s\S]*### #1 Short – done[\s\S]*The short one is done\./);
  offered[0].take();
  assert.equal(offered[0].read(), '', 'a later try has nothing left to say');
  w.splits.afterParentTurn(LATER, 'done');
  assert.equal(w.splits.pendingResults('ag_ava', CHAT), undefined, 'read is read');
  assert.equal(w.splits.list({ groupId })[0].status, 'running');
  w.lanes.end(long, 'done', { answer: 'The long one is done.' });
  assert.deepEqual(w.splits.pendingResults('ag_ava', CHAT)?.splitIds, [long]);
});

test('the last part read inside a running turn closes the group: its wake is withdrawn', () => {
  const w = world();
  const groupId = splitAndEnd(w, [part('Only')]);
  const offered = atWork(w);
  w.lanes.end(w.lanes.started[0], 'done', { answer: 'Done.' });
  assert.equal(wakesOf(w), 1, 'queued until that turn is through');
  offered[0].take();
  w.splits.afterParentTurn(LATER, 'done');
  assert.equal(wakesOf(w), 0, 'no empty turn');
  assert.equal(w.splits.list({ groupId })[0].status, 'gathered');
});

test('what a turn was offered and did not read, or read and failed, is in the next turn', () => {
  for (const read of [false, true]) {
    const w = world();
    splitAndEnd(w, [part('Short'), part('Long')]);
    const [short] = w.lanes.started;
    const offered = atWork(w);
    w.lanes.end(short, 'done', { answer: 'The short one is done.' });
    if (read) offered[0].take();
    w.splits.afterParentTurn(LATER, read ? 'failed' : 'done');
    assert.deepEqual(w.splits.pendingResults('ag_ava', CHAT)?.splitIds, [short], read ? 'its turn failed' : 'never read');
  }
});

test('a turn that compacted leaves the result to the next one, which starts from its handover', () => {
  for (const before of [true, false]) {
    const w = world();
    splitAndEnd(w, [part('Short'), part('Long')]);
    const [short] = w.lanes.started;
    const offered = atWork(w);
    const compacts = () => applyFold(w.db, 'ag_ava', CHAT, { handover: HANDOVER }, [], w.clock.now());
    if (before) compacts();
    w.lanes.end(short, 'done', { answer: 'The short one is done.' });
    if (before) assert.equal(offered[0].read(), '', 'not told any more');
    else { assert.match(offered[0].read(), /The short one is done\./); compacts(); offered[0].take(); }
    w.splits.afterParentTurn(LATER, 'done');
    assert.deepEqual(w.splits.pendingResults('ag_ava', CHAT)?.splitIds, [short], before ? 'compacted first' : 'read only after it compacted');
  }
});

test('a result already in a turn\'s input is not told to it again', () => {
  const w = world();
  splitAndEnd(w, [part('Short'), part('Long')]);
  const offered = atWork(w);
  w.lanes.end(w.lanes.started[0], 'done', { answer: 'The short one is done.' });
  w.splits.pendingResults('ag_ava', CHAT); // the turn's input is built before its engine takes anything
  assert.equal(offered[0].read(), '');
});

test('the part chooses: "wake" wakes its origin, "quiet" takes back its origin\'s notify; a failed part always wakes', () => {
  const w = world();
  splitAndEnd(w, [part('Opens the next piece'), part('Marked', { notify: true }), part('Breaks'), part('Long')]);
  const [opens, marked, breaks] = w.lanes.started;
  assert.equal(w.splits.comesBack(marked, false, 'part'), true);
  w.lanes.end(marked, 'done', { answer: 'Only counts with the rest.' });
  assert.equal(wakesOf(w), 0, 'it chose quiet');
  assert.equal(w.splits.comesBack(opens, true, 'part'), true);
  w.lanes.end(opens, 'done', { answer: 'Go on with this.' });
  assert.equal(wakesOf(w), 1, 'it chose wake');
  const next = w.splits.pendingResults('ag_ava', CHAT)!;
  assert.deepEqual(next.splitIds, [opens, marked], 'the quiet one comes along');
  w.splits.markGathered('run_next', next.splitIds);
  assert.equal(wakesOf(w), 0);
  w.splits.comesBack(breaks, false, 'part');
  w.lanes.end(breaks, 'failed', { error: 'The engine broke.' });
  assert.equal(wakesOf(w), 1, 'what did not finish is never quiet');
  assert.equal(w.splits.comesBack(opens, true, 'part'), false, 'an ended part has nothing to choose');
});

test('an origin that calls a part back with "wake" is woken, whatever the part chooses', () => {
  const w = world();
  splitAndEnd(w, [part('Research'), part('Long')]);
  const [research] = w.lanes.started;
  w.splits.comesBack(research, true, 'origin');
  w.splits.comesBack(research, false, 'part');
  w.lanes.end(research, 'done', { answer: 'Half of it so far.' });
  assert.equal(wakesOf(w), 1);
});

test('a restart keeps the choice and the unread result', () => {
  const w = world();
  const groupId = splitAndEnd(w, [part('Short'), part('Chose', {}), part('Long')]);
  const [short, chose] = w.lanes.started;
  w.lanes.end(short, 'done', { answer: 'The short one is done.' });
  w.splits.comesBack(chose, true, 'part');
  const again = w.restart();
  assert.equal(again.splits.list({ groupId })[0].splits[1].notify, true, 'on its row');
  assert.deepEqual(again.splits.pendingResults('ag_ava', CHAT)?.splitIds, [short]);
});

test('a part\'s closing text is its result, whatever it says after it; the last closing text holds', () => {
  const w = world();
  splitAndEnd(w, [part('Closes'), part('Long')]);
  const [closes] = w.lanes.started;
  const { runId } = w.lanes.lanes.get(closes)!;
  const long = `${'A finding of some length. '.repeat(400)}The end.`; // over one journal item
  assert.equal(journalAnswer(w.services, runId, 'A first try.', 'internal', undefined, 'call_1'), true);
  assert.equal(journalAnswer(w.services, runId, long, 'internal', undefined, 'call_2'), true);
  w.lanes.end(closes, 'done', { answer: 'Done.' });
  const { text } = w.splits.pendingResults('ag_ava', CHAT)!;
  assert.match(text, /A finding of some length\.[\s\S]*The end\./);
  assert.doesNotMatch(text, /A first try|\nDone\./);
});
