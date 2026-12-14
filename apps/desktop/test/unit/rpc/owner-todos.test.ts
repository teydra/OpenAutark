// Owns: owner renderer admission and personal to-do invariants through the production RPC table.
// Never: real users, running the application or a live transport.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OwnerTodo } from '../../../src/shared/api/methods-owner-todos.ts';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { bootOwnerPc, storedOwnerPc } from '../../../src/runtime/devices/owner-pc.ts';
import { phoneScope } from '../../../src/runtime/devices/phones/scope.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { agent } from '../chat/harness.ts';
import { TestClient } from './s1-helpers.ts';
import { ownerFixture, renderer } from './owner-pc.ts';

const list = (client: TestClient) => client.call<OwnerTodo[]>('todos.personal');
const command = ({ title: _, ...tick }: OwnerTodo) => tick;
const methods = async (client: TestClient) => (await client.call<SessionInfo>('session.info')).allowedMethods.filter(m => m === 'todos.personal' || m === 'todos.tick');
const denied = async (client: TestClient, tick: unknown) => {
  assert.equal((await client.request('todos.personal')).error?.code, 'forbidden');
  assert.equal((await client.request('todos.tick', tick)).error?.code, 'forbidden');
};

test('only the exact native renderer on the verified owner PC can list and tick', async t => {
  const f = ownerFixture(t);
  const item = f.plain('Fold paper');
  assert.deepEqual(await methods(f.pc), ['todos.personal', 'todos.tick']);
  const [row] = await list(f.pc);
  const tick = command(row);
  await assert.rejects(f.server.call('todos.personal', undefined, renderer), { code: 'forbidden' });
  await assert.rejects(f.server.call('todos.tick', tick, renderer), { code: 'forbidden' });
  const scopes: ClientScope[] = [
    { kind: 'owner' }, { kind: 'owner', person: true }, { kind: 'owner', desktop: true },
    { kind: 'owner', main: true, person: true }, { ...renderer, main: true }, { ...renderer, agentId: 'ag_test' },
    { ...renderer, personId: 'per_extra' } as ClientScope,
    { kind: 'agent', agentId: 'ag_test', runId: 'run' }, { kind: 'peer', deviceId: 'dev_peer' },
    { kind: 'external', memberId: 'ext', conversationId: 'chat', tokenId: 'test' },
    { kind: 'device', deviceId: 'dev_hosted', secure: true }, { kind: 'device', deviceId: 'dev_browser', secure: false },
    { kind: 'device', deviceId: 'dev_phone', secure: true },
    { kind: 'person', deviceId: 'dev_member', personId: 'per_member', role: 'member', secure: true },
    { kind: 'person', deviceId: 'dev_other', personId: 'per_ceo', role: 'ceo', secure: true },
  ];
  for (const scope of scopes) {
    const other = new TestClient(f.server, scope);
    await denied(other, tick);
    if (scope.kind === 'owner' || scope.kind === 'device') assert.deepEqual(await methods(other), []);
    other.detach();
  }
  const replacement = f.electron('desktop', f.ownerPc);
  assert.deepEqual(await methods(replacement), ['todos.personal', 'todos.tick']);
  await list(replacement);
  assert.equal((await replacement.request('todos.tick', tick)).error?.code, 'conflict', 'the offer belongs to the first port');
  assert.equal(f.tasks.get(item.id)?.status, 'open');
  assert.deepEqual(await f.pc.call('todos.tick', tick), { ...tick, confirmed: true });
  assert.equal(f.tasks.get(item.id)?.status, 'done');
  assert.deepEqual(await f.pc.call('todos.tick', tick), { ...tick, confirmed: true });
  assert.equal(f.tasks.get(item.id)?.rev, item.rev + 1);
});

