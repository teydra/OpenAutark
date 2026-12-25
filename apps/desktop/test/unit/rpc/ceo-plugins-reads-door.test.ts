// Two CEOs of one company, at the door of one PC: what a plugin there reads of the other CEO's own chat with an agent beyond
// its lines – a running call, an agent's parts, the receipts, a mini-app, the running work and the unread tasks. By an id it
// gets what the window of its person gets, in a list nothing; and what autark.on brings follows when a second CEO joins.
// Owns: that rule over those calls (rpc/handlers/calls-live.ts, splits.ts, receipts.ts, blocks.ts, org.ts, tasks/thread.ts), over
// steps and parts as events, and when it is asked again (rpc/own-events.ts, plugins/host/events.ts). Never: the chat itself, its
// lines and writes (ceo-plugins-door.test.ts), or which calls a plugin has at all (security/plugin-calls.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveOf } from '../../../src/runtime/calls/live/live-wiring.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import type { SplitService } from '../../../src/runtime/contracts.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import type { SplitGroupView } from '../../../src/shared/model/splits.ts';
import type { FakeNumbers } from '../devices/sync-net.ts';
import { type At, code, FIRST, LENA, OTTO, SECOND } from './ceo-pc.ts';
import { ears, startRuns, tells, withPlugin, work } from './ceo-plugin-pc.ts';
import { settle, type TestClient } from './s1-helpers.ts';

type Asked = { weather: TestClient; window: TestClient };
/** A split of Otto's with one part, made in that chat. */
const group = (id: string, conversationId?: string) => ({
  id, agentId: OTTO, parentRunId: `run_${id}`, ...(conversationId ? { conversationId } : {}), thread: 'main', goal: 'Goal', ultra: false,
  status: 'running', parts: 1, createdAt: 1, splits: [{ id: `${id}_part`, groupId: id, agentId: OTTO, idx: 1, of: 1, title: 'Part' }],
}) as unknown as SplitGroupView;
const says = (at: At, conversationId: string, body: string) => at.chats.send({ conversationId, authorId: OTTO, authorKind: 'agent', body });
/** The plugin's answer to a call and the window's, or the codes both are refused with. */
const both = async <T>(at: Asked, method: string, params: object): Promise<[T, T]> =>
  [await at.weather.call<T>(method, params), await at.window.call<T>(method, params)];
const codes = async (at: Asked, method: string, params: object) => [await code(at.weather, method, params), await code(at.window, method, params)];

for (const user of [1, 2] as const) {
  const byId = user === 1 ? [undefined, undefined] : ['not_found', 'not_found'];

  test(`CEO ${user}: a plugin reads the state of a call in the other CEO's chat as the window does`, async (t) => {
    const at = withPlugin(t, user);
    Object.assign(at.services, { secrets: { redact: (text: string) => text }, devices: { online: () => true } });
    createCalls(at.services);
    t.after(() => stopCalls(at.services));
    const { hub } = liveOf(at.services)!;
    hub.open(at.mine.id, 'call_mine');
    hub.open(at.theirs.id, 'call_theirs');
    const states = await both<{ conversationId: string }>(at, 'calls.state', { callId: 'call_mine' });
    assert.deepEqual(states.map((state) => state.conversationId), [at.mine.id, at.mine.id]);
    assert.deepEqual(await codes(at, 'calls.state', { callId: 'call_theirs' }), byId);
  });

  test(`CEO ${user}: a plugin finds an agent's parts in the other CEO's chat only by their id, as the window does`, async (t) => {
    const at = withPlugin(t, user);
    const groups = [group('mine', at.mine.id), group('theirs', at.theirs.id), group('free')];
    at.services.splits = {
      list: (q: Parameters<SplitService['list']>[0]) => groups.filter((g) => (!q.agentId || g.agentId === q.agentId) && (!q.groupId || g.id === q.groupId)
        && (!q.parentRunId || g.parentRunId === q.parentRunId) && (!q.conversationId || g.conversationId === q.conversationId)),
      get: (id: string) => { const found = groups.find((g) => g.splits[0]!.id === id); return found && { split: found.splits[0], group: found }; },
    } as unknown as SplitService;
    const list = async (params: object) => (await both<SplitGroupView[]>(at, 'splits.list', params)).map((found) => found.map((g) => g.id));
    for (const all of [{ agentId: OTTO }, {}]) assert.deepEqual(await list(all), [['mine', 'free'], ['mine', 'free']]);
    const named = user === 1 ? ['theirs'] : [];
    for (const one of [{ groupId: 'theirs' }, { parentRunId: 'run_theirs' }, { conversationId: at.theirs.id }]) {
      assert.deepEqual(await list(one), [named, named], JSON.stringify(one));
    }
    assert.deepEqual(await codes(at, 'splits.get', { id: 'mine_part' }), [undefined, undefined]);
    assert.deepEqual(await codes(at, 'splits.get', { id: 'theirs_part' }), byId);
    for (const id of ['mine_part', 'theirs_part']) assert.equal(await code(at.weather, 'splits.stop', { id }), 'forbidden');
  });

  test(`CEO ${user}: a plugin reads the receipts and a mini-app of the other CEO's chat as the window does`, async (t) => {
    const at = withPlugin(t, user);
    t.after(new Feed(at.db, () => at.clock.now()).watch());
    const [mine, theirs] = [at.mine.id, at.theirs.id].map((chat) => says(at, chat, '```app\n<b>42</b>\n```')) as [Message, Message];
    const receipts = async (conversationId: string, id: string) =>
      (await both<object>(at, 'sync.receipts', { conversationId, ids: [id] })).map((held) => Object.keys(held));
    assert.deepEqual(await receipts(at.mine.id, mine.id), [[mine.id], [mine.id]]);
    const seen = user === 1 ? [theirs.id] : [];
    assert.deepEqual(await receipts(at.theirs.id, theirs.id), [seen, seen]);
    assert.deepEqual(await receipts(at.mine.id, theirs.id), [[], []], 'a line of one chat is not read through another');
    assert.deepEqual(await codes(at, 'blocks.appHtml', { messageId: mine.id, blockIndex: 0 }), [undefined, undefined]);
    assert.deepEqual(await codes(at, 'blocks.appHtml', { messageId: theirs.id, blockIndex: 0 }), byId);
  });

  test(`CEO ${user}: a plugin that follows the running work, or asks for unread tasks, is not told of the other CEO's chat`, async (t) => {
    const at = withPlugin(t, user);
    at.dispatcher.active = work(at);
    for (const { active } of await both<{ active: AgentActivity[] }>(at, 'agents.follow', { on: true })) {
      assert.deepEqual(active.map((run) => run.runId).sort(), ['run_free', 'run_mine', 'run_theirs']);
      assert.deepEqual(tells(at, active), []);
    }
    const task = at.tasks.create({ title: 'Order', assigneeKind: 'agent', assigneeId: OTTO, createdBy: 'human' });
    threadOf(at.services, task.id);
    for (const chat of [task.id, at.mine.id, at.theirs.id]) says(at, chat, 'news');
    assert.deepEqual(await both<string[]>(at, 'chats.threadNews', {}), [[task.id], [task.id]]);
  });

  test(`CEO ${user}: autark.on brings a plugin no step at all, and no part, call, notes or file of the other CEO's chat`, async (t) => {
    const at = withPlugin(t, user);
    const inChat = ['calls.state', 'notes.updated', 'media.upserted'] as const;
    const heard = ears(t, at, ['run.item', 'split.upserted', ...inChat]);
    const steps: unknown[] = [];
    t.after(at.bus.on('run.item', (item) => { steps.push(item); }));
    startRuns(at);
    for (const [id, conversationId] of [['mine', at.mine.id], ['theirs', at.theirs.id]] as const) {
      at.services.runs.item(`run_${id}`, { kind: 'note', data: { text: `step of run_${id}`, commentary: true } });
      at.bus.emit('split.upserted', group(id, conversationId));
      for (const name of inChat) at.bus.emit(name, { conversationId } as never);
    }
    await settle();
    assert.deepEqual([steps.length, heard('run.item')], [2, []]);
    assert.deepEqual(heard<SplitGroupView>('split.upserted').map((one) => one.id), ['mine']);
    for (const name of inChat) assert.deepEqual(heard<{ conversationId: string }>(name).map((one) => one.conversationId), [at.mine.id], name);
  });
}

