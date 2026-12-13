import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { boot } from './world.ts';

test('dispatcher and real executor write unanimous local attribution only, including all grouped wakes and riders', async t => {
  for (const [label, expected] of [['same', 'member-a'], ['mixed group', null], ['unknown rider', null]] as const) {
    await t.test(label, async () => {
      const w = boot({ agents: [agent('ag_tom', 'Tom'), agent('ag_lea', 'Lea')], brain: async () => ({ text: '<idle/>' }) });
      w.services.catalog.list = () => { throw new Error("Synthetic catalog unavailable; the test uses its own fake router."); };
      const settings = w.services.settings.get();
      w.services.settings.get = () => ({ ...settings, routing: { ...settings.routing, allowPaidFallback: true } });
      try {
        const chat = w.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
        // Synthetic delivery: the queue accepts evidence only on its internal, separate argument.
        w.chats.send({ conversationId: chat.id, body: 'Synthetic human line', authorId: 'human', deliver: false });
        const line = { agentId: 'ag_tom', reason: 'message' as const, conversationId: chat.id };
        w.wakes.wake(line, { memberId: 'member-a' });
        w.wakes.wake({ ...line, coalesceKey: 'second-wake-in-same-group' }, { memberId: label === 'mixed group' ? 'member-b' : 'member-a' });
        if (label === 'unknown rider') {
          const rider = w.chats.create({ title: 'Release notes', agentIds: ['ag_tom', 'ag_lea'], humans: false, createdBy: 'ag_lea' });
          w.chats.send({ conversationId: rider.id, body: '@Tom ready', authorId: 'ag_lea', authorKind: 'agent', mentions: ['ag_tom'] });
        }
        w.start();
        await w.settle();
        assert.equal(w.turns.length, 1, 'one main turn, including any rider');
        const runId = w.turns[0]!.runId;
        assert.equal(w.db.get<{ initiator_person_id: string | null }>('SELECT initiator_person_id FROM runs WHERE id = ?', [runId])?.initiator_person_id, expected);
        assert.equal('initiatorPersonId' in w.runs.get(runId)!, false);
        assert.equal(w.wakes.pending('ag_tom'), 0);
      } finally {
        w.crash();
        w.db.close();
      }
    });
  }
});