test('a renderer on a member, legacy employee, other CEO or ambiguous PC has neither method', async t => {
  const f = ownerFixture(t);
  const item = f.plain('Make a kite');
  const tick = command((await list(f.pc))[0]);
  const check = async () => {
    assert.deepEqual(await methods(f.pc), []);
    await denied(f.pc, tick);
    assert.equal(f.tasks.get(item.id)?.status, 'open');
  };
  const n = giveUser(f.db, 'per_member', 'human', f.clock.now());
  f.db.run('UPDATE devices SET user_n = ? WHERE self = 1', [n]);
  await check(); // local human and local renderer still exist
  f.db.run('UPDATE users SET facts = ? WHERE n = ?', [JSON.stringify({ name: 'Other', role: 'ceo', status: 'active' }), n]);
  assert.equal(f.numbers.user(n)?.role, 'ceo');
  await check();
  f.db.run('UPDATE devices SET user_n = NULL WHERE self = 1');
  await check();
  f.db.run('UPDATE devices SET user_n = ? WHERE self = 1', [f.local.user!]);
  f.db.run("UPDATE users SET facts = ? WHERE ref = 'human'", [JSON.stringify({ name: 'Conflicting', role: 'member', status: 'active' })]);
  await check();
  f.db.run("UPDATE users SET facts = NULL WHERE ref = 'human'");
  f.services.host.kind = 'node';
  await check();
  f.services.host.kind = 'electron';
  f.services.numbers = undefined;
  await check();
  f.services.numbers = f.numbers;
  for (const patch of [{ kind: 'phone' }, { status: 'revoked' }, { publicKey: '' }, { self: false }] as const) {
    f.repo.upsert({ ...f.local, ...patch });
    await check();
    f.repo.upsert(f.local);
  }
  f.db.run("UPDATE people SET status = 'revoked' WHERE id = 'human'");
  await check();
  f.db.run("UPDATE people SET status = 'active' WHERE id = 'human'");
  assert.deepEqual(await methods(f.pc), ['todos.personal', 'todos.tick']);
  f.repo.upsert({ ...f.local, id: 'dev_other', fingerprint: 'other', publicKey: 'other', n: undefined, self: true });
  await check();
  f.repo.upsert({ ...f.local, id: 'dev_other', fingerprint: 'other', publicKey: 'other', n: undefined, self: false, joinedAs: 'employee' });
  await check();
});

test('the list selects only open, due, directly tickable owner rows and returns no task details', async t => {
  const f = ownerFixture(t);
  const plain = f.plain('Fold paper');
  const confirm = f.tasks.create({ title: 'Water the fern', notes: 'private notes', createdBy: 'human', assigneeKind: 'human',
    widget: { type: 'confirm', instructions: 'private instructions' } });
  for (const [label, fields] of Object.entries({
    colleague: { assignee_id: 'per_else' }, legacy: { assignee_id: 'human' }, agent: { assignee_kind: 'agent' },
    team: { assignee_kind: 'team' }, quest: { kind: 'quest' }, waiting: { status: 'waiting' }, done: { status: 'done' },
    dropped: { status: 'dropped' }, future: { at: f.clock.now() + 10_000 }, malformed: { rev: -1 },
    checklist: { widget: JSON.stringify({ type: 'checklist', items: ['private'] }) },
    holder: { ledger: JSON.stringify({ checklist: [{ text: 'private' }] }) }, old: { ledger: JSON.stringify({ plan: ['private'] }) },
    linked: { ledger: JSON.stringify({ item: { of: 'else', id: 'private' } }) },
    system: { created_by: 'system' }, approval: { client_id: 'apr:request' },
    hybrid: { widget: JSON.stringify({ type: 'confirm', items: ['private'] }) },
    duplicate: { widget: '{"type":"confirm","type":"checklist","items":["private"]}' },
    nested: { ledger: JSON.stringify({ askedFor: 'private' }) },
    host: { widget: JSON.stringify({ type: 'confirm', accessRequestId: 'request' }) },
    form: { widget: JSON.stringify({ type: 'form' }) }, app: { widget: JSON.stringify({ type: 'app' }) },
    choice: { widget: JSON.stringify({ type: 'choice' }) }, review: { widget: JSON.stringify({ type: 'review' }) },
    timer: { widget: JSON.stringify({ type: 'timer', repeat: 'bad' }), at: f.clock.now() },
  })) {
    const task = f.plain('Excluded ' + label);
    f.db.run(`UPDATE tasks SET ${Object.keys(fields).map(key => '"' + key + '" = ?').join(', ')} WHERE id = ?`, [...Object.values(fields), task.id]);
  }
  const rows = await list(f.pc);
  assert.deepEqual(rows.map(row => row.title).sort(), [plain.title, confirm.title]);
  for (const row of rows) {
    assert.deepEqual(Object.keys(row).sort(), ['clientId', 'id', 'occurrence', 'rev', 'title']);
    assert.equal(row.occurrence, null);
  }
  assert.equal((await f.pc.request('todos.personal', { personId: 'per_else' })).error?.code, 'bad_request');
  const tick = command(rows.find(row => row.id === confirm.id)!);
  assert.deepEqual(await f.pc.call('todos.tick', tick), { ...tick, confirmed: true });
  assert.deepEqual(f.tasks.get(confirm.id)?.result?.answer, { done: true });
});

