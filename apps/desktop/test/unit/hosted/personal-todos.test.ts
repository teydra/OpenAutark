// The hosted sign-in and member RPC path with invented users, an in-memory relay and a memory DB.
// Only this harness connects the projection to the shell. No app entrypoint, persistent keys or network.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { PeopleService } from '../../../src/runtime/people/service.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { TaskServiceImpl } from '../../../src/runtime/tasks/service.ts';
import { WakeQueueImpl } from '../../../src/runtime/wakes/queue.ts';
import { isCall } from '../../../src/shared/link/index.ts';
import { pairByCode, Pairing } from '../../../src/ui/hosted/pair.ts';
import type { Saved } from '../../../src/ui/hosted/store.ts';
import type { CopyStore } from '../../../src/ui/pwa/device-copy.ts';
import type { UnitBackend } from '../../../src/ui/pwa/units.ts';
import { testPhone } from '../../fixtures/personal-todos/phone.ts';
import { memoryRelay } from '../../fixtures/personal-todos/relay.ts';
import { desk, pcUi } from './desk.ts';
import { renderList } from './personal-todo-view.ts';
import { until } from './rig.ts';

async function pairedDesk(t: TestContext) {
  const relay = await memoryRelay();
  t.after(() => relay.close());
  const members: { id: string; user: number; title: string }[] = [];
  let tasks!: TaskServiceImpl;
  const pc = await desk(() => relay.url, await pcUi(), 'Test bench', {
    socket: relay.pcSocket,
    memberHandlers(services, numbers) {
      const people = new PeopleService({ ...services, services: () => services });
      services.people = people;
      services.wakes = new WakeQueueImpl(services);
      tasks = new TaskServiceImpl(services);
      services.tasks = tasks;
      t.after(() => tasks.dispose());
      for (const [name, title] of [['Lumi Test', 'Label a prism'], ['Pavo Test', 'Fold a kite']]) {
        const { id } = people.save({ name });
        const user = numbers.userOf(id)!.n;
        members.push({ id, user, title });
        tasks.repo.insert({
          id: 'task_sample' + user, kind: 'todo', assigneeKind: 'human', assigneeId: id, createdBy: 'human',
          title, notes: '', status: 'open', priority: 0, ledger: {}, sort: 0, rev: 1, createdAt: 1, updatedAt: 1,
        });
      }
      return createHandlerTable();
    },
  });
  t.after(() => pc.stop());
  await until(() => pc.meeting.state().status, (state) => state === 'connected', 'desk registration');

  async function pair(user: number) {
    return pairByCode({
      relay: relay.url, socket: relay.socket, code: pc.company.ids().companyId!, name: 'Test phone', pairing: new Pairing(),
      shown(asked) {
        const request = pc.remote.state().incoming[0];
        assert.equal(request.code, asked.match);
        pc.remote.decide(request.id, true, { user });
      },
    });
  }

  const shell = testPhone(relay.socket);
  t.after(() => shell.stop());

  async function signIn(next: Saved) {
    const { connection, reads } = await shell.signIn(next);
    assert.equal(reads.acquire(), null, 'a saved identity alone grants no handle');
    connection.start();
    const channel = await connection.awaitChannel(5_000);
    assert.ok(channel);
    const methods: string[] = [];
    const send = channel.send.bind(channel);
    t.mock.method(channel, 'send', (frame: unknown, written?: () => void) => {
      if (isCall(frame)) methods.push(frame.method);
      return send(frame, written);
    });
    const handle = reads.acquire();
    assert.ok(handle);
    return { connection, channel, reads, handle, methods };
  }

  const [first, second] = members;
  return { first, second, pair, signIn, tasks, pc, shell };
}

test('paired member checks off their own row through the existing person handler', async (t) => {
  const { first, second, pair, signIn, tasks } = await pairedDesk(t);
  const { handle, methods } = await signIn(await pair(first.user));
  const page = renderList();
  await page.view.load(handle);
  assert.deepEqual(page.shown(), [first.title]);
  await page.control().check();
  assert.deepEqual(methods, ['session.info', 'todos.list', 'tasks.finish']);
  assert.deepEqual(page.shown(), []);
  const done = tasks.repo.get('task_sample' + first.user)!;
  assert.equal(done.status, 'done');
  assert.equal(done.ledger.changes?.at(-1)?.by, first.id);
  assert.equal(tasks.repo.get('task_sample' + second.user)?.status, 'open');
  await page.view.load(handle);
  assert.deepEqual(page.shown(), []);
});

test('the member handler refuses a row reassigned after the list loaded', async (t) => {
  const { first, second, pair, signIn, tasks } = await pairedDesk(t);
  const { handle } = await signIn(await pair(first.user));
  const page = renderList();
  await page.view.load(handle);
  const { id } = page.view.rows()[0];
  tasks.mutate(id, (task) => { task.assigneeId = second.id; });
  const { check, box, error } = page.control();
  await check();
  assert.equal(tasks.repo.get(id)?.status, 'open');
  assert.equal(box.checked, false);
  assert.match(error.textContent, /Try again/);
  await page.view.load(handle);
  assert.deepEqual(page.shown(), []);
});

