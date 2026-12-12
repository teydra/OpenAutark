// Real SQLite/FTS search: access filtering happens before the result limit and ranking precedes recency.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { agent, harness } from './harness.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_ada', 'Ada'));
  h.org.add(agent('ag_tom', 'Tom'));
  const visible = h.chats.create({ agentIds: ['ag_ada'], createdBy: HUMAN_ID });
  const hidden = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  const repo = new MessageRepo(h.db);
  function post(chat: string, body: string, time: number) {
    const m = h.chats.send({ conversationId: chat, authorId: HUMAN_ID, body });
    repo.update({ ...m, createdAt: time });
    return m.id;
  }
  return { h, visible, hidden, repo, post };
}

test('search filters nonmembers before top N, including through chat service', () => {
  const { h, visible, hidden, repo, post } = setup();
  const allowed = post(visible.id, 'orchid', 1);
  for (let i = 0; i < 8; i++) post(hidden.id, 'orchid orchid orchid orchid', 100 + i);
  assert.deepEqual(repo.search('orchid', { memberId: 'ag_ada', limit: 1 }).map(m => m.id), [allowed]);
  assert.deepEqual(h.chats.search('orchid', { memberId: 'ag_ada', limit: 1 }).map(x => x.message.id), [allowed]);
  h.db.run('UPDATE members SET left_at = ? WHERE conversation_id = ? AND member_id = ?', [123, visible.id, 'ag_ada']);
  assert.deepEqual(repo.search('orchid', { memberId: 'ag_ada', limit: 1 }), []);
});

test('a sentence finds partial word overlap; stronger match outranks newer weak match', () => {
  const { visible, repo, post } = setup();
  const strong = post(visible.id, 'orchid harbor budget', 1);
  const weak = post(visible.id, 'orchid', 1000);
  const found = repo.search('Where was the orchid harbor budget agreed?', { memberId: 'ag_ada' }).map(m => m.id);
  assert.ok(found.includes(weak), 'partial overlap must be returned');
  assert.equal(found[0], strong, 'relevance beats recency');
});

test('AI is a whole word, not a prefix of airplane', () => {
  const { visible, repo, post } = setup();
  const actual = post(visible.id, 'AI makes notes', 1);
  post(visible.id, 'airplane boarding', 1000);
  assert.deepEqual(repo.search('AI', { memberId: 'ag_ada' }).map(m => m.id), [actual]);
});
