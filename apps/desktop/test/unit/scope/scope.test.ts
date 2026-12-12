// Rebuild A step 0 (shared/model/scope.ts, runtime/scope.ts, migration 139): the type, which scope a row has today, and who a
// turn's work acts for – a person's line, a part, a wake, a tool call, a schedule; a monitor and anything unmarked run as the
// company. Tags only: nothing here checks what may be seen. Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPANY, heldBy, parseScope, userOfScope, userScope } from '../../../src/shared/model/scope.ts';
import { callerPrincipal, currentPrincipal, linePrincipal, scopeOf, strongerPrincipal, withPrincipal } from '../../../src/runtime/scope.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { groupWakes } from '../../../src/runtime/agents/dispatch-groups.ts';
import { RunRepo } from '../../../src/runtime/store/runs.ts';
import { ScheduleRepo } from '../../../src/runtime/schedules/repo.ts';
import { fireSchedule } from '../../../src/runtime/schedules/fire.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import type { ToolDef } from '../../../src/runtime/tools/types.ts';
import type { SplitService } from '../../../src/runtime/contracts.ts';
import type { Run } from '../../../src/shared/model/runs.ts';
import type { Schedule } from '../../../src/shared/model/tasks.ts';
import { agent, harness } from '../chat/harness.ts';
import { flush, setup } from '../dispatcher/fakes.ts';

/** The owner is user 1, the colleague per_ben user 2. */
function users(db: Db): void {
  giveUser(db, 'human', 'human', 1);
  giveUser(db, 'per_ben', 'human', 1);
}

test('the type: round trip, and nothing else parses', () => {
  for (const text of [COMPANY, userScope(1), userScope(42)]) assert.equal(parseScope(text), text);
  assert.equal(userOfScope(userScope(3)), 3);
  assert.equal(userOfScope(COMPANY), undefined);
  for (const bad of [undefined, null, '', 'Company', 'user:', 'user:0', 'user:-1', 'user:1.5', 'user:01', 'per_ben', 'agent:1']) assert.equal(parseScope(bad), undefined, String(bad));
  assert.throws(() => userScope(0), RangeError);
  assert.equal(heldBy(COMPANY, 2), true);
  assert.equal(heldBy(userScope(1), 2), false);
  assert.equal(heldBy(userScope(2), 2), true);
});

test('two principals: a person beats the company, the older person beats the newer', () => {
  assert.equal(strongerPrincipal(undefined, undefined), undefined);
  assert.equal(strongerPrincipal(undefined, COMPANY), COMPANY);
  assert.equal(strongerPrincipal(COMPANY, userScope(1)), userScope(1));
  assert.equal(strongerPrincipal(userScope(1), COMPANY), userScope(1));
  assert.equal(strongerPrincipal(userScope(1), userScope(2)), userScope(1));
});

test('scopeOf: today\'s visibility – company chat, one human\'s chat, between two people neither, and tasks', () => {
  const h = harness();
  users(h.db);
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_lea', 'Lea'));
  const group = h.chats.create({ agentIds: ['ag_tom', 'ag_lea'], createdBy: 'human' });
  const own = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const agentsOnly = h.chats.create({ agentIds: ['ag_tom', 'ag_lea'], humans: false, createdBy: 'ag_tom' });
  const between = h.chats.create({ agentIds: [], createdBy: 'human' });
  h.db.run(`INSERT INTO members (conversation_id, member_id, kind, joined_at, read_seq) VALUES (?, 'per_ben', 'human', 1, 0)`, [between.id]);
  const scope = (id: string) => scopeOf(h.db, { kind: 'chat', id });
  assert.equal(scope(group.id), COMPANY);
  assert.equal(scope(agentsOnly.id), COMPANY);
  assert.equal(scope(own.id), userScope(1));
  assert.equal(scope(between.id), undefined);
  assert.equal(scopeOf(h.db, { kind: 'message', conversationId: own.id }), userScope(1));
  assert.equal(scopeOf(h.db, { kind: 'task', task: { assigneeKind: 'human', assigneeId: 'human' } }), userScope(1), 'the owner\'s own to-do');
  assert.equal(scopeOf(h.db, { kind: 'task', task: { assigneeKind: 'agent', assigneeId: 'ag_tom' } }), COMPANY);
  assert.equal(scopeOf(h.db, { kind: 'task', task: { assigneeKind: 'agent', assigneeId: 'ag_tom', origin: { source: `chat:${own.id}`, label: 'Tom' } } }), userScope(1), 'said in his 1:1');
  assert.equal(scopeOf(h.db, { kind: 'run', run: {} }), COMPANY);
  assert.equal(scopeOf(h.db, { kind: 'run', run: { principal: userScope(2) } }), userScope(2));
  assert.equal(scopeOf(h.db, { kind: 'memory' }), COMPANY);
});