test('no supplied principal, answer, stale revision, assignment change or unrelated completion is accepted', async t => {
  const f = ownerFixture(t);
  const item = f.plain('Sort stamps');
  const tick = command((await list(f.pc))[0]);
  const conflict = async (input: unknown) => assert.equal((await f.pc.request('todos.tick', input)).error?.code, 'conflict');
  for (const extra of [{ personId: 'human' }, { answer: { done: true } }, { status: 'dropped' }, { rev: undefined }, { occurrence: undefined }]) {
    assert.equal((await f.pc.request('todos.tick', { ...tick, ...extra })).error?.code, 'bad_request');
  }
  for (const extra of [{ rev: 1 }, { id: 'another' }, { occurrence: 0 }, { clientId: 'another' }]) await conflict({ ...tick, ...extra });
  f.db.run('UPDATE tasks SET assignee_id = ? WHERE id = ?', ['per_else', item.id]);
  await conflict(tick);
  f.db.run('UPDATE tasks SET assignee_id = NULL WHERE id = ?', [item.id]);
  f.tasks.update(item.id, { title: 'Changed' }, 'human');
  await conflict(tick);
  const next = command((await list(f.pc))[0]);
  f.tasks.finish(item.id, { status: 'done', summary: 'Elsewhere' }, 'human');
  await conflict(next);
});

test('a repeating tick with a lost reply advances once, posts one receipt and keeps the original condition', async t => {
  const f = ownerFixture(t);
  f.org.add(agent('ag_kite', 'Kite'));
  const chat = f.chats.create({ agentIds: ['ag_kite'], createdBy: 'human' });
  const anchor = f.chats.send({ conversationId: chat.id, authorKind: 'agent', authorId: 'ag_kite', body: 'Fold paper', silent: true });
  const timer = f.tasks.create({ title: 'Fold paper', assigneeKind: 'human', createdBy: 'ag_kite', conversationId: chat.id,
    widget: { type: 'timer', label: 'Fold paper', at: new Date(f.clock.now()).toISOString(), repeat: 'daily' } }, { anchor });
  const tick = command((await list(f.pc))[0]);
  assert.equal(tick.occurrence, 0);
  const saves = t.mock.method(f.tasks.repo, 'save');
  const receipts = () => f.chats.messages(chat.id).filter(m => m.kind === 'answer');
  await f.pc.call('todos.tick', tick); // discard the first successful response
  assert.deepEqual(await f.pc.call('todos.tick', tick), { ...tick, confirmed: true });
  assert.equal(saves.mock.callCount(), 1);
  assert.equal(saves.mock.calls[0].arguments[1], timer.rev);
  assert.equal(receipts().length, 1);
  const next = f.tasks.get(timer.id)!;
  assert.equal(next.ledger.doneCount, 1);
  assert.equal(next.status, 'open');
  assert.ok(next.at! > f.clock.now());
  assert.deepEqual(await list(f.pc), []);
  f.clock.set(next.at!);
  const retry = command((await list(f.pc))[0]);
  assert.equal(retry.occurrence, 1);
  assert.notEqual(retry.clientId, tick.clientId);
  assert.equal((await f.pc.request('todos.tick', tick)).error?.code, 'conflict');
  f.db.run("UPDATE tasks SET ledger = json_set(ledger, '$.doneCount', 2) WHERE id = ?", [timer.id]);
  assert.equal((await f.pc.request('todos.tick', retry)).error?.code, 'conflict');
  assert.equal(saves.mock.callCount(), 1);
  assert.equal(receipts().length, 1);
});

test('a matching renderer scope on an ordinary attachment is not the Electron port', async t => {
  const f = ownerFixture(t);
  f.plain('Cut a star');
  const tick = command((await list(f.pc))[0]);
  const copy = new TestClient(f.server, renderer);
  assert.deepEqual(await methods(copy), []);
  await denied(copy, tick);
});

