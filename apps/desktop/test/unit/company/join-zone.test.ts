// The person's time zone with a PC that joins (remote/accept.ts, remote/grant.ts): a further PC of the same person gets it
// with the answer that lets it in; another person's PC gets none.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settle, World, type Dev } from './rig.ts';

async function join(code: (a: Dev) => string, timezone: (() => string | undefined) | undefined, name?: string) {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812', timezone ? { timezone } : {});
  const got: unknown[][] = [];
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false, joinedCompany: (...args) => { got.push(args); } });
  a.company.ids(); // worked out from the first time they are asked for
  await settle();
  await world.ask(b, code(a), name);
  await a.remote.decide(a.remote.state().incoming[0]!.id, true);
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted');
  return got;
}

test('a further PC of my person gets their time zone with the answer that lets it in', async () => {
  assert.deepEqual(await join((a) => a.company.ids().myId!, () => 'Europe/Vienna'), [['Alpha Co', undefined, 'Europe/Vienna']]);
});

test('a new person\'s PC gets nobody else\'s time zone; none known, or an older PC that accepts, hands none over', async () => {
  assert.deepEqual(await join((a) => a.company.ids().companyId!, () => 'Europe/Vienna', 'Bea'), [['Alpha Co', 'Bea', undefined]]);
  assert.deepEqual(await join((a) => a.company.ids().myId!, () => undefined), [['Alpha Co', undefined, undefined]]);
  assert.deepEqual(await join((a) => a.company.ids().myId!, undefined), [['Alpha Co', undefined, undefined]]);
});