test('the principal holds while the work runs – not in a timer it started', async () => {
  assert.equal(currentPrincipal(), undefined);
  assert.equal(withPrincipal(userScope(1), () => currentPrincipal()), userScope(1));
  assert.equal(currentPrincipal(), undefined);
  let later: unknown = 'not run';
  let release!: () => void;
  const fired = new Promise<void>((resolve) => { release = resolve; });
  await withPrincipal(userScope(1), async () => {
    await Promise.resolve();
    assert.equal(currentPrincipal(), userScope(1));
    setImmediate(() => { later = currentPrincipal(); release(); });
  });
  await fired;
  assert.equal(later, undefined);
});

test('a wake: made for whoever the code acts for, a person\'s wins a merge, and the group carries it', () => {
  const h = harness();
  users(h.db);
  h.wakes.wake({ agentId: 'ag_tom', reason: 'task', coalesceKey: 'k' });
  assert.equal(h.wakes.list('ag_tom')[0].principal, undefined, 'unmarked: the company');
  withPrincipal(userScope(1), () => h.wakes.wake({ agentId: 'ag_tom', reason: 'task', coalesceKey: 'k' }));
  withPrincipal(COMPANY, () => h.wakes.wake({ agentId: 'ag_tom', reason: 'task', coalesceKey: 'k' }));
  const wakes = h.wakes.list('ag_tom');
  assert.equal(wakes.length, 1);
  assert.equal(wakes[0].principal, userScope(1));
  assert.equal(groupWakes(wakes)[0].principal, userScope(1));
});

test('a person\'s line is that person\'s request; an agent\'s line carries its run\'s', () => {
  const h = harness();
  users(h.db);
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_lea', 'Lea'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.chats.send({ conversationId: chat.id, body: 'please look', authorId: 'human' });
  assert.equal(h.wakes.list('ag_tom')[0].principal, userScope(1));
  new RunRepo(h.db).save({ id: 'run_1', agentId: 'ag_tom', trigger: 'message', status: 'running', principal: userScope(2) } as Run);
  assert.equal(linePrincipal(h.db, { authorKind: 'agent', authorId: 'ag_tom', runId: 'run_1' }), userScope(2));
  assert.equal(linePrincipal(h.db, { authorKind: 'agent', authorId: 'ag_tom' }), undefined);
});

test('a turn and a part act for their principal; unmarked work for the company', async () => {
  const h = setup();
  users(h.db);
  h.org.add(agent('ag_tom', 'Tom'));
  const turns = new Map([['sp_1', { splitId: 'sp_1', groupId: 'sg_1', idx: 1, of: 1, title: 'Part', parentRunId: 'run_parent', context: 'brief', firstTurn: true }]]);
  h.services.splits = { turnFor: (id: string) => turns.get(id), inputFor: () => [], get: () => undefined, onSplitRunEnd: () => {}, afterParentTurn: () => {} } as unknown as SplitService;
  h.services.runs.get = ((id: string) => (id === 'run_parent' ? { id, status: 'done', principal: userScope(1) } : undefined)) as typeof h.services.runs.get;
  const seen: unknown[] = [];
  const execute = h.executor.execute.bind(h.executor);
  h.executor.execute = (request) => { seen.push(currentPrincipal()); return execute(request); };
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.dispatcher.start();
  h.chats.send({ conversationId: chat.id, body: 'go', authorId: 'human' });
  await flush();
  assert.equal(h.executor.last().request.principal, userScope(1), 'the person\'s line');
  h.dispatcher.startSplit({ agentId: 'ag_tom', splitId: 'sp_1' });
  await flush();
  assert.equal(h.executor.last().request.principal, userScope(1), 'the part inherits its parent\'s');
  h.wakes.wake({ agentId: 'ag_tom', reason: 'task', taskId: 'task_1' });
  for (const call of h.executor.calls) call.finish();
  await flush();
  assert.equal(h.executor.last().request.principal, undefined);
  assert.deepEqual(seen, [userScope(1), userScope(1), COMPANY]);
  h.executor.last().finish();
  await flush();
});