test('legacy links with missing, malformed or ambiguous roles never admit a local founder lookalike', async t => {
  const f = ownerFixture(t);
  const item = f.plain('Cut a star');
  const tick = command((await list(f.pc))[0]);
  f.repo.upsert({ ...f.local, id: 'dev_link', fingerprint: 'link', publicKey: 'link', n: undefined, self: false });
  for (const allow of ['{}', '{', 'null', '[]', '{"joinedAs":"unknown"}', '{"joinedAs":"employee","joinedAs":"ceo"}', '{"personId":"per_x","joinedAs":"ceo"}']) {
    f.db.run('UPDATE devices SET allow = ? WHERE id = ?', [allow, 'dev_link']);
    assert.deepEqual(await methods(f.pc), [], allow);
    await denied(f.pc, tick);
  }
  f.db.run("UPDATE devices SET allow = '{}', status = 'revoked', revoked_at = 1, n = NULL, user_n = NULL WHERE id = 'dev_link'");
  await denied(f.pc, tick);
  assert.equal(f.tasks.repo.get(item.id)?.rev, item.rev);
});

test('a current standalone offer cannot become a step or expose its quest and siblings', async t => {
  const f = ownerFixture(t);
  const quest = f.tasks.create({ kind: 'quest', title: 'Private quest', createdBy: 'human', assigneeKind: 'human' });
  const sibling = f.plain('Private sibling');
  const item = f.plain('Make a star');
  f.db.run("UPDATE tasks SET assignee_id = 'per_else', ledger = ? WHERE id IN (?, ?)",
    [JSON.stringify({ checklist: [{ text: 'Hidden item' }] }), quest.id, sibling.id]);
  f.db.run('UPDATE tasks SET parent_id = ? WHERE id = ?', [quest.id, sibling.id]);
  const tick = command((await list(f.pc))[0]);
  f.db.run('UPDATE tasks SET parent_id = ? WHERE id = ?', [quest.id, item.id]);
  const reads = t.mock.method(f.tasks.repo, 'get');
  const children = t.mock.method(f.tasks.repo, 'childrenOf');
  f.events.length = 0;
  const response = await f.pc.request('todos.tick', tick);
  assert.deepEqual(reads.mock.calls.map(call => call.arguments[0]), []);
  assert.equal(children.mock.callCount(), 0);
  assert.equal(response.error?.code, 'conflict');
  assert.deepEqual(await list(f.pc), []);
  assert.deepEqual(f.of('task.upserted'), []);
  assert.equal(f.tasks.repo.get(item.id)?.status, 'open');
});

test('even without a revision bump the offered title, action and due instant stay bound', async t => {
  const f = ownerFixture(t);
  const item = f.plain('Make a star');
  const tick = command((await list(f.pc))[0]);
  for (const [title, widget, at] of [['Another action', null, null], [item.title, '{"type":"confirm","instructions":"Other"}', null], [item.title, null, f.clock.now()]]) {
    f.db.run('UPDATE tasks SET title = ?, widget = ?, "at" = ? WHERE id = ?', [title, widget, at, item.id]);
    assert.equal((await f.pc.request('todos.tick', tick)).error?.code, 'conflict');
  }
  assert.equal(f.tasks.repo.get(item.id)?.status, 'open');
});

