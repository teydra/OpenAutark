// Real SQLite/FTS search: only authorized matches affect the order and limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { localAgentTurn, text, type ToolContext } from '../../../src/runtime/tools/types.ts';
import { agent, harness } from './harness.ts';

const tool = chatTools.find(item => item.name === 'chat.read')!; // with a query (chat.search before 19.12.2026)

function setup() {
  const h = harness();
  const settings = new SettingsStore({ bus: h.bus, clock: h.clock });
  h.services.settings = settings;
  h.org.add(agent('ag_ada', 'Ada'));
  h.org.add(agent('ag_tom', 'Tom'));
  const visible = h.chats.create({ title: 'Moon garden', agentIds: ['ag_ada'], createdBy: HUMAN_ID });
  const hidden = h.chats.create({ title: 'Copper observatory', agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  const repo = new MessageRepo(h.db);
  function post(chat: string, body: string, time: number) {
    const m = h.chats.send({ conversationId: chat, authorId: HUMAN_ID, body });
    repo.update({ ...m, createdAt: time });
    return m.id;
  }
  const ctx: ToolContext = {
    ...localAgentTurn(h.services, h.org.require('ag_ada'), 'run_search'), services: h.services, mode: 'general',
    signal: new AbortController().signal, status() {},
  };
  const search = (query: string, limit?: number, chatId?: string) => tool.run({ query, limit, chat: chatId }, ctx);
  const enable = () => settings.update({ chat: { rankedSearch: true } });
  return { h, visible, hidden, post, ctx, settings, search, enable };
}

test('chat.read with a query keeps all-word prefixes until explicitly enabled and restores them on reset', async () => {
  const { h, visible, post, settings, search, enable } = setup();
  post(visible.id, 'orchid harbor budget', 1);
  post(visible.id, 'orchid orchid orchid orchid', 1000);
  post(visible.id, 'AI makes notes', 2);
  post(visible.id, 'airplane boarding', 3);
  const sentence = 'Where was the orchid harbor budget agreed?';
  assert.throws(() => settings.update({ chat: { rankedSearch: 'true' as never } }), /chat\.rankedSearch/);
  const original = await search('orchid harbor');
  assert.match(JSON.stringify(original), /orchid harbor budget/);
  assert.doesNotMatch(JSON.stringify(original), /orchid orchid/);
  assert.deepEqual(await search(sentence), text('No matches.'));
  const short = await search('AI');
  assert.match(JSON.stringify(short), /airplane boarding/);
  assert.match(JSON.stringify(short), /AI makes notes/);

  enable();
  h.db.exec('PRAGMA query_only = ON');
  assert.match(JSON.stringify(await search(sentence)), /orchid harbor budget.*orchid orchid/);
  assert.deepEqual(await search(sentence, 1), original);
  assert.deepEqual(await search('the und in'), text('No matches.'));
  const exact = await search('AI');
  assert.match(JSON.stringify(exact), /AI makes notes/);
  assert.doesNotMatch(JSON.stringify(exact), /airplane/);
  assert.equal(h.chats.search(sentence).length, 0, 'unscoped UI searches stay on the original query');
  settings.update({ chat: { rankedSearch: false } });
  assert.deepEqual(await search('orchid harbor'), original);
  assert.deepEqual(await search('AI'), short);
});

test('an explicit chat narrows ranked matches before the limit, including folded words', async () => {
  const { h, visible, ctx, post, search, enable } = setup();
  const second = h.chats.create({ title: 'River walk', agentIds: [ctx.agent.id], createdBy: HUMAN_ID });
  post(visible.id, 'Müller', 1);
  post(second.id, 'Müller Rechnung', 2);
  enable();
  const query = 'Mueller Rechnungen';
  assert.match(JSON.stringify(await search(query, 1)), /River walk.*Müller Rechnung/);
  assert.match(JSON.stringify(await search(query, 1, visible.id)), /Moon garden.*Müller/);
  const hits = h.chats.search(query, { memberId: ctx.agent.id, excludeConversations: [second.id], limit: 1 });
  assert.deepEqual(hits.map(hit => hit.message.conversationId), [visible.id]);
});

for (const rankedSearch of [false, true]) {
  test(`chat.search (ranked=${rankedSearch}) scopes before limit and rejects an inaccessible chatId`, async () => {
    const { h, visible, hidden, post, ctx, search, enable } = setup();
    if (rankedSearch) enable();
    const query = 'orchid harbor';
    const scope = { memberId: ctx.agent.id, limit: 1 };
    const allowed = post(visible.id, rankedSearch ? 'orchid beside the pond' : 'orchid harbor beside the pond', 1);
    const before = await search(query, 1);
    assert.match(JSON.stringify(before), /Moon garden.*beside the pond/);
    for (let i = 0; i < 64; i++) post(hidden.id, `orchid harbor starlight ${i}`, 100 + i);
    assert.deepEqual(await search(query, 1), before);
    assert.deepEqual(await search(query, 1, visible.id), before);
    assert.deepEqual(await search('starlight'), text('No matches.'));
    await assert.rejects(search(query, 1, hidden.id), { code: 'forbidden' });
    assert.deepEqual(h.chats.search(query, scope).map(hit => hit.message.id), [allowed]);
    assert.deepEqual(h.chats.search(query, { ...scope, conversationId: hidden.id }), []);
    assert.deepEqual(h.chats.search(query, { ...scope, excludeConversations: [visible.id] }), []);
    h.db.run('UPDATE members SET left_at = ? WHERE conversation_id = ? AND member_id = ?', [123, visible.id, ctx.agent.id]);
    assert.deepEqual(await search(query, 1), text('No matches.'));
    await assert.rejects(search(query, 1, visible.id), { code: 'forbidden' });
  });

  test(`chat.search (ranked=${rankedSearch}) cannot search as an absent or ambiguous caller`, async () => {
    const { h, visible, post, ctx, enable } = setup();
    if (rankedSearch) enable();
    post(visible.id, 'orchid', 1);
    for (const id of [undefined, '', '   ', HUMAN_ID, 'ag_unknown']) {
      const caller = { ...ctx, agent: { ...ctx.agent, id: id as string } };
      await assert.rejects(tool.run({ query: 'orchid' }, caller), { code: 'forbidden' });
      await assert.rejects(tool.run({ query: 'orchid', chat: visible.id }, caller), { code: 'forbidden' });
    }
    for (const memberId of [undefined, '', '   ']) assert.deepEqual(h.chats.search('orchid', { memberId }), []);
  });

  test(`chat.search (ranked=${rankedSearch}) keeps the same winner when nonmember matches are added`, async () => {
    const { visible, hidden, post, search, enable } = setup();
    if (rankedSearch) enable();
    const query = rankedSearch ? 'orchid harbor quartz' : 'orch harb';
    // Coverage wins over recency when ranked. In prefix mode, longer hidden rows used to
    // raise the index's average length enough for the older repeated terms to win on BM25.
    post(visible.id, 'orchid harbor tulip', rankedSearch ? 1 : 2);
    post(visible.id, rankedSearch ? 'quartz iris' : 'orchid harbor orchid harbor iris beside the quiet pond', rankedSearch ? 2 : 1);
    const winner = await search('tulip', 1);
    assert.match(JSON.stringify(winner), /Moon garden.*orchid harbor tulip/);
    async function checkResults() {
      for (const chatId of [undefined, visible.id]) {
        assert.deepEqual(await search(query, 1, chatId), winner);
        assert.match(JSON.stringify(await search(query, 2, chatId)), /tulip.*iris/);
      }
    }
    await checkResults();
    for (let i = 0; i < 16; i++) post(hidden.id, 'orchid harbor along the river under a bright sky with many boats near the bridge', 100 + i);
    await checkResults();
  });

  test(`member search (ranked=${rankedSearch}) orders equal matches by newest first, then by message id`, () => {
    const { h, visible, post, enable } = setup();
    if (rankedSearch) enable();
    const older = post(visible.id, 'orchid', 1);
    for (const clientId of ['msg_bbbbbbbb', 'msg_aaaaaaaa']) {
      h.chats.send({ conversationId: visible.id, authorId: HUMAN_ID, body: 'orchid', clientId });
    }
    assert.deepEqual(h.chats.search('orchid', { memberId: 'ag_ada' }).map(hit => hit.message.id), ['msg_aaaaaaaa', 'msg_bbbbbbbb', older]);
  });
}