test('an agent\'s tool call acts for its run\'s principal', async () => {
  const h = harness();
  users(h.db);
  const tom = h.org.add(agent('ag_tom', 'Tom'));
  Object.assign(h.services, {
    modes: { get: () => ({ key: 'general', name: 'General', tools: ['*'] }) },
    permissions: { check: async () => ({ effect: 'allow' }) },
    runs: { item: () => ({ id: 'ri_1' }), updateItem: () => undefined, items: () => [] },
    secrets: { redact: (text: string) => text },
  });
  new RunRepo(h.db).save({ id: 'run_1', agentId: 'ag_tom', trigger: 'message', status: 'running', principal: userScope(1) } as Run);
  const registry = new Registry({ services: () => h.services });
  let seen: unknown;
  registry.register({ name: 'test.probe', description: 'x', inputSchema: { type: 'object' }, category: 'read', run: async () => { seen = currentPrincipal(); return { content: [] }; } } as ToolDef);
  await registry.call('test.probe', {}, { agent: tom, runId: 'run_1', mode: 'general', signal: new AbortController().signal, status: () => {} }, 'c1');
  assert.equal(seen, userScope(1));
});

test('an RPC caller: a person\'s device, an agent\'s run – the launch token and a linked PC name nobody', () => {
  const h = harness();
  users(h.db);
  new RunRepo(h.db).save({ id: 'run_1', agentId: 'ag_tom', trigger: 'message', status: 'running', principal: userScope(2) } as Run);
  assert.equal(callerPrincipal(h.db, { kind: 'device', deviceId: 'dv_1' }), userScope(1));
  assert.equal(callerPrincipal(h.db, { kind: 'owner', person: true }), userScope(1));
  assert.equal(callerPrincipal(h.db, { kind: 'person', personId: 'per_ben', deviceId: 'dv_2' }), userScope(2));
  assert.equal(callerPrincipal(h.db, { kind: 'agent', agentId: 'ag_tom', runId: 'run_1' }), userScope(2));
  assert.equal(callerPrincipal(h.db, { kind: 'owner' }), undefined);
  assert.equal(callerPrincipal(h.db, { kind: 'peer', deviceId: 'dv_3' }), undefined);
});

test('a schedule acts for whoever made it; a watch is a monitor: the company', () => {
  const h = harness();
  users(h.db);
  const repo = new ScheduleRepo(h.db);
  const reminder = (id: string, spec: Schedule['spec']): Schedule => ({ id, ownerId: 'ag_tom', kind: 'reminder', title: 'look', spec, payload: { note: 'look' }, runs: 0, active: true, createdAt: 1 } as Schedule);
  withPrincipal(userScope(1), () => repo.insert(reminder('sch_1', { at: 5 })));
  withPrincipal(userScope(1), () => repo.insert(reminder('sch_2', { watch: { hook: 'h1' } } as Schedule['spec'])));
  assert.equal(repo.get('sch_1')!.principal, userScope(1));
  assert.deepEqual(repo.get('sch_1')!.payload, { note: 'look' }, 'who it acts for is not part of what it says');
  for (const id of ['sch_1', 'sch_2']) fireSchedule(repo.get(id)!, 5, h.services);
  const by = new Map(h.wakes.list('ag_tom').map((wake) => [wake.origin?.source, wake.principal]));
  assert.equal(by.get('schedule:sch_1'), userScope(1));
  assert.equal(by.get('schedule:sch_2'), COMPANY);
});

test('migration 139: rows from before have no principal and read as the company\'s', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 138 });
  db.run(`INSERT INTO runs (id, agent_id, trigger, status) VALUES ('run_old', 'ag_tom', 'message', 'done')`);
  migrate(db);
  const run = new RunRepo(db).get('run_old')!;
  assert.equal(run.principal, undefined);
  assert.equal(scopeOf(db, { kind: 'run', run }), COMPANY);
});
