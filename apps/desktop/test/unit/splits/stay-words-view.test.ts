// Piece C: what the person sees of a part that stays with a task: "Stays with <task> since <day>" on its row, a clock in place
// of a spinner, and a group that no longer shows as working once only resting parts are left in it.
// Owns: these assertions only. Never: the DOM, real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLiveGroup, partInLine, partReason, shownStatus, splitIconKind, statusLabel } from '../../../src/ui/splits/split-text.ts';
import { dayMonth } from '../../../src/ui/lib/format.ts';
import { AVA, DAY, resting, stayWorld } from './stay-world.ts';

const clock = () => '14:02';

test('a resting part reads "Stays with <task> since <day>", neither waiting to start nor working', () => {
  const w = stayWorld();
  const since = w.clock.now();
  const { groupId } = resting(w);
  w.clock.advance(3 * DAY);
  const group = w.splits.list({ groupId })[0]!;
  const part = group.splits[0]!;
  assert.deepEqual(part.waits, { line: 'Stays with Backups', since, stays: true });
  assert.equal(partReason(part, clock), `Stays with Backups since ${dayMonth(since)}`);
  assert.equal(partInLine(part, clock), `#1 Backups · Stays with Backups since ${dayMonth(since)}`);
  assert.equal(statusLabel(part), 'Resting');
  assert.equal(splitIconKind(shownStatus(part)), 'waiting');
  assert.equal(isLiveGroup(group), false, 'its group is no longer at work');
});

test('while it answers it is a running part, and its group works', () => {
  const w = stayWorld();
  const { groupId } = resting(w);
  w.says('How are they?');
  const group = w.splits.list({ groupId })[0]!;
  assert.deepEqual([group.splits[0]!.status, group.splits[0]!.waits, statusLabel(group.splits[0]!), isLiveGroup(group)], ['running', undefined, 'Running', true]);
});

test('a group with another part still at work goes on showing so', () => {
  const w = stayWorld();
  const { groupId } = resting(w, [{ title: 'Backups', brief: 'Look after them.' }, { title: 'Release', brief: 'Check it.' }]);
  assert.equal(isLiveGroup(w.splits.list({ groupId })[0]!), true);
});

test('a chat is named by its title, a 1:1 without one in plain words', () => {
  const w = stayWorld();
  const direct = w.s.chats.create({ agentIds: [AVA], createdBy: 'human' }).id;
  const groupId = w.split([{ title: 'Backups', brief: 'Look after them.' }]);
  const id = w.row(groupId).id;
  w.splits.stayWith(id, { conversationId: w.home });
  w.lanes.end(id, 'done', { answer: 'Set up.' });
  const line = () => w.splits.list({ groupId })[0]!.splits[0]!.waits!.line;
  assert.equal(line(), 'Stays with Home');
  w.splits.stayWith(id, { conversationId: direct });
  assert.equal(line(), 'Stays with its 1:1 chat');
});

test('a part without a stay keeps its words: a command it waits for, its error, its state', () => {
  assert.equal(partReason({ waits: { line: 'Waits for: npm test', since: 5 } }, clock), 'Waits for: npm test, since 14:02');
  assert.equal(partReason({ error: 'Its model was gone.' }, clock), 'Its model was gone.');
  assert.deepEqual([statusLabel({ status: 'queued' }), statusLabel({ status: 'queued', waits: { line: 'Waits', since: 5 } })], ['Queued', 'Waiting']);
});
