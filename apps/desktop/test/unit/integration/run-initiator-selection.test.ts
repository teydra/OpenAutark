import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { agent } from '../chat/harness.ts';
import { tempDir } from '../store/helpers.ts';
import { boot } from './world.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ingressSnapshot } from '../../../src/runtime/store/run-initiator.ts';
import { PeopleService } from '../../../src/runtime/people/service.ts';

for (const [scenario, name] of [
  ['singleton', 'credits an unchanged singleton'],
  ['current', 'loses attribution when a second connection merges input'],
  ['legacy', 'loses attribution when an older writer merges in place'],
  ['planning', 'loses attribution on an external commit after selection and before run insertion'],
] as const) {
  test(`shared wake ${name}`, async t => {
    const tmp = tempDir();
    const file = join(tmp.dir, 'shared.sqlite');
    const db = new Db(file);
    migrate(db);
    const other = new Db(file);
    t.after(() => { other.close(); db.close(); tmp.cleanup(); });
    const options = { agents: [agent('ag_tom', 'Tom')], brain: async () => ({ text: '<idle/>' }) };
    const w = boot({ db, ...options });
    const { bus, clock, services } = w;
    const peer = boot({ db: other, clock, ...options });
    services.catalog.list = () => { throw new Error('test router does not use catalog'); };
    const settings = services.settings.get();
    services.settings.get = () => ({ ...settings, routing: { ...settings.routing, allowPaidFallback: true } });
    const people = new PeopleService({ db, bus, clock, log: services.log, settings: services.settings, services: () => services });
    services.people = people;
    people.ensureOwner();
    const authorId = people.save({ name: 'Member A' }).id;
    const secondId = people.save({ name: 'Member B' }).id;
    const chat = w.chats.create({ agentIds: ['ag_tom'], people: [authorId, secondId], createdBy: 'human' });
    const line = { conversationId: chat.id, authorId, authorKind: 'human' as const };
    const first = w.chats.send({ ...line, body: 'Original input' }, { memberId: authorId });
    assert.equal(db.get('SELECT message_id FROM temp.wake_initiator')?.message_id, first.id);
    const pending = peer.wakes.list('ag_tom');
    assert.equal(pending.length, 1);
    const merge = scenario === 'current' || scenario === 'legacy';
    if (merge) {
      const additional = { ...line, authorId: secondId, body: 'Additional input' };
      if (scenario === 'legacy') {
        // Protected base 2f2d5f83 wrote the message, then merged the wake with this in-place UPDATE.
        const [wake] = pending;
        const stored = () => other.get('SELECT rowid, * FROM wakes WHERE id = ?', [wake.id]);
        const before = stored();
        peer.chats.send({ ...additional, deliver: false });
        assert.equal(other.run(
          `UPDATE wakes SET reason = ?, note = ?, due_at = ?, conversation_id = ?, task_id = ?, created_at = ?, attempts = ?,
             source = ?, source_label = ?, mail_origin = ? WHERE id = ?`,
          [wake.reason, wake.note ?? null, wake.dueAt, chat.id, null, wake.createdAt, wake.attempts, null, null, null, wake.id],
        ).changes, 1);
        assert.deepEqual(stored(), before, 'even the rowid and all stored fields are unchanged');
      } else peer.chats.send(additional, { memberId: secondId });
      assert.deepEqual(w.wakes.list('ag_tom'), pending, 'same key, clock and visible wake fields');
    }
    let planningWrites = 0;
    if (scenario === 'planning') {
      const start = services.runs.start.bind(services.runs);
      services.runs.start = (run, candidate) => {
        planningWrites = other.run('UPDATE wakes SET due_at = due_at WHERE claimed_at IS NOT NULL').changes;
        return start(run, candidate);
      };
    }
    try {
      w.start();
      await w.settle();
      if (scenario === 'planning') assert.equal(planningWrites, 1);
      assert.equal(w.turns.length, 1);
      assert.match(w.turns[0].input, /Original input/);
      if (merge) assert.match(w.turns[0].input, /Additional input/);
      assert.ok(w.wakes.list('ag_tom').every(wake => !wake.claimedAt && wake.reason !== 'message'));
      const row = db.get('SELECT initiator_person_id FROM runs WHERE id = ?', [w.turns[0].runId]);
      assert.equal(row?.initiator_person_id, scenario === 'singleton' ? authorId : null);
    } finally {
      w.crash();
      await w.dispatcher.stop();
    }
  });
}