test('hosted pairing, offline restore, account switch, same-member replacement and disconnect', async (t) => {
  const { first, second, pair, signIn, pc, shell } = await pairedDesk(t);
  const page = renderList();
  const a = await signIn(await pair(first.user));
  const pending = page.view.load(a.handle);
  assert.deepEqual(page.shown(), []);
  await pending;
  assert.deepEqual(a.methods, ['session.info', 'todos.list']);
  assert.deepEqual(page.shown(), [first.title]);
  assert.equal(page.view.rows()[0].assigneeId, undefined, 'the server applied the caller perspective');
  const info = await a.handle.call('session.info');
  assert.equal(info.person?.id, first.id);

  const leaving = shell.forget();
  assert.deepEqual(page.shown(), [], 'synchronous, while Forget is outstanding');
  assert.equal(a.reads.acquire(), null);
  await assert.rejects(a.handle.call('session.info'));
  const confirmed = await leaving;
  assert.equal(confirmed, info.allowedMethods.includes('phone.forget'));
  t.diagnostic('Member Forget confirmed by server = ' + confirmed);
  assert.equal(await shell.paired(), false);

  // The phone's offline snapshot retains the last session. Tasks come separately via LocalPage.
  const { readLocal } = await import('../../../src/ui/lib/local-store.ts');
  const { session } = await import('../../../src/ui/lib/session.ts');
  const { cachedAt, loaded } = await import('../../../src/ui/lib/store.ts');
  const { dropTask, taskViews } = await import('../../../src/ui/lib/task-map.ts');
  const { COPY_VERSION, restoreDeviceCopy } = await import('../../../src/ui/pwa/device-copy.ts');
  const { LocalPage } = await import('../../../src/ui/pwa/local-page.ts');
  const { PhoneUnits } = await import('../../../src/ui/pwa/units.ts');
  const cold = renderList();
  const data = new Map<string, unknown>();
  const backend: UnitBackend = {
    get: async (key) => data.get(key),
    set: async (key, value) => { data.set(key, value); },
    delete: async (key) => { data.delete(key); },
    entries: async (prefix) => [...data].filter(([key]) => key.startsWith(prefix)),
  };
  const stale = { id: 'task_cached', title: 'Cached prism', status: 'open', kind: 'todo', assignee_kind: 'human', rev: 1 };
  await new PhoneUnits(backend).take({ units: [{ k: 'tasks', id: stale.id, v: '1.1.1', at: 1, s: stale }] });
  const phone = new LocalPage(new PhoneUnits(backend));
  t.after(() => {
    phone.stop();
    dropTask(stale.id);
    session.value = null;
    loaded.value = false;
    cachedAt.value = null;
    readLocal(false);
  });
  const copy = {
    readApp: async () => ({ v: COPY_VERSION, at: 1, session: info }),
    readChats: async () => [],
  } as unknown as CopyStore;
  assert.equal((await restoreDeviceCopy(copy, phone)).app, true);
  assert.equal(session.peek()?.person?.id, first.id);
  assert.equal(taskViews.peek().get(stale.id)?.title, stale.title);
  assert.deepEqual(cold.shown(), []);

  const signedInAgain = await signIn(await pair(first.user));
  await cold.view.load(signedInAgain.handle);
  assert.deepEqual(cold.shown(), [first.title]);
  const switchingAccounts = signIn(await pair(second.user));
  assert.deepEqual(cold.shown(), [], 'the mounted list clears as the account switch starts');
  assert.equal(signedInAgain.reads.acquire(), null);
  const b = await switchingAccounts;
  const loading = cold.view.load(b.handle);
  assert.deepEqual(cold.shown(), []);
  await cold.view.load(signedInAgain.handle);
  await loading;
  assert.deepEqual(b.methods, ['session.info', 'todos.list']);
  assert.deepEqual(cold.shown(), [second.title]);
  await cold.view.load(signedInAgain.handle);
  assert.deepEqual(cold.shown(), [second.title]);
  assert.equal(session.peek()?.person?.id, first.id, 'the global copy is still stale');
  assert.deepEqual([...taskViews.peek().keys()], [stale.id]);
  assert.deepEqual(cold.renders.flat(), [first.title, second.title]);

  const replacement = await pair(second.user);
  assert.equal(replacement.company.me.user, second.user);
  assert.ok(b.handle.isCurrent());
  const queued = Promise.resolve().then(() => b.handle.call('todos.list'));
  const inFlight = b.handle.call('session.info');
  const switching = signIn(replacement);
  assert.deepEqual(cold.shown(), []);
  await Promise.all([assert.rejects(queued), assert.rejects(inFlight)]);
  const again = await switching;
  assert.deepEqual(again.methods, [], 'no queued calls crossed the sign-in');
  await cold.view.load(again.handle);
  assert.deepEqual(cold.shown(), [second.title]);
  assert.equal(b.reads.acquire(), null);
  assert.equal(b.handle.isCurrent(), false);

  again.channel.close();
  assert.deepEqual(cold.shown(), []);
  assert.equal(again.reads.acquire(), null);
  await assert.rejects(again.handle.call('todos.list'));
  assert.ok(await again.connection.awaitChannel(5_000));
  assert.equal(again.handle.isCurrent(), false);
  assert.deepEqual(cold.shown(), []);
  const reconnected = again.reads.acquire()!;
  await cold.view.load(reconnected);
  assert.deepEqual(cold.shown(), [second.title]);
  await pc.pwa.revoke(replacement.deviceId);
  await until(() => cold.shown()?.length, (count) => count === 0, 'server revocation');
  assert.deepEqual(cold.shown(), []);
  await assert.rejects(reconnected.call('todos.list'));
});
