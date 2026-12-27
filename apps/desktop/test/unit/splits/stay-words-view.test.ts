// Piece C: what the person sees of a part that stays with a task: "Stays with <task> since <day>" on its row, a clock in place
// of a spinner, and a group that no longer shows as working once only resting parts are left in it.
// Owns: these assertions only. Never: the DOM, real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLiveGroup, partInLine, partReason, shownStatus, splitIconKind, statusLabel } from '../../../src/ui/splits/split-text.ts';
import { dayMonth } from '../../../src/ui/lib/format.ts';
import { groupView, viewForReader } from '../../../src/runtime/splits/views.ts';
import { actorOf } from '../../../src/runtime/rpc/actor.ts';
import { OWNER, settle, TestClient } from '../rpc/s1-helpers.ts';
import { OTTO, pc } from '../rpc/ceo-pc.ts';
import { SplitRepo } from '../../../src/runtime/store/splits.ts';
import { beginStay } from '../../../src/runtime/splits/stays.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import type { SplitService } from '../../../src/runtime/contracts/splits.ts';
import type { SplitGroupView, SplitView } from '../../../src/shared/model/splits.ts';
import { AVA, DAY, resting, stayWorld } from './stay-world.ts';

const clock = () => '14:02';
const readGroup = (w: ReturnType<typeof stayWorld>, groupId: string) => {
  const who = actorOf({ services: w.s, scope: OWNER });
  return viewForReader(w.db, w.splits.list({ groupId })[0]!, (chat) => !!who.access(chat));
};

test('a resting part reads "Stays with <task> since <day>", neither waiting to start nor working', () => {
  const w = stayWorld();
  const since = w.clock.now();
  const { groupId } = resting(w);
  w.clock.advance(3 * DAY);
  const group = readGroup(w, groupId);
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
  const line = () => readGroup(w, groupId).splits[0]!.waits!.line;
  assert.equal(line(), 'Stays with Home');
  w.splits.stayWith(id, { conversationId: direct });
  assert.equal(line(), 'Stays with its 1:1 chat');
});

for (const user of [1, 2] as const) {
  test(`CEO ${user}: a stay gets the same access check in reads and events, against its own chat`, async (t) => {
    const at = pc(t, user);
    const repo = new SplitRepo(at.db);
    const now = at.clock.now();
    const group = { id: 'sg_places', agentId: OTTO, parentRunId: 'rn_places', thread: 'main', goal: 'Places', ultra: false, status: 'running', parts: 0, createdAt: now } as const;
    at.db.run("INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES (?, ?, '{}', 'human', 0, 0)", [OTTO, 'Otto']);
    repo.saveGroup(group);
    at.db.run('UPDATE conversations SET title = ? WHERE id = ?', ['My chat', at.mine.id]);
    at.db.run('UPDATE conversations SET title = ? WHERE id = ?', ['Other CEO’s chat', at.theirs.id]);
    const task = at.tasks.create({ kind: 'quest', title: 'Top task', assigneeKind: 'agent', assigneeId: OTTO, createdBy: 'human' });
    const room = threadOf(at.services, task.id, OTTO);
    const todo = at.tasks.create({ parentId: task.id, title: 'Child to-do', assigneeKind: 'agent', assigneeId: OTTO, createdBy: 'human' });
    const newPart = (idx: number, conversationId: string, taskId?: string) => {
      const id = `sp_place_${idx}`;
      repo.saveSplit({ id, groupId: group.id, agentId: OTTO, idx, of: idx, title: 'Part', brief: 'Brief', context: 'brief',
        after: [], worktree: false, status: 'queued', attempts: 1, createdAt: now });
      beginStay(at, { splitId: id, agentId: OTTO, conversationId, taskId }, { rests: true, notes: [] });
      return id;
    };
    newPart(1, at.mine.id, task.id); // a stale/mismatched task reference must not replace the chat title
    const otherPart = newPart(2, at.theirs.id);
    newPart(3, room.id, todo.id);
    newPart(4, 'cv_missing', task.id);

    const view = () => groupView({ db: at.db, repo, runs: at.services.runs }, group);
    const reads: Pick<SplitService, 'list' | 'get'> = {
      list: () => [view()],
      get: (id) => { const placed = view(); const split = placed.splits.find((part) => part.id === id); return split && { group: placed, split }; },
    };
    at.services.splits = reads as SplitService;
    const generic = 'Stays with its chat';
    const raw = view();
    const labels = (one: SplitGroupView) => one.splits.map((part) => part.waits?.line);
    assert.deepEqual(labels(raw), Array(4).fill(generic), 'the bus view has no reader');
    const anonymous = new TestClient(at.server, { kind: 'owner' });
    for (const client of [at.window, at.phone, anonymous]) await client.call('events.subscribe', { topics: [`runs:${OTTO}`] });
    at.bus.emit('split.upserted', raw);
    await settle();
    for (const client of [at.window, at.phone, anonymous]) {
      const expected = client === anonymous ? Array(4).fill(generic) : ['Stays with My chat', generic, 'Stays with Child to-do', generic];
      const [listed] = await client.call<SplitGroupView[]>('splits.list', { groupId: group.id });
      const found = await client.call<{ group: SplitGroupView; split: SplitView }>('splits.get', { id: otherPart });
      assert.equal(found.split.waits?.line, generic);
      assert.deepEqual(labels(listed), expected);
      assert.deepEqual(labels(found.group), expected);
      const events = client.events('split.upserted');
      assert.equal(events.length, 1);
      assert.deepEqual(labels(events[0].data as SplitGroupView), expected);
    }
    assert.deepEqual(labels(raw), Array(4).fill(generic), 'projecting for one reader never changes what goes to another');
  });
}

test('a part without a stay keeps its words: a command it waits for, its error, its state', () => {
  assert.equal(partReason({ waits: { line: 'Waits for: npm test', since: 5 } }, clock), 'Waits for: npm test, since 14:02');
  assert.equal(partReason({ error: 'Its model was gone.' }, clock), 'Its model was gone.');
  assert.deepEqual([statusLabel({ status: 'queued' }), statusLabel({ status: 'queued', waits: { line: 'Waits', since: 5 } })], ['Queued', 'Waiting']);
});
