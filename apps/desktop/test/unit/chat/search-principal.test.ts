// Synthetic tool contexts only. No transport, other runtime or on-disk database.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { ChatService, RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import { ConversationRepo } from '../../../src/runtime/chat/conversation-repo.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { guestContext } from '../../../src/runtime/tools/guest.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { localAgentTurn, text, type ToolContext } from '../../../src/runtime/tools/types.ts';

// chat.read with a query searches (chat.search before 19.12.2026, still its old name: the single-chat calls below use it).
const searchChats = chatTools.find(tool => tool.name === 'chat.read')!;
const OLD_NAME = 'chat.search';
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

function replayFixture(t: TestContext) {
  const { services, registry } = runtime(false);
  const db = new Db(':memory:');
  t.after(() => db.close());
  migrate(db);
  services.db = db;
  const journal = new Journal({ db, bus: new Bus(), clock: services.clock });
  services.runs = journal;
  journal.start({ id: runId, agentId: agent.id, trigger: 'manual' });
  const path = t.mock.fn(() => { throw new Error('unexpected sidecar'); });
  services.files = { path } as unknown as RuntimeServices['files'];
  const run = t.mock.fn(async () => text('unexpected execution'));
  registry.register({ name: 'ordinary', category: 'read', description: 'fixture', inputSchema: { type: 'object' }, run });
  const search = t.mock.method(registry.get(searchChats.name)!, 'run');
  const turn = { ...base, ...localAgentTurn(services, agent, runId) };
  const denied = new Set<string>();
  const seed = (callId: string, name: string | undefined, callName?: string) => {
    const idemKey = `${runId}:${callId}`;
    const deny = name !== 'ordinary' || callName === searchChats.name;
    if (callName) {
      const call = journal.item(runId, { kind: 'tool_call', name: callName, idemKey, data: { callId, args: { query: deny ? 'private' : 'visible' } } });
      if (deny) denied.add(call.id);
    }
    const result = journal.item(runId, {
      kind: 'tool_result', name, idemKey: `${idemKey}:result`,
      data: { callId, output: text(deny ? 'private output' : 'visible output'),
        ...(deny ? { outputBlob: 'a'.repeat(64), fileObservation: { path: 'private' } } : {}) },
    });
    if (deny) denied.add(result.id);
    return result.id;
  };
  const pair = seed('sc_pair', searchChats.name, searchChats.name);
  const alone = seed('solo', searchChats.name);
  const unknown = seed('unknown', undefined);
  const conflict = seed('conflict', 'ordinary', searchChats.name);
  const ordinary = seed('sc_good', 'ordinary', 'ordinary');
  const ordinarySolo = seed('good_solo', 'ordinary');
  const unkeyed = seed('unkeyed', undefined);
  const mislabeled = seed('mislabeled', searchChats.name);
  db.run('UPDATE run_items SET idem_key = NULL WHERE idem_key = ?', [`${runId}:unkeyed:result`]);
  // Neither a pruned copy nor a payload pointing at the ordinary call establishes an origin.
  db.run("UPDATE run_items SET data = json_set(data, '$.callId', 'sc_good') WHERE name IS NULL");

  // No named search rows here. Even a matching callId inside the payload cannot establish origin.
  const legacyRun = 'run_legacy';
  journal.start({ id: legacyRun, agentId: agent.id, trigger: 'manual' });
  journal.item(legacyRun, { kind: 'tool_call', name: 'ordinary', data: { callId: 'legacy', args: {} } });
  const legacyResult = (name?: string) => {
    const result = journal.item(legacyRun, { kind: 'tool_result', name,
      data: { callId: 'legacy', output: name ? 'visible output' : 'private output' } });
    if (!name) denied.add(result.id);
    return result.id;
  };
  const unresolved = legacyResult();
  const named = legacyResult('ordinary');

  // A virtual column sees actual reads, including SELECT *, JSON extraction in SQLite and reads
  // hidden by best-effort journal catches. Allowed rows in the same run exercise the spy too.
  const reads: string[] = [];
  db.raw.function('observe_read', { deterministic: true }, (id, value) => {
    reads.push(String(id));
    return value;
  });
  db.exec(`ALTER TABLE run_items RENAME COLUMN data TO stored_data;
    ALTER TABLE run_items ADD COLUMN data TEXT GENERATED ALWAYS AS (observe_read(id, stored_data)) VIRTUAL;`);
  reads.length = 0; // ALTER TABLE validates the existing rows.
  const writes = t.mock.method(journal, 'item');
  const check = () => {
    assert.deepEqual(reads.filter(id => denied.has(id)), [], 'no denied payload reads');
    assert.equal(path.mock.callCount(), 0);
    assert.equal(writes.mock.callCount(), 0);
    assert.equal(search.mock.callCount(), 0);
    assert.equal(run.mock.callCount(), 0);
  };
  return { registry, services, turn, ids: [pair, alone, unknown, conflict, unkeyed, mislabeled], ordinary, ordinarySolo, unresolved, named, check, reads };
}

