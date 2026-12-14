// Synthetic tool contexts only. No transport, other runtime or on-disk database.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { ChatService, RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import { ConversationRepo } from '../../../src/runtime/chat/conversation-repo.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { searchChats } from '../../../src/runtime/tools/builtin/chat-search.ts';
import { guestContext } from '../../../src/runtime/tools/guest.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { localAgentTurn, text, type ToolContext } from '../../../src/runtime/tools/types.ts';

const agent = { id: 'ag_ada', name: 'Ada' } as Agent;
const runId = 'run_search';
const chatId = 'ch_garden';
const base = { agent, runId, mode: 'general', signal: new AbortController().signal, status() {} };

function runtime(rankedSearch: boolean) {
  const services = {
    org: { get: (id: string) => id === agent.id ? agent : undefined },
    settings: { get: () => ({ chat: { rankedSearch }, profile: { timezone: 'UTC' } }) },
    clock: { now: () => 1 },
    log: { warn() {} },
  } as unknown as RuntimeServices;
  const registry = new Registry({ services: () => services });
  registry.register(searchChats);
  return { services, registry };
}

for (const rankedSearch of [false, true]) {
  test(`chat.search (ranked=${rankedSearch}) rejects an agent archived after the turn started`, async t => {
    const { services, registry } = runtime(rankedSearch);
    const turn = { ...base, ...localAgentTurn(services, agent, runId) };
    t.mock.method(services.org, 'get', () => ({ ...agent, archivedAt: 0 }));
    const args = { query: 'orchid' };
    await assert.rejects(searchChats.run(args, { ...turn, services }), { code: 'forbidden' });
    const run = t.mock.method(registry.get(searchChats.name)!, 'run');
    const output = await registry.call(searchChats.name, args, turn, '');
    assert.equal(output.isError, true);
    assert.match(JSON.stringify(output), /verified agent/);
    assert.equal(run.mock.callCount(), 0);
  });

  test(`chat.search (ranked=${rankedSearch}) searches across chats and in one chat without replay after membership ends`, async t => {
    const { services, registry } = runtime(rankedSearch);
    const db = new Db(':memory:');
    services.db = db;
    t.after(() => db.close());
    migrate(db);
    services.runs = new Journal({ db, bus: new Bus(), clock: services.clock });
    services.runs.start({ id: runId, agentId: agent.id, trigger: 'manual' });
    const conversations = new ConversationRepo(db);
    const messages = new MessageRepo(db);
    conversations.insert({ id: chatId, title: 'Garden', titleNamed: true, createdBy: 'human', pinned: false, settings: {}, lastSeq: 1, createdAt: 1, updatedAt: 1 });
    const member = { conversationId: chatId, memberId: agent.id, kind: 'agent', role: 'member', readSeq: 0, joinedAt: 1 } as const;
    conversations.upsertMember(member);
    messages.insert({
      id: 'msg_iris', conversationId: chatId, seq: 1, authorId: 'human', authorKind: 'human', kind: 'text',
      body: 'orchid garden', attachments: [], mentions: [], priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: 1,
    });
    services.chats = {
      get: (id: string) => conversations.get(id),
      members: (id: string) => conversations.members(id),
      search(query, options = {}) {
        assert.equal(options.memberId, agent.id);
        const ranked = services.settings.get().chat?.rankedSearch === true;
        return messages.search(query, options, ranked).map(message => ({ message, snippet: message.body }));
      },
    } as ChatService;
    const turn = { ...base, ...localAgentTurn(services, agent, runId) };
    const query = rankedSearch ? 'orchid river' : 'orch gard';
    const searches = [{ query }, { query, chatId }];
    for (const args of searches) {
      const output = await registry.call(searchChats.name, args, turn, args.chatId ?? 'all');
      assert.match(JSON.stringify(output), /orchid garden/);
    }

    assert.ok(conversations.leave(chatId, agent.id, 2));
    // Keep only the result for the single-chat call, as if its call row failed to journal.
    assert.equal(db.run('DELETE FROM run_items WHERE idem_key = ?', [`${runId}:${chatId}`]).changes, 1);
    const reads = t.mock.method(db, 'get');
    const search = t.mock.method(services.chats, 'search');
    for (const args of searches) {
      const replay = await registry.call(searchChats.name, args, turn, args.chatId ?? 'all');
      assert.equal(replay.isError, true);
      assert.match(JSON.stringify(replay), /withheld/);
      assert.doesNotMatch(JSON.stringify(replay), /orchid garden/);
    }
    assert.equal(search.mock.callCount(), 0);
    const journalReads = reads.mock.calls.map(call => call.arguments[0]).filter(sql => /\brun_items\b/i.test(sql));
    assert.ok(journalReads.length > 0);
    for (const sql of journalReads) assert.match(sql, /^SELECT 1 AS hit FROM run_items/i);

    const left = await registry.call(searchChats.name, { query }, turn, 'left');
    assert.ok(!left.isError);
    assert.deepEqual(left.content, text('No matches.').content);
    conversations.upsertMember({ ...member, joinedAt: 3 });
    const retry = await registry.call(searchChats.name, { query }, turn, 'all');
    assert.match(JSON.stringify(retry), /withheld/, 'even a current member needs a fresh call id');
    const fresh = await registry.call(searchChats.name, { query, chatId }, turn, 'fresh');
    assert.match(JSON.stringify(fresh), /orchid garden/);
    assert.equal(search.mock.callCount(), 2);
  });

  test(`chat.search (ranked=${rankedSearch}) denies guests, foreign turns and unverified callers before readers`, async () => {
    const { services, registry } = runtime(rankedSearch);
    const foreign = runtime(rankedSearch).services;
    const local = { ...base, ...localAgentTurn(services, agent, runId) };
    // Construct the contexts locally, without dispatching a guest call.
    const guests = (['company', 'pc'] as const).map(kind => guestContext(services,
      { agentId: agent.id, name: searchChats.name, runId, args: {} }, { kind, id: kind, name: kind }, base.signal));
    const callers: Omit<ToolContext, 'services'>[] = [
      ...guests, base, { ...base, ...localAgentTurn(foreign, agent, runId) },
      { ...local, runId: 'run_other' }, { ...local, agent: { ...agent } },
      { ...base, ...localAgentTurn(services, { ...agent, id: 'ag_unknown' }, runId) },
      { ...local, fromPc: 'pc' },
    ];
    const reads: string[] = [];
    for (const key of ['chats', 'db']) {
      Object.defineProperty(services, key, { get() { reads.push(key); throw new Error('unexpected read'); } });
    }
    for (const caller of callers) {
      for (const args of [{ query: 'orchid' }, { query: 'orchid', chatId, limit: 1 }]) {
        await assert.rejects(searchChats.run(args, { ...caller, services }), { code: 'forbidden' });
        // No call id, so even the refusal needs no journal lookup.
        const output = await registry.call(searchChats.name, args, caller, '');
        assert.equal(output.isError, true);
        assert.match(JSON.stringify(output), /verified agent/);
      }
    }
    assert.deepEqual(reads, []);
  });
}
