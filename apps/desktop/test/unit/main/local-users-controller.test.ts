import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localUsersController } from '../../../src/main/local-users-controller.ts';
import type { RpcClient } from '../../../src/main/runtime/rpc-client.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { codeLink } from '../../../src/shared/company/index.ts';
import { KEYS, NUMBER } from '../company/same-number.ts';

const first = { id: 'alice', name: 'Alex', username: 'private' };
const second = { id: 'bob', name: 'Alex', photo: 'data:image/jpeg;base64,QQ==', photoOf: 'private' };
const companies = [{ id: null, label: 'Shop', folder: 'private' }, { id: 'other', label: 'Shop' }];
const join = { op: 'join', code: '0'.repeat(9) };
const error = (reason: string) => ({ view: 'error', reason });

function picker() {
  const calls: { method: string; params: unknown; timeout?: number }[] = [];
  let pending: ReturnType<typeof Promise.withResolvers<unknown>> | undefined;
  function delay() {
    pending = Promise.withResolvers<unknown>();
    return pending;
  }
  async function call(method: string, params: { profileId?: string }, timeout?: number) {
    calls.push({ method, params, timeout });
    if (pending) {
      const current = pending;
      pending = undefined;
      return current.promise;
    }
    switch (method) {
      case 'localUsers.list': return { users: [second, first] };
      case 'localUsers.home': return params.profileId === first.id ? { profile: first, companies } : { profile: second, companies: [] };
      case 'localUsers.create': return { profile: second, companies: [] };
      case 'localUsers.link': case 'localUsers.open': case 'localUsers.start': case 'remote.find': return { ok: true, id: 'private' };
      default: throw new Error('unexpected RPC');
    }
  }
  const { handle, close } = localUsersController({ call: call as RpcClient['call'] });
  const list = async () => {
    const page = await handle({ op: 'list' });
    assert.equal(page.view, 'list');
    return page.users;
  };
  const select = async (index = 0) => {
    const row = (await list())[index].row;
    const page = await handle({ op: 'select', row });
    assert.equal(page.view, 'home');
    return page;
  };
  return { handle, close, list, select, calls, delay, methods: () => calls.map(c => c.method) };
}

test('namesakes have stable order but fresh window- and view-scoped rows; project only the chosen labels', async () => {
  const { handle, calls, list } = picker();
  const expired = await list();
  const users = await list();
  const [a, b] = users.map(u => u.row);
  assert.notEqual(a, b);
  assert.notEqual(a, first.id);
  assert.deepEqual(users, [{ row: a, name: first.name }, { row: b, name: second.name, photo: second.photo }]);
  const other = picker();
  await other.list();
  assert.deepEqual(await other.handle({ op: 'select', row: a }), error('invalid'));
  assert.deepEqual(await handle({ op: 'select', row: expired[0].row }), error('invalid'));
  const page = await handle({ op: 'select', row: a });
  assert.equal(page.view, 'home');
  const [one, two] = page.companies.map(c => c.row);
  assert.deepEqual(page, { view: 'home', name: first.name, companies: [
    { row: one, label: 'Shop (made first)' }, { row: two, label: 'Shop (made second)' },
  ] });
  assert.deepEqual(await handle({ op: 'open', row: a }), error('invalid'));
  assert.deepEqual(await handle({ op: 'select', row: b }), error('invalid'));
  assert.deepEqual(await handle({ op: 'open', row: 'other' }), error('invalid'));
  const refreshed = await handle({ op: 'refresh' });
  assert.equal(refreshed.view, 'home');
  assert.deepEqual(await handle({ op: 'open', row: one }), error('invalid'));
  assert.deepEqual(await handle({ op: 'open', row: refreshed.companies[0].row }), { view: 'opened' });
  assert.deepEqual(calls.at(-1)?.params, { profileId: first.id, id: null });
  const back = await handle({ op: 'back' });
  assert.equal(back.view, 'list');
  assert.deepEqual(await handle({ op: 'select', row: back.users[1].row }),
    { view: 'home', name: second.name, photo: second.photo, companies: [] });
  assert.deepEqual(await handle({ op: 'open', row: refreshed.companies[1].row }), error('invalid'));
  assert.equal(calls.length, 7);
});

test('reject unknown or extra fields, raw ids, invalid drafts and unselected launches before RPC', async () => {
  const { handle, calls, list } = picker();
  const [user] = await list();
  for (const bad of [null, [], 'list', { op: 'companies.open' }, { op: 'refresh', id: null },
    { op: 'select', row: first.id }, { op: 'select', row: user.row, profileId: second.id },
    { op: 'create', name: ' ' }, { op: 'create', name: 'Alex', photo: 'file:///local' },
    { op: 'create', name: 'Alex', start: 'join' }, { op: 'create', name: 'x'.repeat(121) },
    { op: 'open', row: user.row }, { op: 'newCompany', company: 'Shop' }, join]) {
    assert.deepEqual(await handle(bad), error('invalid'));
  }
  assert.equal(calls.length, 1);
  await handle({ op: 'select', row: user.row });
  for (const bad of [{ op: 'newCompany', company: 'Shop', profileId: second.id },
    { op: 'newCompany', company: '   ' }, { op: 'join', code: 'bad' }, { ...join, background: true },
    { op: 'create', name: second.name }, { op: 'open', id: null }]) {
    assert.deepEqual(await handle(bad), error('invalid'));
  }
  assert.equal(calls.length, 2);
});