for (const mode of ['plain', 'confirm', 'repeat', 'unanchored'] as const) {
  test('a failed outer COMMIT publishes nothing and the same tick succeeds once for ' + mode, async t => {
    const f = ownerFixture(t);
    f.org.add(agent('ag_kite', 'Kite'));
    const chat = f.chats.create({ agentIds: ['ag_kite'], createdBy: 'human' });
    const anchor = f.chats.send({ conversationId: chat.id, authorKind: 'agent', authorId: 'ag_kite', body: 'Fold paper', silent: true });
    const item = mode === 'plain' ? f.plain('Fold paper') : f.tasks.create({
      title: 'Fold paper', assigneeKind: 'human', createdBy: 'ag_kite', conversationId: chat.id,
      widget: mode !== 'repeat' ? { type: 'confirm', instructions: 'Fold paper' }
        : { type: 'timer', label: 'Fold paper', at: new Date(f.clock.now()).toISOString(), repeat: 'daily' },
    }, mode === 'unanchored' ? {} : { anchor });
    const tick = command((await list(f.pc))[0]);
    const published: string[] = [];
    f.bus.onAny(event => published.push(event + (f.db.raw.isTransaction ? ' before commit' : '')));
    const wake = t.mock.method(f.wakes, 'wake');
    const cancel = t.mock.method(f.wakes, 'cancelTask');
    const send = t.mock.method(f.chats, 'send');
    const exec = f.db.raw.exec.bind(f.db.raw);
    let fail = true;
    const commit = t.mock.method(f.db.raw, 'exec', (sql: string) => {
      if (sql === 'COMMIT' && fail) { fail = false; throw new Error('invented commit failure'); }
      return exec(sql);
    });
    const failed = await f.pc.request('todos.tick', tick);
    commit.mock.restore();
    assert.equal(fail, false);
    assert.ok(failed.error);
    assert.equal(f.db.raw.isTransaction, false);
    assert.equal(f.tasks.repo.get(item.id)?.rev, item.rev);
    assert.equal(published.length, 0);
    assert.deepEqual([wake, cancel, send].map(spy => spy.mock.callCount()), [0, 0, 0]);
    assert.deepEqual(await f.pc.call('todos.tick', tick), { ...tick, confirmed: true });
    const count = published.length;
    assert.deepEqual(await f.pc.call('todos.tick', tick), { ...tick, confirmed: true });
    assert.equal(published.length, count);
    assert.equal(published.filter(name => name === 'task.upserted').length, 1);
    assert.equal(published.some(name => name.endsWith(' before commit')), false);
    assert.equal(f.tasks.repo.get(item.id)?.rev, item.rev + 1);
    const room = mode === 'unanchored' ? item.id : chat.id;
    assert.equal(f.chats.messages(room).filter(m => m.kind === 'answer').length, mode === 'plain' ? 0 : 1);
    assert.equal(wake.mock.callCount(), mode === 'plain' ? 0 : 1);
  });
}

test('startup must already have the matching local owner before self and person repair', async t => {
  const f = ownerFixture(t);
  f.plain('Cut a star');
  const tick = command((await list(f.pc))[0]);
  const stored = storedOwnerPc(f.db);
  assert.ok(stored);
  assert.equal(bootOwnerPc(stored, { ...f.identity, publicKey: Buffer.alloc(32, 8) }), undefined);
  assert.equal(bootOwnerPc(stored, { ...f.identity, deviceId: 'dev_other' }), undefined);
  assert.equal(bootOwnerPc(stored, { ...f.identity, fingerprint: 'different' }), undefined);
  for (const client of [f.electron('main', f.ownerPc), f.electron('desktop')]) {
    assert.deepEqual(await methods(client), []);
    await denied(client, tick);
  }
  for (const sql of [
    "UPDATE devices SET allow = '{'", "UPDATE devices SET allow = json_object('joinedAs','employee')",
    "UPDATE devices SET fingerprint = 'changed'", "UPDATE devices SET public_key = 'changed'",
    'UPDATE devices SET paired_at = 1', 'UPDATE devices SET comm_only = 1',
    'UPDATE devices SET n = NULL', 'UPDATE devices SET user_n = NULL', 'UPDATE devices SET added_by = 2',
    "UPDATE users SET facts = '{' WHERE ref = 'human'", "UPDATE users SET kind = 'other' WHERE ref = 'human'",
    "DELETE FROM people WHERE id = 'human'", "UPDATE people SET scopes = json_object('role','member') WHERE id = 'human'",
    "INSERT INTO kv (ns,key,value,updated_at) VALUES ('company.employer','facts','{',0)",
  ]) {
    f.db.exec('SAVEPOINT incomplete');
    f.db.exec(sql);
    const before = bootOwnerPc(storedOwnerPc(f.db), f.identity);
    assert.equal(before, undefined, sql);
    assert.deepEqual(await methods(f.pc), [], sql);
    await denied(f.pc, tick);
    f.db.exec('ROLLBACK TO incomplete; RELEASE incomplete');
    const repaired = f.electron('desktop', before);
    await denied(repaired, tick);
    repaired.detach();
  }
  assert.deepEqual(await methods(f.pc), ['todos.personal', 'todos.tick']);
});

