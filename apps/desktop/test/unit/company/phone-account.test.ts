// The account a phone names with a Company ID (remote/requests.ts onReveal): it is there before anyone can accept, a new
// account never becomes someone who is in the company, and a name two people share decides nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { scopeOf } from '../../../src/runtime/remote/profile-phone.ts';
import { ask, type Body } from './phone.ts';
import { World, settle, type Dev } from './rig.ts';

const message = (reply: Body) => (reply.error as { message: string } | undefined)?.message ?? '';

async function desk(): Promise<Dev> {
  const dev = await new World({ realNumbers: true }).add('Desk', 'http://10.0.0.1:47812');
  await settle();
  return dev;
}

function addPerson(dev: Dev, id: string, name: string): number {
  dev.db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at) VALUES (?, ?, 'invited', '{}', 1, 1)`, [id, name]);
  giveUser(dev.db, id, 'human', 1);
  return dev.numbers.userOf(id)!.n;
}

test('the account is there when the request first shows; a new one becomes a new person', async () => {
  const dev = await desk();
  const phone = await ask(dev, { name: 'Isa', new: true });
  assert.equal(phone.second.named, true);
  assert.equal(dev.shown[0].proposedName, 'Isa', 'the very first view names it');
  dev.remote.decide(dev.shown[0].id, true);
  assert.equal((await phone.wait()).status, 'accepted');
  assert.equal(dev.numbers.users().filter((user) => user.name === 'Isa').length, 1);
});

test('a new account is refused when its name is taken – at once, after a rename, and when it was taken before Accept', async () => {
  const dev = await desk();
  addPerson(dev, 'per_ana', 'Ana');
  const taken = await ask(dev, { name: ' aNA ', new: true });
  assert.match(message(taken.second), /already in this company/);
  assert.deepEqual([dev.shown, dev.remote.state().incoming], [[], []], 'nothing shows');

  const phone = await ask(dev, { name: 'Isa', new: true });
  assert.match(message(await phone.rename('Ana')), /already in this company/);
  addPerson(dev, 'per_isa', 'Isa');
  assert.throws(() => dev.remote.decide(dev.shown[0].id, true), /already in this company/);
  dev.remote.decide(dev.shown[0].id, false);
  assert.equal((await phone.wait()).status, 'declined', 'declining still works');
});

test('an account already on the phone joins as the person of that name; a name two people share is refused', async () => {
  const dev = await desk();
  const ana = addPerson(dev, 'per_ana', 'Ana');
  const phone = await ask(dev, { name: 'Ana', new: false });
  dev.remote.decide(dev.shown[0].id, true);
  assert.equal((await phone.wait()).status, 'accepted');
  assert.equal(dev.numbers.devices().some((device) => device.kind === 'phone' && device.user === ana), true);
  addPerson(dev, 'per_ana2', 'ana');
  assert.match(message((await ask(dev, { name: 'Ana', new: false })).second), /More than one person/);
  assert.equal(dev.shown.length, 1);
});

test('a name without the session key\'s MAC ends the request; a phone from before names nobody', async () => {
  const dev = await desk();
  assert.match(message((await ask(dev, { name: 'Isa', new: true, mac: 'x' })).second), /Not your request/);
  assert.equal(dev.shown.length, 0);
  const before = await ask(dev);
  assert.equal('named' in before.second, false);
  assert.equal(dev.shown[0].proposedName, undefined);
});

test('a phone from before whose name is refused leaves no request behind; a free name still joins', async () => {
  const dev = await desk();
  addPerson(dev, 'per_ana', 'Ana');
  addPerson(dev, 'per_ana2', 'ana');
  const refused = await ask(dev);
  assert.equal(dev.remote.state().incoming.length, 1);
  assert.match(message(await refused.rename('Ana')), /More than one person/);
  assert.deepEqual(dev.remote.state().incoming, [], 'it gives up without a cancel');
  const free = await ask(dev);
  assert.equal((await free.rename('Isa')).ok, true);
  assert.equal(dev.remote.state().incoming[0].proposedName, 'Isa');
});

test('only a My ID Accept on this PC covers the account; a Company ID join never does', async () => {
  const dev = await desk();
  const own = await ask(dev, undefined, true);
  dev.remote.decide(dev.shown[0].id, true, { except: ['company-3'] });
  assert.equal((await own.wait()).status, 'accepted');
  assert.deepEqual(scopeOf(dev.db, own.pub), ['company-3']);
  const joined = await ask(dev, { name: 'Isa', new: true });
  dev.remote.decide(dev.shown[1].id, true, { except: [] });
  assert.equal((await joined.wait()).status, 'accepted');
  assert.equal(scopeOf(dev.db, joined.pub), undefined);
});