test('offline Add creates just a user, serializes writes and starts only by the returned identity', async () => {
  const { handle, calls, list, delay, methods } = picker();
  await list();
  const write = delay();
  const creating = handle({ op: 'create', name: second.name, photo: second.photo });
  for (const op of ['back', 'cancel', 'refresh', 'list']) assert.deepEqual(await handle({ op }), error('busy'));
  assert.deepEqual(await handle({ op: 'create', name: second.name }), error('busy'));
  write.resolve({ profile: second, companies: [] });
  assert.deepEqual(await creating, { view: 'home', name: second.name, photo: second.photo, companies: [] });
  assert.deepEqual(methods(), ['localUsers.list', 'localUsers.create']);
  assert.deepEqual(calls[1].params, { name: second.name, photo: second.photo });
  assert.deepEqual(await handle({ op: 'newCompany', company: 'Shop' }), { view: 'opened' });
  assert.deepEqual(calls[2].params, { profileId: second.id, company: 'Shop' });
});

test('cancel, switch and close during Connect discard even a successful lookup; an old reply cannot unlock the next one', async () => {
  const { handle, close, select, delay, methods } = picker();
  const home = await select();
  const firstLook = delay();
  const cancelled = handle(join);
  assert.deepEqual(await handle({ op: 'cancel' }), home);

  const secondLook = delay();
  const switched = handle(join);
  firstLook.resolve({ ok: true });
  assert.deepEqual(await cancelled, error('cancelled'));
  assert.deepEqual(await handle({ op: 'refresh' }), error('busy'));
  const back = await handle({ op: 'back' });
  assert.equal(back.view, 'list');
  await handle({ op: 'select', row: back.users[1].row });
  secondLook.resolve({ ok: true });
  assert.deepEqual(await switched, error('cancelled'));

  const thirdLook = delay();
  const closed = handle(join);
  close();
  thirdLook.resolve({ ok: true });
  assert.deepEqual(await closed, error('cancelled'));
  assert.deepEqual(await handle({ op: 'list' }), error('cancelled'));
  assert.deepEqual(methods(), ['localUsers.list', 'localUsers.home', 'remote.find', 'remote.find', 'localUsers.list', 'localUsers.home', 'remote.find']);
});

test('a failed lookup reveals nothing, can retry, and cancellation loses to dispatch', async () => {
  const { handle, calls, select, delay, methods } = picker();
  await select(1);
  const lookup = delay();
  const pending = handle(join);
  lookup.reject(new Error('Private company name'));
  assert.deepEqual(await pending, error('lookup'));
  assert.ok(calls[2].timeout! > 45_000);
  assert.deepEqual(methods(), ['localUsers.list', 'localUsers.home', 'remote.find']);

  const retry = handle(join);
  const started = delay(); // remote.find has returned; start is the next RPC
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(methods().slice(3), ['remote.find', 'localUsers.start']);
  const params = calls[4].params as { profileId: string; start: string; code: string };
  assert.ok(params.profileId === second.id && params.start === 'join' && params.code === join.code);
  assert.deepEqual(await handle({ op: 'cancel' }), error('busy'));
  assert.deepEqual(await handle({ op: 'back' }), error('busy'));
  assert.deepEqual(await handle(join), error('busy'));
  started.resolve({ ok: true, id: 'private' });
  assert.deepEqual(await retry, { view: 'opened' });
  assert.equal(calls.length, 5);
});

test('Connect with a pair link: lookup and start get it whole, with the company\'s key; one that is not whole asks nobody', async () => {
  const { handle, calls, select } = picker();
  await select();
  const link = codeLink(NUMBER, KEYS[0]);
  for (const code of [link.replace(KEYS[0]!, KEYS[0]!.slice(1)), ` ${link}`, codeLink(NUMBER)]) assert.deepEqual(await handle({ op: 'join', code }), error('invalid'));
  assert.equal(calls.length, 2);
  assert.deepEqual(await handle({ op: 'join', code: link }), { view: 'opened' });
  assert.deepEqual(calls.slice(2).map(({ method, params }) => [method, (params as { code: string }).code]), [['remote.find', link], ['localUsers.start', link]]);
});

