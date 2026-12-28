// Through RemoteService and real company numbers, not a second implementation of how admission works.
import assert from 'node:assert/strict';
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Entries } from '../../../src/shared/person/index.ts';
import { signLoad, type Load } from '../../../src/runtime/person/companies/ask.ts';
import { finishTie, halfTie } from '../../../src/runtime/person/companies/ties.ts';
import { Tickets } from '../../../src/runtime/person/companies/tickets.ts';
import type { AtHome } from '../../../src/runtime/remote/give-load.ts';
import { setHolds } from '../../../src/runtime/company/rules.ts';
import { World } from './rig.ts';

const examples = JSON.parse(readFileSync(new URL('../../link-vectors/person-load-v1.json', import.meta.url), 'utf8'));
const signer = (key: string) => {
  const seed = Buffer.from(examples.keys[key].seed, 'hex');
  const priv = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  return (data: Uint8Array) => sign(null, data, priv);
};

async function asks(body: Load) {
  const world = new World({ realNumbers: true });
  const desk = await world.add('Desk', 'http://127.0.0.1:7011');
  const company = desk.company.keys.pub()!;
  const { person, holder, device, ref, n } = body;
  const signPerson = (bytes: Uint8Array) => signer('person')(bytes).toString('base64url');
  const half = halfTie({ publicKey: Buffer.from(device, 'base64url'), sign: signer('device') }, company, person, ref);
  const tie = finishTie(half, signPerson)!;
  const ask = signLoad({ ...body, company, tie }, signPerson);
  const list: Entries = [
    { t: 'open', root: 'test', key: holder, yes: '', sig: '' },
    { t: 'add', root: 'test', key: person, by: holder, join: '', yes: '', sig: '' },
  ];
  const state: { claim(): boolean; undo?: () => void } = { claim: () => false };
  const here: AtHome = {
    request: { ask, n, peer: person },
    read: () => ({ company, me: holder, list, claim: state.claim(), ties: [] }),
    undoIfRemoved: (row, remove) => {
      assert.equal(place()?.n, row.n);
      assert.equal(row.ref, ref);
      state.undo = remove;
      return 'test';
    },
  };
  const place = () => desk.numbers.deviceByKey(device);
  return { desk, here, state, place, device };
}

