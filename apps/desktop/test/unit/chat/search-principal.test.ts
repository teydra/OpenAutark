// Synthetic tool contexts only. No transport, other runtime or on-disk database.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { ChatService, RuntimeServices } from '../../../src/runtime/contracts.ts';
import { ConversationRepo } from '../../../src/runtime/chat/conversation-repo.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { searchChats } from '../../../src/runtime/tools/builtin/chat-search.ts';
import { guestContext } from '../../../src/runtime/tools/guest.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { localAgentTurn, type ToolContext } from '../../../src/runtime/tools/types.ts';

const agent = { id: 'ag_ada', name: 'Ada' } as Agent;
const runId = 'run_search';
const chatId = 'ch_garden';
const base = { agent, runId, mode: 'general', signal: new AbortController().signal, status() {} };

function runtime(rankedSearch: boolean) {
  const services = {
    org: { get: (id: string) => id === agent.id ? agent : undefined },
    settings: { get: () => ({ chat: { rankedSearch }, profile: { timezone: 'UTC' } }) },
    clock: { now: () => 1 },
    runs: { item: () => ({ id: 'ri_search' }) },
    log: { warn() {} },
  } as unknown as RuntimeServices;
  const registry = new Registry({ services: () => services });
  registry.register(searchChats);
  return { services, registry };
}

for (const rankedSearch of [false, true]) {
  test(`chat.search (ranked=${rankedSearch}) allows a local member across chats and in one chat`, async t => {
    const { services, registry } = runtime(rankedSearch);
    const db = new Db(':memory:');
    services.db = db;
    t.after(() => db.close());
    migrate(db);
    const conversations = new ConversationRepo(db);
    const messages = new MessageRepo(db);
    conversations.insert({ id: chatId, title: 'Garden', titleNamed: true, createdBy: 'human', pinned: false, settings: {}, lastSeq: 1, createdAt: 1, updatedAt: 1 });
    conversations.upsertMember({ conversationId: chatId, memberId: agent.id, kind: 'agent', role: 'member', readSeq: 0, joinedAt: 1 });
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
    for (const args of [{ query }, { query, chatId }]) {
      const output = await registry.call(searchChats.name, args, turn, args.chatId ?? 'all');
      assert.match(JSON.stringify(output), /orchid garden/);
    }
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
