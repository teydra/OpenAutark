// Two CEOs of one company, at the door of one PC: what a window or a phone of one of them sees of an agent's work in the
// other's own chat. The agent's page shows that it works, and nothing of what: no run, no step, no part and no text of its
// request. Named by its id the first CEO may read a run or its parts, as the chat itself; for a later CEO they do not exist.
// Only that chat's CEO stops work for it alone and hears why an agent rang there, unless the ring named a device here.
// Owns: the runs, log, parts, context and running work of an agent as answers (rpc/handlers/org.ts, splits.ts,
// context/context-ask.ts) and as events (rpc/own-events.ts), through the real server; the 1:1 a phone step names (phone/step.ts).
// Never: the chat itself (ceo-chats-door.test.ts), buttons in it (ceo-buttons-door.test.ts), or a real agent.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startContextAnswers } from '../../../src/runtime/context/context-ask.ts';
import { recordModelRequest } from '../../../src/runtime/context/model-request.ts';
import type { SplitService } from '../../../src/runtime/contracts/splits.ts';
import { phoneStep } from '../../../src/runtime/phone/step.ts';
import { withoutTheirs } from '../../../src/runtime/rpc/own-events.ts';
import { PAGE_SCOPE } from '../../../src/runtime/rpc/page-client.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { ContextPart } from '../../../src/shared/api/methods.ts';
import type { AgentActivity, Run } from '../../../src/shared/model/runs.ts';
import type { SplitGroupView } from '../../../src/shared/model/splits.ts';
import type { FakeNumbers } from '../devices/sync-net.ts';
import { type At, code, LENA, MARA, OTTO, pc, SECOND } from './ceo-pc.ts';
import { OWNER, settle, TestClient } from './s1-helpers.ts';

/** Otto's turns: one in each CEO's chat and one outside any chat, each with one step. */
function works(at: At): void {
  for (const [id, conversationId] of [['run_mine', at.mine.id], ['run_theirs', at.theirs.id], ['run_free', undefined]] as const) {
    at.services.runs.start({ id, agentId: OTTO, trigger: conversationId ? 'message' : 'event', ...(conversationId ? { conversationId } : {}) });
    at.services.runs.item(id, { kind: 'note', data: { text: `step of ${id}`, commentary: true } });
    at.clock.advance(1000);
  }
}
const session = (at: At) => new TestClient(at.server, { kind: 'owner', agentId: OTTO });
const follow = (client: TestClient, ...more: string[]) => client.call('events.subscribe', { topics: [`runs:${OTTO}`, ...more] });
/** A turn of Otto's that runs on in `conversationId`: whether `client` hears its next step. */
function runsOn(at: At, conversationId: string) {
  at.services.runs.start({ id: 'run_on', agentId: OTTO, trigger: 'message', conversationId });
  let steps = 0;
  return async (client: TestClient) => {
    const text = `step ${++steps} of run_on`;
    at.services.runs.item('run_on', { kind: 'note', data: { text, commentary: true } });
    await settle();
    return JSON.stringify(client.events('run.item')).includes(text);
  };
}
/** The three turns' names that stand in `answer`. */
const names = (answer: unknown) => ['run_mine', 'run_theirs', 'run_free'].filter((id) => JSON.stringify(answer).includes(id));

/** A part for each turn and the Stops the service received. */
function partsOf(at: At, room?: string) {
  const group = (id: string, conversationId?: string) => ({
    id, agentId: OTTO, parentRunId: `run_${id}`, ...(conversationId ? { conversationId } : {}), thread: 'main', goal: 'Goal', ultra: false,
    status: 'running', parts: 1, createdAt: 1, splits: [{ id: `${id}_part`, groupId: id, agentId: OTTO, idx: 1, of: 1, title: 'Part' }],
  }) as unknown as SplitGroupView;
  const groups = [group('mine', at.mine.id), group('theirs', at.theirs.id), group('free'), ...(room ? [group('room', room)] : [])];
  const stopped: object[] = [];
  at.services.splits = {
    list: (q: Parameters<SplitService['list']>[0]) => groups.filter((g) => (!q.agentId || g.agentId === q.agentId) && (!q.groupId || g.id === q.groupId)
      && (!q.parentRunId || g.parentRunId === q.parentRunId) && (!q.conversationId || g.conversationId === q.conversationId)),
    get: (id: string) => { const found = groups.find((g) => g.splits[0].id === id); return found && { split: found.splits[0], group: found }; },
    stop: (target: object) => { stopped.push(target); return 1; },
  } as unknown as SplitService;
  return stopped;
}