for (const { body } of examples.loads as { body: Load }[]) {
  test(body.kind + ': one place before the grant, the same place on retry, revoked before the write or removed afterwards', async () => {
    const { desk, here, state, place, device } = await asks(body);
    desk.findable = false;
    desk.off = true;
    const notNow = await desk.remote.handOver(here);
    assert.ok('reason' in notNow && notNow.reason === 'rights');
    desk.off = false;
    const noRoom = await desk.remote.handOver({ ...here, request: { ...here.request, full: true } });
    assert.ok('reason' in noRoom && noRoom.reason === 'accept' && noRoom.code, 'the ordinary join stays open');
    assert.ok(!place(), 'no place that nobody could remember');
    const stopped = desk.remote.handOver(here);
    state.claim = () => true; // acceptDevice awaits the open key
    assert.deepEqual(await stopped, { reason: 'claim' }, 'nothing is written, so it is a clear no');
    assert.ok(!place());
    state.claim = () => false;
    const first = await desk.remote.handOver(here);
    assert.ok('grant' in first && first.undo && state.undo);
    const again = await desk.remote.handOver(here);
    assert.ok('grant' in again && !again.undo);
    assert.equal(desk.numbers.devices().filter((d) => d.key === device).length, 1);
    state.undo();
    const removed = await desk.remote.handOver(here);
    assert.ok('reason' in removed && removed.reason === 'removed');
  });

  test(body.kind + ': revoked just after the write: it is taken back and says so, or nobody can say', async (t) => {
    const { desk, here, state, place } = await asks(body);
    state.claim = () => !!place();
    const stuck = t.mock.method(desk.company, 'remove', () => { throw new Error('database is locked'); });
    await assert.rejects(desk.remote.handOver(here), (error: { code?: string; message: string }) => error.code !== 'forbidden' && /ended after adding/.test(error.message));
    assert.ok(place() && place()!.removedAt === undefined, 'it stands');
    stuck.mock.restore();
    const other = await asks(body);
    other.state.claim = () => !!other.place();
    await assert.rejects(other.desk.remote.handOver(other.here), { code: 'forbidden', message: /ended after adding/ });
    assert.ok(other.place()?.removedAt !== undefined);
  });

  test(body.kind + ': the Company ID changes after the write, and the place can still be taken back, once', async () => {
    const { desk, here, state, place } = await asks(body);
    await desk.remote.handOver(here);
    await desk.company.newCompanyId();
    assert.equal(place()?.removedAt, undefined);
    state.undo!();
    const { removedAt } = place()!;
    assert.ok(removedAt !== undefined);
    desk.clock.advance(1000);
    state.undo!();
    assert.equal(place()!.removedAt, removedAt, 'asked twice, done once');
  });

  test(body.kind + ': another PC gives the number away meanwhile, and the place can still be taken back', async () => {
    const { desk, here, state, place } = await asks(body);
    await desk.remote.handOver(here);
    const { n } = place()!;
    desk.numbers.put({ list: 'devices', entry: { ...place()!, key: Buffer.alloc(32, 7).toString('base64url'), ref: 'other', name: 'Other' } });
    assert.deepEqual([desk.numbers.device(n)?.ref, place()!.n === n], ['other', false]);
    state.undo!();
    assert.ok(place()!.removedAt !== undefined);
    assert.equal(desk.numbers.device(n)?.removedAt, undefined, 'the other device stays');
  });

  test(body.kind + ': another PC gives the number of its user away meanwhile, and only the place of the same user is taken back', async () => {
    const { desk, here, state, place } = await asks(body);
    await desk.remote.handOver(here);
    const { user, ref } = place()!;
    desk.numbers.put({ list: 'users', entry: { ...desk.numbers.user(user)!, ref: 'per_other00000', name: 'Other', role: 'member' } });
    const moved = place()!.user;
    assert.deepEqual([desk.numbers.user(user)?.ref, moved === user], ['per_other00000', false]);
    desk.db.run('UPDATE devices SET user_n = ? WHERE id = ?', [user, ref!]);
    assert.throws(state.undo!, /place changed/, 'it belongs to somebody else now');
    desk.db.run('UPDATE devices SET user_n = ? WHERE id = ?', [99, ref!]);
    assert.throws(state.undo!, /place changed/, 'nobody knows whose it is');
    assert.equal(place()!.removedAt, undefined);
    desk.db.run('UPDATE devices SET user_n = ? WHERE id = ?', [moved, ref!]);
    state.undo!();
    assert.ok(place()!.removedAt !== undefined);
  });

  test(body.kind + ': taking it back never says that it is done while the device is in', async () => {
    const { desk, here, state, place } = await asks(body);
    await desk.remote.handOver(here);
    desk.db.run('CREATE TRIGGER stays BEFORE UPDATE OF revoked_at ON devices BEGIN SELECT RAISE(IGNORE); END');
    assert.throws(state.undo!, /still stands/);
    desk.db.run('DROP TRIGGER stays');
    desk.db.run('UPDATE devices SET added_at = added_at + 1 WHERE id = ?', [place()!.ref!]);
    assert.throws(state.undo!, /place changed/, 'somebody added it again: that is not this place');
    assert.equal(place()!.removedAt, undefined);
    desk.db.run('UPDATE devices SET added_at = added_at - 1 WHERE id = ?', [place()!.ref!]);
    state.undo!();
    assert.ok(place()!.removedAt !== undefined);
  });

  test(body.kind + ': the write fails: half a place is no clear no, and without any the asker may go on', async () => {
    const { desk, here, place, device } = await asks(body);
    const stored = () => desk.repo.list().some(({ publicKey }) => publicKey === device);
    desk.db.run("CREATE TRIGGER full BEFORE INSERT ON devices BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    assert.deepEqual(await desk.remote.handOver(here), { reason: 'busy' });
    assert.deepEqual([place(), stored()], [undefined, false]);
    desk.db.run('DROP TRIGGER full');
    desk.db.run("CREATE TRIGGER half BEFORE UPDATE OF n ON devices BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    await assert.rejects(desk.remote.handOver(here), (error: { code?: string }) => error.code !== 'forbidden');
    assert.deepEqual([place(), stored()], [undefined, true]);
  });

  test(body.kind + ': on hold here, a tap on another device neither lets it go nor gives it a second place', async () => {
    const { desk, here, place, device } = await asks(body);
    await desk.remote.handOver(here);
    setHolds(desk.numbers, new Map([[device, { ref: place()!.ref! }]]));
    await assert.rejects(desk.remote.handOver(here), { code: 'forbidden', message: /on hold/ });
    assert.ok(desk.numbers.held!(place()!), 'still on hold');
    setHolds(desk.numbers, new Map());
    const again = await desk.remote.handOver(here);
    assert.ok('grant' in again && !again.undo, 'the same place, once it is let go');
    const old = { ...place()!, n: 9, key: Buffer.alloc(32, 9).toString('base64url'), ref: 'earlier', name: 'Earlier' };
    const other = await asks(body);
    other.desk.numbers.put({ list: 'devices', entry: { ...old, user: other.desk.numbers.self()!.user } });
    setHolds(other.desk.numbers, new Map([[old.key, { ref: old.ref }]]));
    const tied = { ...other.here, read: () => ({ ...other.here.read()!, ties: [{ ...other.here.request.ask.tie, device: old.key, ref: old.ref }] }) };
    const second = await other.desk.remote.handOver(tied);
    assert.ok('reason' in second && second.reason === 'accept' && second.code, 'the ordinary join stays open');
    assert.ok(!other.place());
  });

  test(body.kind + ': a company that is closing writes nothing and says so', async () => {
    const { desk, here, place } = await asks(body);
    desk.remote.stop();
    assert.deepEqual(await desk.remote.handOver(here), { reason: 'gone' });
    assert.ok(!place());
  });
}

test('the ticket fits just this company, once, and only while wanted', () => {
  const one = new Tickets<number>();
  const { ticket, taken } = one.offer('company-2', 2, () => true);
  assert.equal(taken(), false);
  assert.throws(() => one.take(ticket, 'company-3'));
  assert.equal(taken(), false);
  assert.equal(one.take(ticket, 'company-2'), 2);
  assert.equal(taken(), true);
  assert.throws(() => one.take(ticket, 'company-2'));
  const gone = one.offer('company-2', 3, () => false);
  assert.throws(() => one.take(gone.ticket, 'company-2'));
  assert.equal(gone.taken(), false);
  const stale = one.keep('company-2', 4, () => true);
  one.clear();
  assert.throws(() => one.take(stale, 'company-2'));
});

test('a ticket to undo works until its time ends: also after a refusal, a wrong company, a failure or an answer that got lost', () => {
  const one = new Tickets<number>();
  const ran: number[] = [];
  let allowed = false;
  const ticket = one.keep('company-2', 5, () => allowed);
  const use = (folder = 'company-2') => one.use(ticket, folder, (value) => { ran.push(value); });
  assert.throws(() => use());
  allowed = true;
  assert.throws(() => use('company-3'));
  assert.throws(() => one.use(ticket, 'company-2', () => { throw new Error('busy'); }), /busy/);
  assert.deepEqual(ran, []);
  use();
  use();
  assert.deepEqual(ran, [5, 5]);
  one.forget(ticket);
  assert.throws(() => use());
});
