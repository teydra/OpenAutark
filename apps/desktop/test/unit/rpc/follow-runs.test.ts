// agents.follow (24.12.2026, rpc/running-work.ts and follow-runs.ts behind rpc/server.ts): a client that asked hears of the running work only what
// changed in what it may see, numbered without a gap, and nothing while its page is not seen; every other client keeps
// today's agent.activity. The changes themselves: shared/model/run-changes.ts. Here too: the page's half (ui/lib/follow-work.ts
// WorkFollow) against this server, over a line that loses and reorders what it carries.
// Owns: these assertions only. Never: real engines, timers of the page or a network.

import { mock, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { peopleRig } from '../people/rig.ts';
import { anybodyLooks, onLook } from '../../../src/runtime/chat/looking.ts';
import { FOLLOW_MS } from '../../../src/runtime/rpc/follow-runs.ts';
import { PAGE_SCOPE } from '../../../src/runtime/rpc/page-client.ts';
import { runChanges, runTexts, withRunChanges } from '../../../src/shared/model/run-changes.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { EventMap } from '../../../src/shared/api/events.ts';
import type { ResultOf } from '../../../src/shared/api/methods.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { KEEP_MS, WorkFollow, type ShownWork } from '../../../src/ui/lib/follow-work.ts';
import { OWNER, PHONE, TestClient, rpcFixture, settle } from './s1-helpers.ts';

type Change = EventMap['activity.changed'];
type Followed = ResultOf<'agents.follow'>;

/** A run as clients get it: the server names its chats (chat/live.ts), none here. */
const run = (id: string, more: Partial<AgentActivity> = {}): AgentActivity => ({ agentId: 'ag_ava', runId: id, note: '', startedAt: 1, chats: [], ...more });
const ids = (active: readonly AgentActivity[] | undefined) => (active ?? []).map((entry) => entry.runId);
const changes = (client: TestClient) => client.events('activity.changed').map((frame) => frame.data as Change);

function setup(t: TestContext) {
  const f = rpcFixture();
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  f.org.add(agent('ag_lea', 'Lea'));
  /** The dispatcher runs `active` now and says so. */
  const now = async (...active: AgentActivity[]) => {
    f.dispatcher.active = active;
    f.bus.emit('agent.activity', { active });
    await settle();
  };
  /** A page as it connects: it follows first, then takes its topics (ui/lib/rpc.ts onOpen). */
  const page = async (scope: ClientScope = PHONE) => {
    const client = new TestClient(f.server, scope);
    const first = await client.call<Followed>('agents.follow', { on: true });
    await client.call('events.subscribe', { topics: ['org'] });
    return { client, first };
  };
  return { ...f, now, page };
}

test('a client that follows gets the whole list once, then only what changed, and no agent.activity any more', async (t) => {
  const f = setup(t);
  await f.now(run('run_a'), run('run_b', { step: 'Reading' }));
  const { client, first } = await f.page();
  assert.deepEqual([first.n, ids(first.active), first.open], [0, ['run_a', 'run_b'], []]);
  await f.now(run('run_a'), run('run_b', { step: 'Writing' }));
  await f.now(run('run_a'), run('run_b', { step: 'Writing' })); // announced again, nothing new in it
  await f.now(run('run_b', { step: 'Writing' }), run('run_c'));
  assert.deepEqual(changes(client), [
    { n: 1, runs: [run('run_b', { step: 'Writing' })] },
    { n: 2, runs: [run('run_c')], ended: ['run_a'] },
  ]);
  assert.deepEqual(client.events('agent.activity'), []);
});

test('a client that never asked keeps the whole list on every change, beside one that did (an older app, wf events)', async (t) => {
  const f = setup(t);
  await f.page();
  const old = new TestClient(f.server, PHONE);
  await old.call('events.subscribe', { topics: ['org'] });
  await f.now(run('run_a'));
  await f.now(run('run_a'), run('run_b'));
  assert.deepEqual(old.events('agent.activity').map((frame) => ids((frame.data as { active: AgentActivity[] }).active)), [['run_a'], ['run_a', 'run_b']]);
  assert.deepEqual(changes(old), []);
});

test('a page nobody sees gets nothing, also not today\'s event; seen again it gets the whole list as it is then', async (t) => {
  const f = setup(t);
  await f.now(run('run_a'));
  const { client } = await f.page();
  assert.deepEqual(await client.call('agents.follow', { on: false }), { n: 0 });
  await f.now(run('run_a', { step: 'Reading' }), run('run_b'));
  await f.now(run('run_b'));
  assert.deepEqual([...changes(client), ...client.events('agent.activity')], []);
  const back = await client.call<Followed>('agents.follow', { on: true });
  assert.deepEqual([back.n, ids(back.active)], [0, ['run_b']], 'the run that ended meanwhile is gone');
  await f.now();
  assert.deepEqual(changes(client), [{ n: 1, ended: ['run_b'] }]);
});

test('who stopped with work open comes with the list and again only when it changed', async (t) => {
  const f = setup(t);
  f.tasks.create({ title: 'Send the invoices', assigneeKind: 'agent', assigneeId: 'ag_lea', createdBy: HUMAN_ID });
  await f.now(run('run_a'));
  const { client, first } = await f.page();
  assert.deepEqual(first.open, [{ agentId: 'ag_lea', open: 1 }]);
  await f.now(run('run_a', { step: 'Reading' }));
  assert.equal('open' in changes(client).at(-1)!, false, 'the same: not sent again');
  await f.now(run('run_a', { step: 'Reading' }), run('run_l', { agentId: 'ag_lea' }));
  assert.deepEqual(changes(client).at(-1), { n: 2, runs: [run('run_l', { agentId: 'ag_lea' })], open: [] }, 'Lea works on it now');
});

test('the lease: renewed in time it goes on with only the number; a page gone without a word costs at most FOLLOW_MS', async (t) => {
  const f = setup(t);
  await f.now(run('run_a'));
  const { client } = await f.page();
  f.clock.advance(FOLLOW_MS - 1);
  assert.deepEqual(await client.call('agents.follow', { on: true, keep: true }), { n: 0 });
  f.clock.advance(FOLLOW_MS - 1);
  await f.now(run('run_a', { step: 'Reading' }));
  assert.deepEqual(changes(client).map((change) => change.n), [1], 'renewed: it still hears');
  f.clock.advance(FOLLOW_MS);
  await f.now(run('run_a', { step: 'Writing' }));
  await f.now(run('run_a', { step: 'Done' }));
  await f.now();
  assert.deepEqual(changes(client).slice(1), [{ n: 3 }], 'one skipped number, then silence');
  assert.deepEqual(client.events('agent.activity'), []);
  const late = await client.call<Followed>('agents.follow', { on: true, keep: true });
  assert.deepEqual([late.n, late.active], [3, []], 'a renewal that comes too late gets the whole list');
});

// What a person may read decides here: the difference is taken after people/events.ts personActivity, for each client by itself.
test('a person\'s device hears changes only of what they may see: a run that leaves their view ends there, `open` never comes', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = await r.join('Anna Berg');
  const shared = r.chats.create({ agentIds: ['ag_research'], createdBy: 'human', title: 'Launch' });
  const other = r.chats.create({ agentIds: ['ag_research', 'ag_secret'], createdBy: 'human', title: 'Owner only' });
  r.chats.setMembers(shared.id, { add: [anna.person.id] }, 'human');
  r.tasks.create({ title: 'Payroll', assigneeKind: 'agent', assigneeId: 'ag_manager', createdBy: HUMAN_ID });
  const now = async (...active: AgentActivity[]) => { r.dispatcher.active = active; r.bus.emit('agent.activity', { active }); await settle(); };
  const inShared = run('run_a', { agentId: 'ag_research', conversationId: shared.id, note: 'writing' });
  const elsewhere = run('run_b', { agentId: 'ag_research', conversationId: other.id, note: 'secret work' });
  const hidden = run('run_c', { agentId: 'ag_secret', conversationId: other.id, note: 'private' });
  await now(inShared, elsewhere, hidden);
  const first = await anna.client.call<Followed>('agents.follow', { on: true });
  await anna.client.call('events.subscribe', { topics: ['org'] });
  await settle();
  assert.deepEqual([ids(first.active), 'open' in first], [['run_a', 'run_b'], false], 'an agent she does not see is not in it');
  assert.deepEqual([first.active![1]!.conversationId, first.active![1]!.note], [undefined, ''], 'work in a chat she does not read: busy, nothing more');

  await now(inShared, { ...elsewhere, note: 'more secret work', step: 'Reading salaries.xlsx' }, { ...hidden, step: 'Reading salaries.xlsx' });
  await now(inShared, elsewhere); // the hidden agent stopped
  assert.deepEqual(changes(anna.client), [], 'nothing she may see changed: not even a number');

  const drafting = { ...inShared, step: 'Drafting' };
  await now(drafting, elsewhere);
  r.chats.setMembers(shared.id, { remove: [anna.person.id] }, 'human'); // she leaves the chat: from now on only that the agent is busy
  await now({ ...drafting, step: 'Reading salaries.xlsx' }, elsewhere);
  r.org.update('ag_research', { spaceId: 'sp_private' }); // she no longer sees the agent; both runs go on
  await now(drafting, elsewhere);
  await now(elsewhere);
  const [step, left, ...rest] = changes(anna.client);
  assert.deepEqual([step!.n, step!.runs?.map((entry) => [entry.runId, entry.step])], [1, [['run_a', 'Drafting']]]);
  assert.deepEqual(left, { n: 2, runs: [{ agentId: 'ag_research', runId: 'run_a', note: '', startedAt: 1 }] });
  assert.deepEqual(rest, [{ n: 3, ended: ['run_a', 'run_b'] }], 'ended for her, and no number for what she cannot see');
  assert.ok(!JSON.stringify(anna.client.raw.received).match(/secret|salaries|private|Payroll/i), 'no word of it reached her device');
  assert.deepEqual(anna.client.events('agent.activity'), []);
});

