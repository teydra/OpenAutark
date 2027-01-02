// The shell's snapshot load (lib/load.ts behind store.loadAll) on a paired phone: the optional
// snapshots (accounts, usage; asked for on the desktop only until session.info exists) are empty
// when refused or not asked and never block `loaded` or set loadError – while a failing base
// snapshot still reports an error.
// A To-do-only device is refused chats, activity and tasks; it still boots with its For-you list.
// A failed load – session.info too (D2, 19.11.2026) – keeps the session and the data as they were. The model catalog comes
// with every load where the session allows it (Fest round 22.11.2026). The offline copy of what was loaded:
// offline-copy.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSnapshots, OPEN_STATUSES } from '../../../src/ui/lib/load.ts';
import type { LoadCall } from '../../../src/ui/lib/load.ts';
import { rpc, RpcError } from '../../../src/ui/lib/rpc.ts';
import { loadAll, loadError, loaded, receiveSettings, settings, todos, updateSettings } from '../../../src/ui/lib/store.ts';
import { replaceTasks } from '../../../src/ui/lib/task-map.ts';
import { session } from '../../../src/ui/lib/session.ts';

function forbidden(): RpcError {
  return new RpcError({ code: 'forbidden', message: 'This device is not allowed to do that.' });
}

/** What a paired phone's runtime answers: data for device methods, 'forbidden' for the optional ones. */
function deviceAnswers(overrides: Record<string, (params: unknown) => unknown> = {}): Record<string, (params: unknown) => unknown> {
  return {
    'settings.get': () => ({ profile: { name: 'Alex' } }),
    'chats.list': () => [{ id: 'ch_main', title: 'Manager', members: [], settings: {}, createdAt: 1, unread: 0, working: [] }],
    'agents.list': () => [{ id: 'ag_manager', name: 'Manager' }],
    'agents.activity': () => [],
    'todos.list': () => [{ id: 'ta_todo', title: 'Sign the delivery note', assigneeKind: 'human', status: 'open' }],
    'tasks.list': () => [{ id: 'ta_open', title: 'Edit the trailer', status: 'open', assigneeKind: 'agent', assigneeId: 'ag_manager' }],
    'ui.state': () => ({ drafts: { ch_main: 'Hello' } }),
    'system.info': () => ({}),
    'accounts.list': () => { throw forbidden(); },
    'usage.list': () => { throw forbidden(); },
    ...overrides,
  };
}

function fakeCall(answers: Record<string, (params: unknown) => unknown>): { call: LoadCall; calls: Array<{ method: string; params: unknown }> } {
  const calls: Array<{ method: string; params: unknown }> = [];
  const call = (async (method: string, params?: unknown) => {
    calls.push({ method, params });
    const answer = answers[method];
    if (!answer) throw new RpcError({ code: 'not_found', message: `unexpected call ${method}` });
    return answer(params);
  }) as unknown as LoadCall;
  return { call, calls };
}

/** Points the app's rpc.call (used by store.loadAll) at a fake; returns the calls it receives. */
function stubRpc(answers: Record<string, (params: unknown) => unknown>): Array<{ method: string; params: unknown }> {
  const { call, calls } = fakeCall(answers);
  (rpc as unknown as { call: unknown }).call = call;
  return calls;
}

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

test('loadSnapshots: refused optional snapshots are empty and never fail the load', async () => {
  const { call, calls } = fakeCall(deviceAnswers());
  const snapshot = await loadSnapshots({ call, optional: () => true });
  assert.deepEqual(snapshot.accounts, []);
  assert.deepEqual(snapshot.usage, []);
  assert.equal(snapshot.chats[0].id, 'ch_main');
  assert.equal(snapshot.todos[0].id, 'ta_todo');
  assert.equal(snapshot.tasks[0].id, 'ta_open');
  assert.deepEqual(snapshot.drafts, { ch_main: 'Hello' });
  assert.deepEqual(calls.find((entry) => entry.method === 'tasks.list')?.params, { status: OPEN_STATUSES }, 'only open work is loaded');
});

test('store.loadAll: a failing snapshot sets loadError and keeps the data and `loaded` as they were', async () => {
  loaded.value = false;
  loadError.value = null;
  replaceTasks([], false);
  stubRpc(deviceAnswers({ 'chats.list': () => { throw new RpcError({ code: 'internal', message: 'Something went wrong. It was logged.' }); } }));
  await loadAll();
  assert.equal(loadError.value, 'Something went wrong. It was logged.');
  assert.equal(loaded.value, false);
  assert.deepEqual(todos.value, [], 'nothing from the failed load is applied');
});

test('a settings state that came while an own change was on its way shows when the change fails, also over an older load', async () => {
  const named = (name: string) => ({ profile: { name } }) as never;
  receiveSettings(named('Old'));
  let fail = (_error: Error): void => {};
  let answerLoad = (_settings: unknown): void => {};
  stubRpc(deviceAnswers({
    'settings.update': () => new Promise((_resolve, reject) => { fail = reject; }),
    'settings.get': () => new Promise((resolve) => { answerLoad = resolve; }),
  }));
  const load = loadAll();
  await tick();
  const change = updateSettings({ profile: { name: 'Mine' } } as never);
  receiveSettings(named('Theirs'));
  assert.equal(settings.value?.profile?.name, 'Mine', 'the own change stays shown while it is on its way');
  fail(new Error('refused'));
  await assert.rejects(change);
  assert.equal(settings.value?.profile?.name, 'Theirs', 'not the state from before both');
  answerLoad(named('Old'));
  await load;
  assert.equal(settings.value?.profile?.name, 'Theirs', 'the load began before it');

  const second = updateSettings({ profile: { name: 'Mine' } } as never);
  fail(new Error('refused'));
  await assert.rejects(second);
  assert.equal(settings.value?.profile?.name, 'Theirs', 'with no newer state the change is taken back');
});

test('store.loadAll: a failed session.info (the socket died after opening) keeps the session, the data and `loaded` (D2)', async () => {
  stubRpc(deviceAnswers({ 'session.info': () => ({ kind: 'device', capabilities: ['todo', 'chat', 'tasks'], secure: true, allowedMethods: ['todos.list', 'chats.list', 'tasks.list', 'agents.activity'] }) }));
  loaded.value = false;
  loadError.value = null;
  await loadAll();
  assert.equal(loaded.value, true);
  const before = session.value;
  assert.equal(before?.kind, 'device');
  stubRpc(deviceAnswers({ 'session.info': () => { throw new RpcError({ code: 'unavailable', message: 'Connection to the runtime was lost.' }); } }));
  await loadAll();
  assert.equal(session.value, before, 'only an answer replaces the session: the phone keeps its tabs and controls');
  assert.equal(loaded.value, true);
  assert.deepEqual(todos.value.map((task) => task.id), ['ta_todo'], 'the shown data stays');
  assert.equal(loadError.value, 'Connection to the runtime was lost.');
  session.value = null;
});