for (const user of [1, 2] as const) {
  const other = user === 1 ? undefined : 'not_found';
  const refused = user === 1 ? 'forbidden' : 'not_found';

  test(`CEO ${user}: a Stop by run id acts only on work the caller may stop`, async (t) => {
    const at = pc(t, user);
    works(at);
    const group = at.chats.create({ agentIds: [OTTO, MARA], createdBy: 'human' });
    at.services.runs.start({ id: 'run_group', agentId: OTTO, trigger: 'message', conversationId: group.id });
    for (const client of [at.window, at.phone]) {
      const stop = (runId: string) => code(client, 'runs.cancel', { runId });
      assert.equal(await stop('run_theirs'), refused);
      assert.equal(at.services.runs.get('run_theirs')?.status, 'running');
      for (const id of ['run_mine', 'run_group', 'run_free']) assert.equal(await stop(id), undefined, id);
      assert.deepEqual(at.dispatcher.interrupts.splice(0).map((i) => i.conversationId), [at.mine.id, group.id, undefined]);
    }
  });

  test(`CEO ${user}: the bar's chat and the live turn both count, even before the run is written`, async (t) => {
    const at = pc(t, user);
    const set = (conversationId: string) => {
      at.dispatcher.active = [{ agentId: OTTO, runId: 'run_new', note: '', startedAt: 1, conversationId }];
      at.bus.emit('agent.activity', { active: at.dispatcher.active });
    };
    const stop = (runId: string, chatId?: string) => code(at.window, 'runs.cancel', { runId, agentId: OTTO, chatId });
    set(at.theirs.id);
    assert.equal(await stop('run_new'), refused);
    assert.equal(await stop('run_new', at.mine.id), refused);
    assert.equal(await stop('run_old', at.theirs.id), refused);
    assert.equal(at.dispatcher.interrupts.length, 0);
    at.dispatcher.active[0].chats = [at.theirs.id, at.mine.id];
    assert.equal(await stop('run_new'), undefined);
    set(at.mine.id);
    assert.equal(await stop('run_new'), undefined);
    assert.equal(await stop('run_old', at.mine.id), undefined);
    assert.deepEqual(at.dispatcher.interrupts.map((i) => i.conversationId), [at.theirs.id, at.mine.id, at.mine.id]);
  });

  test(`CEO ${user}: a turn that took a line from my chat too can be stopped there`, async (t) => {
    const at = pc(t, user);
    works(at);
    at.dispatcher.active = [{ agentId: OTTO, runId: 'run_theirs', conversationId: at.theirs.id, note: '', startedAt: 1 }];
    at.bus.emit('agent.activity', { active: at.dispatcher.active });
    const stop = () => code(at.phone, 'runs.cancel', { runId: 'run_theirs', agentId: OTTO, chatId: at.mine.id });
    assert.equal(await stop(), refused);
    at.services.runs.item('run_theirs', { kind: 'note', data: { steered: { conversationId: at.mine.id } } });
    assert.equal(await stop(), undefined);
    assert.deepEqual(at.dispatcher.interrupts, [{ agentId: OTTO, conversationId: at.theirs.id }]);
  });

  test(`CEO ${user}: the end of a ring reaches my own chat, the company and a device named by the ring`, async (t) => {
    const at = pc(t, user);
    const group = at.chats.create({ agentIds: [OTTO, MARA], createdBy: 'human' });
    for (const client of [at.window, at.phone]) await client.call('events.subscribe', { topics: ['system'] });
    const end = (conversationId: string, id: string) => at.bus.emit('notify', {
      kind: 'call', title: 'Otto calls', body: id, conversationId, toast: false, call: { id, until: 0 },
    });
    at.bus.emit('notify', { kind: 'reply', title: 'Otto', body: 'line', conversationId: at.theirs.id });
    at.bus.emit('notify', { kind: 'info', title: '', body: '', conversationId: at.theirs.id, clear: true, to: 'phone' });
    end(at.theirs.id, 'theirs');
    end(at.mine.id, 'mine');
    end(group.id, 'group');
    at.bus.emit('notify', {
      kind: 'call', title: 'Otto calls', body: 'ring', conversationId: at.theirs.id,
      call: { id: 'named', until: 100, devices: [{ device: 'dev_phone', name: 'Phone', alert: 'sound' }] },
    });
    at.bus.emit('notify', {
      kind: 'call', title: 'Otto calls', body: 'targeted end', conversationId: at.theirs.id, toast: false,
      call: { id: 'named', until: 0, devices: [{ device: 'dev_phone', name: 'Phone', alert: 'sound' }] },
    });
    end(at.theirs.id, 'named'); // an untargeted notice never borrows targets from an earlier one
    await settle();
    const bodies = (client: TestClient) => client.events('notify').map((event) => (event.data as { body: string }).body);
    assert.deepEqual(bodies(at.window), [...(user === 1 ? ['line'] : []), 'mine', 'group']);
    assert.deepEqual(bodies(at.phone), [...(user === 1 ? ['line', ''] : []), 'mine', 'group', 'ring', 'targeted end']);
  });

  test(`CEO ${user}: an agent's runs and log leave out its turns in the other CEO's chat`, async (t) => {
    const at = pc(t, user);
    works(at);
    for (const client of [at.window, at.phone]) {
      assert.deepEqual((await client.call<Run[]>('agents.runs', { id: OTTO })).map((run) => run.id).sort(), ['run_free', 'run_mine']);
      assert.deepEqual(names(await client.call('agents.log', { id: OTTO })), ['run_mine', 'run_free']);
      assert.deepEqual([await code(client, 'runs.items', { runId: 'run_mine' }), await code(client, 'runs.items', { runId: 'run_theirs' })], [undefined, other]);
    }
    assert.deepEqual(names(await session(at).call('agents.runs', { id: OTTO })), ['run_mine', 'run_theirs', 'run_free'], 'the agent itself sees all');
  });

  test(`CEO ${user}: the parts of a turn in the other CEO's chat are in no list of the agent's`, async (t) => {
    const at = pc(t, user);
    partsOf(at);
    const list = async (client: TestClient, params: object) => (await client.call<SplitGroupView[]>('splits.list', params)).map((g) => g.id);
    for (const client of [at.window, at.phone]) {
      assert.deepEqual([await list(client, { agentId: OTTO }), await list(client, {})], [['mine', 'free'], ['mine', 'free']]);
      for (const named of [{ groupId: 'theirs' }, { parentRunId: 'run_theirs' }, { conversationId: at.theirs.id }]) {
        assert.deepEqual(await list(client, named), user === 1 ? ['theirs'] : [], JSON.stringify(named));
      }
      const parts = [];
      for (const id of ['mine_part', 'theirs_part', 'free_part']) parts.push(await code(client, 'splits.get', { id }));
      assert.deepEqual(parts, [undefined, other, undefined]);
    }
    assert.deepEqual(await list(session(at), { agentId: OTTO }), ['mine', 'theirs', 'free']);
  });

  test(`CEO ${user}: a part, its group and its run stop by the chat they were made in`, async (t) => {
    const at = pc(t, user);
    const room = at.chats.create({ agentIds: [OTTO, MARA], createdBy: 'human' });
    const stopped = partsOf(at, room.id);
    for (const id of ['mine', 'theirs', 'room', 'free']) {
      const expected = id === 'theirs' ? refused : undefined;
      const splitId = `${id}_part`;
      if (id === 'theirs') {
        for (const client of [at.window, at.phone]) assert.equal(await code(client, 'splits.note', { id: splitId, text: 'Change it' }), refused);
      }
      assert.equal(await code(at.phone, 'splits.stop', { id: splitId }), expected);
      assert.equal(await code(at.window, 'splits.stop', { groupId: id }), expected);
      const runId = `run_${splitId}`;
      at.services.runs.start({ id: runId, agentId: OTTO, trigger: 'event', splitId });
      assert.equal(await code(at.window, 'runs.cancel', { runId }), expected);
    }
    assert.deepEqual(stopped, ['mine', 'room', 'free'].flatMap((groupId) => [{ splitId: `${groupId}_part` }, { groupId }]));
    assert.equal(at.dispatcher.interrupts.length, 3);
  });

  test(`CEO ${user}: a part's own run counts to the chat its split was made in`, async (t) => {
    const at = pc(t, user);
    const made: Record<string, string> = { mine_part: at.mine.id, theirs_part: at.theirs.id };
    at.services.splits = {
      get: (id: string) => ({ split: { id }, group: { id: `grp_${id}`, conversationId: made[id] } }),
    } as unknown as SplitService;
    const agents = session(at);
    for (const client of [at.window, at.phone, agents]) await client.call('events.subscribe', { topics: [`runs:${OTTO}`] });
    for (const splitId of ['mine_part', 'theirs_part']) {
      at.services.runs.start({ id: `run_${splitId}`, agentId: OTTO, trigger: 'event', splitId });
      at.services.runs.item(`run_${splitId}`, { kind: 'note', data: { text: 'step', commentary: true } });
    }
    await settle();
    const parts = (answer: unknown) => ['run_mine_part', 'run_theirs_part'].filter((id) => JSON.stringify(answer).includes(id));
    for (const event of ['run.upserted', 'run.item'] as const) {
      for (const client of [at.window, at.phone]) assert.deepEqual([event, parts(client.events(event))], [event, ['run_mine_part']]);
      assert.deepEqual([event, parts(agents.events(event))], [event, ['run_mine_part', 'run_theirs_part']]);
    }
    for (const client of [at.window, at.phone]) {
      assert.deepEqual([await code(client, 'runs.items', { runId: 'run_mine_part' }), await code(client, 'runs.items', { runId: 'run_theirs_part' })], [undefined, other]);
    }
  });

  test(`CEO ${user}: newer turns in the other CEO's chat do not push one's own out of a short list`, async (t) => {
    const at = pc(t, user);
    works(at);
    for (const id of ['run_a', 'run_b', 'run_c']) {
      at.services.runs.start({ id, agentId: OTTO, trigger: 'message', conversationId: at.theirs.id });
      at.clock.advance(1000);
    }
    const ids = async (client: TestClient, limit: number) => (await client.call<Run[]>('agents.runs', { id: OTTO, limit })).map((run) => run.id);
    for (const client of [at.window, at.phone]) assert.deepEqual([await ids(client, 1), await ids(client, 2)], [['run_free'], ['run_free', 'run_mine']]);
    assert.deepEqual(await ids(session(at), 2), ['run_c', 'run_b']);
  });

  test(`CEO ${user}: the notice of an answer in the other CEO's chat, which holds its words, reaches no window, phone or page here`, async (t) => {
    const at = pc(t, user);
    const group = at.chats.create({ agentIds: [OTTO, MARA], createdBy: 'human' });
    const phone = new TestClient(at.server, { kind: 'device', deviceId: 'dev_phone', secure: true }); // over plain http a phone hears no notice at all (rpc/scopes.ts)
    const page = new TestClient(at.server, PAGE_SCOPE);
    const agents = session(at);
    for (const client of [at.window, phone, page, agents]) await client.call('events.subscribe', { topics: ['system'] });
    const told = { personId: LENA, kind: 'reply', title: 'Otto' } as const;
    at.bus.emit('person.notice', { ...told, body: 'in theirs', conversationId: at.theirs.id });
    at.bus.emit('person.notice', { ...told, body: 'in a group', conversationId: group.id });
    at.bus.emit('person.notice', { ...told, body: 'of a task' }); // a task's own notice names no chat (tasks/tell.ts)
    await settle();
    const bodies = (client: TestClient) => client.events('person.notice').map((event) => (event.data as { body: string }).body);
    assert.deepEqual([at.window, phone].map(bodies), Array(2).fill(['in a group', 'of a task']));
    assert.deepEqual(bodies(page), [], 'a page hears no notice at all (security/page-calls.ts)');
    assert.deepEqual(bodies(agents), ['in theirs', 'in a group', 'of a task'], 'an agent\'s own session hears what it did before');
  });

  test(`CEO ${user}: a phone step in the other CEO's chat makes no 1:1 for the CEO of this PC, and names one that is there`, (t) => {
    const at = pc(t, user);
    const step = (agentId: string, more: object) => phoneStep({
      agent: { id: agentId, name: 'Agent' }, runId: 'run_1', signal: new AbortController().signal, services: at.services, ...more,
    } as unknown as ToolContext);
    const count = () => at.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM conversations')!.n;
    const before = count();
    for (const more of [{ conversationId: at.theirs.id }, { split: { splitId: 'spl_1', parentConversationId: at.theirs.id } }]) {
      const { chat, room } = step(MARA, more);
      assert.deepEqual([chat, room, count()], [undefined, at.theirs.id, before]);
      assert.equal(step(OTTO, more).chat, at.mine.id);
    }
    const made = step(MARA, { conversationId: at.mine.id }).chat;
    assert.ok(made, 'control: from one\'s own chat it is made');
    assert.equal(count(), before + 1);
  });
  test(`CEO ${user}: the text of an agent's last request is not shown when it was made in the other CEO's chat`, async (t) => {
    const at = pc(t, user);
    Object.assign(at.services, { secrets: { redact: (text: string) => text } });
    works(at);
    let answer: ((params: unknown) => Promise<unknown>) | undefined;
    startContextAnswers(at.services, { register: (_method, handler) => { answer = handler as typeof answer; } });
    const body = { system: 'the private prompt', stdin: 'hello' };
    const made = (runId: string) => recordModelRequest(at.services, { agentId: OTTO, engine: 'claude', model: 'some-model', at: 123, runId, boundary: 'engine', body });
    const phone = new TestClient(at.server, { kind: 'device', deviceId: 'dev_phone', secure: true });

    made('run_theirs');
    for (const client of [at.window, phone]) {
      assert.equal(await code(client, 'agents.context', { id: OTTO }), 'forbidden');
      const summary = await client.call<{ parts: ContextPart[] }>('agents.context', { id: OTTO, summary: true });
      assert.equal(summary.parts.length, 1);
      assert.equal(JSON.stringify(summary).includes('private'), false);
    }
    await assert.rejects(answer!({ id: OTTO }), { code: 'forbidden' }, 'asked by another PC of the same CEO');

    for (const runId of ['run_mine', 'run_free']) {
      made(runId);
      for (const client of [at.window, phone]) {
        const { parts } = await client.call<{ parts: ContextPart[] }>('agents.context', { id: OTTO });
        assert.deepEqual(JSON.parse(parts[0].text!), body, runId);
      }
      assert.ok(JSON.stringify(await answer!({ id: OTTO })).includes('the private prompt'), runId);
    }
  });

  test(`CEO ${user}: the running work says that the agent works in the other CEO's chat, not at what or where`, async (t) => {
    const at = pc(t, user);
    const run = (id: string, conversationId: string | undefined, note: string, more: Partial<AgentActivity> = {}): AgentActivity =>
      ({ agentId: OTTO, runId: id, note, startedAt: 5, ...(conversationId ? { conversationId } : {}), ...more });
    const split = { id: 'spl_1', groupId: 'grp_1', idx: 1, of: 2, parentRunId: 'run_theirs', title: 'Payroll' };
    const work = (word: string) => [
      run('run_mine', at.mine.id, `the order ${word}`), run('run_free', undefined, `the shelf ${word}`), run('run_theirs', at.theirs.id, `Payroll ${word}`),
      run('run_part', at.theirs.id, `Payroll ${word}`, { split } as Partial<AgentActivity>),
    ];
    const set = (active: AgentActivity[]) => { at.dispatcher.active = active; at.bus.emit('agent.activity', { active }); };
    const bare = { agentId: OTTO, runId: 'run_theirs', note: '', startedAt: 5 };
    const checked = (active: AgentActivity[], word: string) => {
      const by = (id: string) => active.find((entry) => entry.runId === id);
      assert.deepEqual([by('run_mine')?.note, by('run_mine')?.conversationId, by('run_free')?.note], [`the order ${word}`, at.mine.id, `the shelf ${word}`]);
      assert.deepEqual([by('run_theirs'), by('run_part')], [bare, undefined]);
      assert.equal(/Payroll/.test(JSON.stringify(active)) || JSON.stringify(active).includes(at.theirs.id), false);
    };

    const agents = session(at);
    for (const client of [at.window, at.phone, agents]) await client.call('events.subscribe', { topics: ['org'] });
    set(work('one'));
    await settle();
    for (const client of [at.window, at.phone]) {
      checked(await client.call<AgentActivity[]>('agents.activity'), 'one');
      checked((client.events('agent.activity').at(-1)!.data as { active: AgentActivity[] }).active, 'one');
      checked((await client.call<{ active: AgentActivity[] }>('agents.follow', { on: true })).active, 'one');
    }
    set(work('two'));
    await settle();
    for (const client of [at.window, at.phone]) {
      const told = client.events('activity.changed').map((event) => event.data);
      assert.ok(JSON.stringify(told).includes('the order two'), 'control: what changed is told');
      assert.equal(/Payroll/.test(JSON.stringify(told)) || JSON.stringify(told).includes(at.theirs.id), false);
    }
    assert.ok(JSON.stringify(agents.events('agent.activity').at(-1)!.data).includes('Payroll two'), 'the agent\'s own session gets all');
  });

  test(`CEO ${user}: whoever has the agent's page open hears only of its other turns`, async (t) => {
    const at = pc(t, user);
    const agents = session(at);
    for (const client of [at.window, at.phone, agents]) await client.call('events.subscribe', { topics: [`runs:${OTTO}`] });
    works(at);
    for (const [id, conversationId] of [['run_mine', at.mine.id], ['run_theirs', at.theirs.id]]) {
      at.bus.emit('split.upserted', { id: `grp_${id}`, agentId: OTTO, parentRunId: id, conversationId, splits: [] } as unknown as SplitGroupView);
    }
    await settle();
    for (const event of ['run.upserted', 'run.item', 'split.upserted'] as const) {
      const free = event === 'split.upserted' ? [] : ['run_free'];
      for (const client of [at.window, at.phone]) assert.deepEqual([event, names(client.events(event))], [event, ['run_mine', ...free]]);
      assert.deepEqual([event, names(agents.events(event))], [event, ['run_mine', 'run_theirs', ...free]]);
    }
  });
}