test('a company this PC has already: only whether the picked user has it comes out, and the next code is looked up again', async () => {
  const cases: [number, object | undefined, string][] = [
    [0, { heldBy: null }, 'yours'], [0, { heldBy: 'other' }, 'yours'], [0, { heldBy: 'third' }, 'held'],
    [1, { heldBy: null }, 'held'], [1, { heldBy: 'other' }, 'held'], [0, {}, 'held'], [0, undefined, 'held'],
  ];
  for (const [user, details, reason] of cases) {
    const { handle, select, delay, methods } = picker();
    await select(user);
    const lookup = delay();
    const pending = handle(join);
    lookup.reject(new WorkforceError('conflict', 'Private company name', { details: details as Record<string, unknown> }));
    assert.deepEqual(await pending, error(reason));
    assert.deepEqual(methods(), ['localUsers.list', 'localUsers.home', 'remote.find']);
    assert.deepEqual(await handle(join), { view: 'opened' });
  }
  const { handle, select, delay } = picker();
  await select();
  const lookup = delay();
  const pending = handle(join);
  lookup.reject(new WorkforceError('not_found', 'Private company name', { details: { heldBy: null } }));
  assert.deepEqual(await pending, error('lookup'));
});

test('a lost create, open or start reply forces a fresh read without replay', async () => {
  for (const op of ['create', 'open', 'newCompany']) {
    const { handle, methods, select, delay, list } = picker();
    const action = op === 'create' ? { op, name: first.name } : op === 'open'
      ? { op, row: (await select()).companies[1].row } : { op, company: 'Shop' };
    if (op === 'create') await list();
    if (op === 'newCompany') await select();
    const writing = delay();
    const result = handle(action);
    assert.deepEqual(await handle({ op: 'back' }), error('busy'));
    writing.reject(new Error('Lost reply'));
    assert.deepEqual(await result, error('reload'));
    const count = methods().length;
    assert.deepEqual(await handle(action), error('reload'));
    assert.equal((await handle({ op: 'refresh' })).view, op === 'create' ? 'list' : 'home');
    assert.deepEqual(methods().slice(count), [op === 'create' ? 'localUsers.list' : 'localUsers.home']);
  }
});

test('Back supersedes a pending selection; a mismatched reply never supplies a home', async () => {
  const { handle, list, delay } = picker();
  const users = await list();
  const read = delay();
  const pending = handle({ op: 'select', row: users[0].row });
  const back = await handle({ op: 'back' });
  assert.equal(back.view, 'list');
  read.resolve({ profile: first, companies });
  assert.deepEqual(await pending, error('cancelled'));
  const wrong = delay();
  const selecting = handle({ op: 'select', row: back.users[0].row });
  wrong.resolve({ profile: second, companies });
  assert.deepEqual(await selecting, error('unavailable'));
  assert.equal((await handle({ op: 'refresh' })).view, 'list');
});

test('a legacy blank card can open its company but not launch a new one', async () => {
  const { handle, calls, list, delay } = picker();
  const users = await list();
  const read = delay();
  const selecting = handle({ op: 'select', row: users[0].row });
  read.resolve({ profile: { ...first, name: '' }, companies });
  const home = await selecting;
  assert.equal(home.view, 'home');
  assert.deepEqual(await handle(join), error('invalid'));
  assert.deepEqual(await handle({ op: 'newCompany', company: 'Shop' }), error('invalid'));
  assert.deepEqual(await handle({ op: 'open', row: home.companies[1].row }), { view: 'opened' });
  assert.deepEqual(calls[2].params, { profileId: first.id, id: 'other' });
});

test('a fresh link takes only an intent; an existing home reopens only from its selected row', async () => {
  const { handle, calls, list, delay } = picker();
  const [user] = await list();
  assert.deepEqual(await handle({ op: 'link', setup: true, profileId: first.id }), error('invalid'));
  assert.deepEqual(await handle({ op: 'resume' }), error('invalid'));
  const d = delay();
  const selection = handle({ op: 'select', row: user.row });
  d.resolve({ profile: first, companies: [], home: 'company-9' });
  assert.deepEqual(await selection, { view: 'home', resume: true, name: first.name, companies: [] });
  assert.deepEqual(await handle({ op: 'link', setup: true }), error('invalid'));
  assert.deepEqual(await handle({ op: 'resume', home: 'company-2' }), error('invalid'));
  assert.deepEqual(await handle({ op: 'resume' }), { view: 'opened' });
  assert.deepEqual(calls.at(-1)?.params, { profileId: first.id, home: 'company-9' });
  const [linked] = await list();
  const read = delay();
  const selecting = handle({ op: 'select', row: linked.row });
  read.resolve({ profile: { ...first, name: '' }, companies: [], home: 'company-9' });
  await selecting;
  assert.deepEqual(await handle({ op: 'resume', setup: true }), { view: 'opened' });
  assert.deepEqual(calls.at(-1)?.params, { profileId: first.id, home: 'company-9', setup: true });
  await list();
  assert.deepEqual(await handle({ op: 'link', setup: true }), { view: 'opened' });
  assert.deepEqual(calls.at(-1)?.params, { setup: true });
});