test('real dispatcher requires one unmerged claim for an unread, qualifying exact message', async t => {
  for (const label of [
    'singleton', 'same message in two claims', 'mixed group', 'different messages coalesced', 'unknown rider', 'already read', 'deleted',
    'reused message ID', 'edited', 'wrong author', 'wrong chat', 'unavailable row', 'important source', 'failed transfer',
  ]) {
    await t.test(label, async () => {
      const w = boot({ agents: [agent('ag_tom', 'Tom'), agent('ag_lea', 'Lea')], brain: async () => ({ text: '<idle/>' }) });
      w.services.catalog.list = () => { throw new Error('test router does not use catalog'); };
      const settings = w.services.settings.get();
      w.services.settings.get = () => ({ ...settings, routing: { ...settings.routing, allowPaidFallback: true } });
      try {
        const { db, bus, clock, services } = w;
        const people = new PeopleService({ db, bus, clock, log: services.log, settings: services.settings, services: () => services });
        services.people = people;
        people.ensureOwner();
        const author = people.save({ name: 'Member A' }).id;
        const otherAuthor = people.save({ name: 'Member B' }).id;
        const chat = w.chats.create({ agentIds: ['ag_tom'], people: [author, otherAuthor], createdBy: 'human' });
        const otherChat = w.chats.create({ agentIds: [], people: [author], createdBy: 'human' });
        const post = (body: string, conversationId = chat.id, priority: 'normal' | 'important' = 'normal', clientId?: string) =>
          w.chats.send({ conversationId, body, authorId: author, authorKind: 'human', priority, clientId, deliver: false });
        const first = post('Original member message', label === 'wrong chat' ? otherChat.id : chat.id,
          label === 'important source' ? 'important' : 'normal', 'original-line');
        const line = { agentId: 'ag_tom', reason: 'message' as const, conversationId: chat.id };
        const source = { ...ingressSnapshot(db, first)!, memberId: label === 'wrong author' ? otherAuthor : author };
        w.wakes.wake(line, source);

        if (label === 'already read') w.chats.markRead(chat.id, 'ag_tom', first.seq);
        if (label === 'deleted' || label === 'reused message ID') w.chats.removeMessage(first.id, author);
        if (label === 'reused message ID') {
          const replacement = post('Different message reusing the old client ID', chat.id, 'normal', 'original-line');
          assert.equal(replacement.id, first.id);
          assert.notEqual(replacement.seq, first.seq);
        }
        if (label === 'edited') w.chats.edit(first.id, 'Edited member message', author);
        // Keep the turn legitimately runnable even when the exact original is no longer an unread source.
        // Also makes substituting a later line by the same member an incorrect way to verify.
        const second = label === 'singleton' ? first : post('Later unseen line');
        if (label === 'same message in two claims' || label === 'mixed group') {
          w.wakes.wake({ ...line, coalesceKey: 'second-wake-in-same-group' }, label === 'same message in two claims'
            ? source : ingressSnapshot(db, second)!);
        }
        if (label === 'different messages coalesced') w.wakes.wake(line, ingressSnapshot(db, second)!);
        if (label === 'unknown rider') {
          const rider = w.chats.create({ title: 'Release notes', agentIds: ['ag_tom', 'ag_lea'], humans: false, createdBy: 'ag_lea' });
          w.chats.send({ conversationId: rider.id, body: '@Tom ready', authorId: 'ag_lea', authorKind: 'agent', mentions: ['ag_tom'] });
        }
        if (label === 'failed transfer') {
          const claimed = w.wakes.claim('ag_tom');
          assert.equal(claimed.length, 1);
          w.wakes.release(claimed.map(wake => wake.id), undefined, true); // same release as a failed device handover
        }
        if (label === 'unavailable row') {
          const message = w.chats.message.bind(w.chats);
          w.chats.message = id => { if (id === first.id) throw new Error('lookup unavailable'); return message(id); };
        }

        w.start();
        await w.settle();
        assert.equal(w.turns.length, 1, 'one main turn, including any rider');
        const runId = w.turns[0]!.runId;
        assert.equal(w.db.get<{ initiator_person_id: string | null }>('SELECT initiator_person_id FROM runs WHERE id = ?', [runId])?.initiator_person_id,
          label === 'singleton' ? author : null);
        assert.equal('initiatorPersonId' in w.runs.get(runId)!, false);
        assert.equal(w.wakes.pending('ag_tom'), 0);
      } finally {
        w.crash();
        await w.dispatcher.stop();
        w.db.close();
      }
    });
  }
});