test('a chat that becomes a task\'s room is everybody\'s from then on, and no longer once the task is gone', async (t) => {
  const at = pc(t, 1);
  await follow(at.window, 'chats');
  const step = runsOn(at, at.theirs.id); // asked first each time: a line in the chat makes the PC look again by itself
  const heard = async () => {
    const before = at.window.events('conversation.upserted').length;
    at.chats.send({ conversationId: at.theirs.id, authorId: OTTO, authorKind: 'agent', body: 'done' });
    await settle();
    return at.window.events('conversation.upserted').slice(before).some((event) => (event.data as { id: string }).id === at.theirs.id);
  };
  assert.deepEqual([await step(at.window), await heard()], [false, false]);
  const task = at.tasks.create({ title: 'Count the chairs', assigneeKind: 'agent', assigneeId: OTTO, createdBy: 'human' });
  at.db.run('UPDATE tasks SET id = ? WHERE id = ?', [at.theirs.id, task.id]); // as it comes from another PC
  at.bus.emit('task.upserted', { ...task, id: at.theirs.id });
  assert.deepEqual([await step(at.window), await heard()], [true, true]);
  at.db.run('DELETE FROM tasks WHERE id = ?', [at.theirs.id]);
  at.bus.emit('task.removed', { id: at.theirs.id });
  assert.deepEqual([await step(at.window), await heard()], [false, false]);
});