test('a second CEO joins while a plugin listens: from then on it hears nothing of their own chats, also of one it heard before', async (t) => {
  const at = withPlugin(t, 1, [FIRST]);
  // Made on the PC with the number 2, which is Lena's: nobody's own until she is a CEO.
  const known = at.chats.create({ id: '2.2.7', agentIds: [OTTO], createdBy: 'human' }).id;
  const every = ['message.created', 'message.updated', 'run.upserted', 'split.upserted', 'notify', 'agent.activity'];
  const heard = ears(t, at, [...every, 'conversation.upserted']);
  let round = 0;
  /** Everything happens once in that chat; the names of the events that told the plugin of it. */
  const happens = async (chat: string): Promise<string[]> => {
    const word = `round ${++round}`;
    const line = says(at, chat, word);
    at.chats.edit(line.id, `${word}, done`, OTTO);
    at.services.runs.start({ id: word, agentId: OTTO, trigger: 'message', conversationId: chat });
    at.bus.emit('split.upserted', group(word, chat));
    at.bus.emit('notify', { kind: 'call', title: word, body: 'rings', conversationId: chat });
    at.bus.emit('agent.activity', { active: [{ agentId: OTTO, runId: 'run', note: word, startedAt: 5, conversationId: chat, chats: [chat] } as AgentActivity] });
    await settle();
    return every.filter((name) => JSON.stringify(heard(name)).includes(word));
  };
  const chats = () => heard<{ id: string }>('conversation.upserted').map((chat) => chat.id);
  assert.deepEqual([await happens(at.mine.id), await happens(known)], [every, every], 'with one CEO it hears every chat');
  assert.ok(chats().includes(known));

  // The list of people changes, and nothing else: no line, no chat and no device tells of it.
  (at.services.numbers as FakeNumbers).put({ list: 'users', entry: SECOND });
  const before = chats().filter((id) => id === known).length;
  at.bus.emit('notify', { kind: 'call', title: 'first after', body: 'rings', conversationId: known });
  assert.equal(JSON.stringify(heard('notify')).includes('first after'), false, 'the very next event');
  assert.deepEqual(await happens(known), []);
  // As it comes from her PC: with its id, and marked as hers.
  const fresh = at.chats.create({ id: '2.2.8', agentIds: [OTTO], createdBy: 'human', settings: { direct: true, directPair: [OTTO, 'human'], ownOf: LENA } }).id;
  assert.deepEqual(await happens(fresh), []);
  assert.deepEqual([chats().filter((id) => id === known).length, chats().includes(fresh)], [before, false]);
  assert.deepEqual(await happens(at.mine.id), every, 'its own person\'s chat as before');
});
