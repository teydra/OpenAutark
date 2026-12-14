// Owns: owner renderer admission and personal to-do invariants through the production RPC table.
// Never: real users, running the application or a live transport.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OwnerTodo } from '../../../src/shared/api/methods-owner-todos.ts';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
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
  const replacement = new TestClient(f.server, renderer);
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