// What the other PCs go by (devices/sync/live.ts): they send the steps of their work only while somebody looks at this one.
test('somebody looks at this PC while a page follows and is seen, or an older client is there', async (t) => {
  const f = setup(t);
  let begun = 0;
  t.after(onLook(f.bus, () => { begun++; }));
  const looks = () => anybodyLooks(f.bus);
  assert.equal(looks(), false);
  const older = new TestClient(f.server, PHONE);
  await older.call('events.subscribe', { topics: ['system'] });
  assert.equal(looks(), false, 'a client that does not hear of the work');
  await older.call('events.subscribe', { topics: ['org'] });
  assert.deepEqual([looks(), begun], [true, 1], 'it cannot say that its page is hidden');
  older.detach();
  assert.equal(looks(), false);
  for (const scope of [PAGE_SCOPE, { kind: 'owner', guest: true, plugin: 'watcher' }] satisfies ClientScope[]) {
    const listens = new TestClient(f.server, scope);
    await listens.call('events.subscribe', { topics: ['org'] });
    assert.equal(looks(), false, 'a page or a plugin\'s code that listens is nobody in front of the screen');
    listens.detach();
  }
  const told = begun;
  const code = await f.page({ kind: 'owner', guest: true, plugin: 'watcher' });
  assert.deepEqual([looks(), begun], [false, told], 'also not one that follows the work, and no other PC is told that a look begins');
  code.client.detach();

  const { client } = await f.page();
  assert.equal(looks(), true);
  await client.call('agents.follow', { on: false });
  assert.equal(looks(), false, 'hidden');
  const before = begun;
  await client.call('agents.follow', { on: true });
  assert.deepEqual([looks(), begun], [true, before + 1], 'seen again, and the other PCs are told');
  f.clock.advance(FOLLOW_MS + 1);
  assert.equal(looks(), false, 'a page that was paused before it could say so');
});