test('foreign children, task rooms and waiting tasks cannot pull a second task into a tick', async t => {
  const f = ownerFixture(t);
  const own = f.plain('Standalone');
  const other = f.plain('Private');
  f.db.run("UPDATE tasks SET assignee_id = 'per_else', ledger = ? WHERE id = ?",
    [JSON.stringify({ checklist: [{ text: 'Never load this' }] }), other.id]);
  f.chats.create({ id: other.id, agentIds: [], createdBy: 'human' });
  const clean = f.plain('Independent');
  const reads = t.mock.method(f.tasks.repo, 'get');
  const groups = t.mock.method(f.tasks.repo, 'childrenOf');
  const many = t.mock.method(f.tasks.repo, 'list');
  const waiting = JSON.stringify({ on: 'task', ids: [own.id], why: 'Private' });
  for (const [sql, params] of [
    ['UPDATE tasks SET parent_id = ? WHERE id = ?', [own.id, other.id]],
    ['UPDATE tasks SET conversation_id = ? WHERE id = ?', [other.id, own.id]],
    ['UPDATE tasks SET depends_on = ? WHERE id = ?', [JSON.stringify([own.id]), other.id]],
    ["UPDATE tasks SET status = 'waiting', waiting_on = ? WHERE id = ?", [waiting, other.id]],
    ['UPDATE tasks SET ledger = ? WHERE id = ?', [JSON.stringify({ item: { of: other.id, id: 'item' } }), own.id]],
  ] as const) {
    const row = (await list(f.pc)).find(task => task.id === own.id)!;
    f.db.run(sql, [...params]);
    assert.equal((await f.pc.request('todos.tick', command(row))).error?.code, 'conflict');
    assert.deepEqual((await list(f.pc)).map(task => task.id), [clean.id]);
    f.db.run('UPDATE tasks SET conversation_id = NULL, ledger = ? WHERE id = ?', [JSON.stringify(own.ledger), own.id]);
    f.db.run("UPDATE tasks SET parent_id = NULL, depends_on = '[]', status = 'open', waiting_on = NULL WHERE id = ?", [other.id]);
  }
  assert.equal(reads.mock.callCount(), 0);
  assert.equal(groups.mock.callCount(), 0);
  const tick = command((await list(f.pc)).find(task => task.id === clean.id)!);
  f.events.length = 0;
  assert.deepEqual(await f.pc.call('todos.tick', tick), { ...tick, confirmed: true });
  assert.equal(many.mock.callCount(), 0);
  assert.ok(reads.mock.calls.every(call => call.arguments[0] === clean.id));
  assert.ok(groups.mock.calls.every(call => call.result?.size === 0));
  assert.deepEqual(f.of('task.upserted').map(task => task.id), [clean.id]);
  assert.ok(!JSON.stringify(f.events).includes('Never load this'));
});

test('numbered owner and member phone scopes retain ordinary sessions only', async t => {
  const f = ownerFixture(t);
  const item = f.plain('Cut a star');
  const tick = command((await list(f.pc))[0]);
  const person = f.services.people!.save({ name: 'Paper', role: 'member' });
  f.db.run("UPDATE people SET status = 'active' WHERE id = ?", [person.id]);
  const member = f.numbers.userOf(person.id)!;
  for (const [user, kind] of [[f.local.user!, 'device'], [member.n, 'person']] as const) {
    const id = 'dev_phone_' + user;
    f.repo.upsert({ ...f.local, kind: 'phone', role: 'client', id, fingerprint: id, publicKey: id, n: undefined, user, self: false });
    const scope = phoneScope({ db: f.db, numbers: () => f.numbers }, id);
    assert.ok(scope);
    assert.equal(scope.kind, kind);
    const phone = new TestClient(f.server, scope);
    const info = await phone.call<SessionInfo>('session.info');
    assert.equal(info.kind, kind);
    assert.ok(info.allowedMethods.includes('tasks.list'));
    assert.deepEqual(await methods(phone), []);
    await denied(phone, tick);
  }
  assert.deepEqual(await methods(f.pc), []);
  await denied(f.pc, tick);
  assert.equal(f.tasks.repo.get(item.id)?.rev, item.rev);
});

test('a savepoint is not a commit and cannot confirm the personal tick', async t => {
  const f = ownerFixture(t);
  const item = f.plain('Cut a star');
  const tick = command((await list(f.pc))[0]);
  f.events.length = 0;
  f.db.exec('BEGIN');
  try {
    assert.equal((await f.pc.request('todos.tick', tick)).error?.code, 'conflict');
    assert.equal(f.tasks.repo.get(item.id)?.rev, item.rev);
    assert.deepEqual(f.of('task.upserted'), []);
  } finally { f.db.exec('ROLLBACK'); }
  assert.deepEqual(await f.pc.call('todos.tick', tick), { ...tick, confirmed: true });
  assert.equal(f.of('task.upserted').length, 1);
});