test('registry refuses or withholds search pairs and lone results before opening either journal row', async t => {
  const { registry, turn, check, reads } = replayFixture(t);
  for (const id of ['sc_pair', 'solo']) {
    const denied = await registry.call(searchChats.name, { query: 'other' }, base, id);
    assert.match(JSON.stringify(denied), /verified agent/);
    assert.match(JSON.stringify(await registry.call(searchChats.name, { query: 'other' }, turn, id)), /withheld/);
  }
  for (const id of ['sc_pair', 'solo', 'unknown', 'conflict']) {
    assert.match(JSON.stringify(await registry.call('ordinary', {}, turn, id)), /withheld/);
  }
  check();
  assert.equal(reads.length, 0);
  for (const id of ['sc_good', 'good_solo']) assert.deepEqual(await registry.call('ordinary', {}, turn, id), text('visible output'));
  assert.equal(reads.length, 2);
  check();
});

test('a concurrent resend under another tool cannot join a running search or execute after the gate', async t => {
  const { registry, services } = runtime(false);
  const db = new Db(':memory:');
  t.after(() => db.close());
  migrate(db);
  services.db = db;
  services.runs = new Journal({ db, bus: new Bus(), clock: services.clock });
  services.runs.start({ id: runId, agentId: agent.id, trigger: 'manual' });
  const turn = { ...base, ...localAgentTurn(services, agent, runId) };
  const run = t.mock.fn(async () => text('unexpected execution'));
  registry.register({ name: 'ordinary', category: 'read', description: 'fixture', inputSchema: { type: 'object' }, run });
  const search = t.mock.method(registry.get(searchChats.name)!, 'run', async () => text('private'));
  const [first, retry] = await Promise.all([
    registry.call(searchChats.name, { query: 'orchid' }, turn, 'same'),
    registry.call('ordinary', {}, turn, 'same'),
  ]);
  assert.match(JSON.stringify(first), /private/);
  assert.match(JSON.stringify(retry), /withheld/);
  assert.doesNotMatch(JSON.stringify(retry), /private/);
  assert.equal(search.mock.callCount(), 1);
  assert.equal(run.mock.callCount(), 0);
});

for (const rankedSearch of [false, true]) {
  test(`chat.read with a query (ranked=${rankedSearch}) rejects an agent archived after the turn started`, async t => {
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

  test(`chat.read with a query (ranked=${rankedSearch}) searches across chats and in one chat without replay after membership ends`, async t => {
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
      const output = await registry.call(args.chatId ? OLD_NAME : searchChats.name, args, turn, args.chatId ?? 'all');
      assert.match(JSON.stringify(output), /orchid garden/);
    }

    assert.ok(conversations.leave(chatId, agent.id, 2));
    // Keep only the result for the single-chat call, as if its call row failed to journal.
    assert.equal(db.run('DELETE FROM run_items WHERE idem_key = ?', [`${runId}:${chatId}`]).changes, 1);
    const reads = t.mock.method(db, 'get');
    const batches = t.mock.method(db, 'all');
    const search = t.mock.method(services.chats, 'search');
    for (const args of searches) {
      const replay = await registry.call(args.chatId ? OLD_NAME : searchChats.name, args, turn, args.chatId ?? 'all');
      assert.equal(replay.isError, true);
      assert.match(JSON.stringify(replay), /withheld/);
      assert.doesNotMatch(JSON.stringify(replay), /orchid garden/);
    }
    assert.equal(search.mock.callCount(), 0);
    const journalReads = [...reads.mock.calls, ...batches.mock.calls].map(call => call.arguments[0]).filter(sql => /\brun_items\b/i.test(sql));
    assert.ok(journalReads.length > 0);
    for (const sql of journalReads) assert.doesNotMatch(sql, /\bdata\b|\*/i);

    const left = await registry.call(searchChats.name, { query }, turn, 'left');
    assert.ok(!left.isError);
    assert.deepEqual(left.content, text('No matches.').content);
    conversations.upsertMember({ ...member, joinedAt: 3 });
    const retry = await registry.call(searchChats.name, { query }, turn, 'all');
    assert.match(JSON.stringify(retry), /withheld/, 'even a current member needs a fresh call id');
    const fresh = await registry.call(OLD_NAME, { query, chatId }, turn, 'fresh');
    assert.match(JSON.stringify(fresh), /orchid garden/);
    assert.equal(search.mock.callCount(), 2);
  });

  test(`chat.read with a query (ranked=${rankedSearch}) denies guests, foreign turns and unverified callers before readers`, async () => {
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
        for (const name of [searchChats.name, OLD_NAME]) {
          const output = await registry.call(name, args, caller, '');
          assert.equal(output.isError, true);
          assert.match(JSON.stringify(output), /verified agent/);
        }
      }
    }
    assert.deepEqual(reads, []);
  });
}