test('a second agent in the other CEO\'s chat makes it a group, whose work everybody sees, until that agent has left', async (t) => {
  const at = pc(t, 1);
  const { id } = at.chats.create({ id: '2.2.7', agentIds: [OTTO], createdBy: 'human', settings: { ownOf: LENA } });
  await follow(at.window);
  const step = runsOn(at, id);
  const seen = async () => [await step(at.window), (await at.window.call<Run[]>('agents.runs', { id: OTTO })).some((run) => run.id === 'run_on')];
  assert.deepEqual(await seen(), [false, false]);
  at.chats.setMembers(id, { add: [MARA] }, 'human');
  assert.deepEqual(await seen(), [true, true]);
  at.chats.setMembers(id, { remove: [MARA] }, 'human');
  assert.deepEqual(await seen(), [false, false], 'an agent that left does not count');
});

test('the other CEO becomes an employee: the work in a chat only its number gave her is heard at once, also by a window opened later', async (t) => {
  const at = pc(t, 1);
  const step = runsOn(at, at.chats.create({ id: '2.2.7', agentIds: [OTTO], createdBy: 'human' }).id);
  const lena = (role: 'ceo' | 'member') => (at.services.numbers as FakeNumbers).put({ list: 'users', entry: { ...SECOND, role } });
  await follow(at.window);
  assert.equal(await step(at.window), false);
  lena('member');
  assert.equal(await step(at.window), true);
  lena('ceo');
  assert.equal(await step(at.window), false);
  for (const client of [at.window, at.phone]) client.detach();
  lena('member'); // no window and no phone is there to hear it
  const later = new TestClient(at.server, OWNER);
  await follow(later);
  assert.equal(await step(later), true);
});

test('running work: a turn in both CEOs\' chats names only one\'s own, a far one keeps its PC, and an untouched list stays the same', () => {
  const run = (more: Partial<AgentActivity>): AgentActivity => ({ agentId: MARA, runId: 'run_1', note: 'Payroll', startedAt: 5, ...more });
  const cut = (...active: AgentActivity[]) => withoutTheirs(active, (chat) => chat === 'theirs');
  const bare = { agentId: MARA, runId: 'run_1', note: '', startedAt: 5 };
  assert.deepEqual(cut(run({ conversationId: 'theirs', chats: ['theirs', 'mine'] })), [{ ...bare, chats: ['mine'] }]);
  assert.deepEqual(cut(run({ conversationId: 'mine', chats: ['mine', 'theirs'] })), [{ ...bare, conversationId: 'mine', chats: ['mine'] }]);
  assert.deepEqual(cut(run({ conversationId: 'theirs', deviceId: 'dev_far' })), [{ ...bare, deviceId: 'dev_far' }]);
  const own = [run({ conversationId: 'mine', chats: ['mine'] }), run({ runId: 'run_2' })];
  assert.equal(withoutTheirs(own, (chat) => chat === 'theirs'), own);
});
