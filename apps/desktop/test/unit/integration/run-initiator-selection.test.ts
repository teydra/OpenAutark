import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { boot } from './world.ts';
import { PeopleService } from '../../../src/runtime/people/service.ts';

test('real dispatcher attributes only an unread, qualifying exact message across all selected wakes', async t => {
  for (const label of [
    'same message', 'mixed group', 'different messages coalesced', 'unknown rider', 'already read', 'deleted',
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
        const source = { memberId: label === 'wrong author' ? otherAuthor : author, messageId: first.id, messageSeq: first.seq };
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
        const second = post('Later unseen line');
        if (label === 'same message' || label === 'mixed group') {
          w.wakes.wake({ ...line, coalesceKey: 'second-wake-in-same-group' }, label === 'same message'
            ? source : { memberId: author, messageId: second.id, messageSeq: second.seq });
        }
        if (label === 'different messages coalesced') w.wakes.wake(line, { memberId: author, messageId: second.id, messageSeq: second.seq });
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
          label === 'same message' ? author : null);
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