// Both halves together, over a line that loses and delays what it carries: a working mark that stays on after the agent has
// finished would be worse than the traffic. After the line is good again, the renewal settles whatever was lost.
test('the page holds the PC\'s list again after lost and swapped changes, hidden times and new connections', async (t) => {
  const f = setup(t);
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  let seed = 11;
  const random = (below: number) => { seed = (seed * 48271) % 2147483647; return seed % below; };
  let bad = true;
  let shown: ShownWork = { active: [], open: [] };
  let client: TestClient;
  const follow = new WorkFollow((ask) => client.call('agents.follow', ask), (work) => { shown = work; });
  const connect = (on: boolean) => {
    client?.detach();
    const mine = client = new TestClient(f.server, PHONE);
    let late: Change | undefined;
    client.raw.onFrame((frame) => {
      const { event, data } = frame as { event?: string; data?: unknown };
      if (event !== 'activity.changed' || mine !== client) return;
      const change = data as Change;
      if (bad && !random(5)) return; // lost
      if (bad && !late && !random(4)) { late = change; return; } // overtaken by the next one
      follow.changed(change);
      if (late) { follow.changed(late); late = undefined; }
    });
    follow.start(on);
    void client.call('events.subscribe', { topics: ['org'] });
  };
  let seen = true;
  connect(seen);
  let active: AgentActivity[] = [];
  for (let i = 0; i < 1500; i++) {
    const act = random(40);
    if (act === 0) connect(seen);
    else if (act === 1) { seen = !seen; follow.want(seen); }
    else if (act === 2) { f.clock.advance(KEEP_MS); mock.timers.tick(KEEP_MS); }
    else if (act === 3) { f.clock.advance(FOLLOW_MS); } // the page slept: its timers stood still
    else {
      active = active.filter(() => random(9) > 0).map((entry) => (random(3) ? entry : { ...entry, step: `step ${i}` }));
      if (active.length < 8 && !random(3)) active.push(run(`run_${i}`));
      f.dispatcher.active = active;
      f.bus.emit('agent.activity', { active });
    }
    if (random(3)) await settle();
    if (i % 100 === 99) { // the line is good again and somebody looks: one renewal later both hold the same
      bad = false;
      seen = true;
      follow.want(true);
      await settle();
      f.clock.advance(KEEP_MS);
      mock.timers.tick(KEEP_MS);
      await settle();
      await settle();
      assert.deepEqual(shown.active, active, `round ${i}`);
      bad = true;
    }
  }
});
