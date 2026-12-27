// The pair link names the company (shared/company/codes.ts codeLink, remote/find.ts): only that company's devices are asked,
// found on this network or by the meeting server, and only its answer is taken; this device shows the four digits to type there at once.
// Two companies with one number (same-number.ts), so the digits alone never tell which one is meant.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptOn, World, linkedIds, settle, type Dev } from './rig.ts';
import { KEYS, NUMBER, addOf, keyOf } from './same-number.ts';
import { codeLink, readInvite } from '../../../src/shared/company/index.ts';
import { b64url } from '../../../src/shared/bytes.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { findCode, type Found } from '../../../src/runtime/remote/find.ts';
import { SEVERAL_COMPANIES, type FindBy } from '../../../src/runtime/devices/rendezvous/relay-shapes.ts';

/** One device of each company and a new one; `asked`: the addresses the new one sent something to. */
async function two() {
  const world = new World();
  const devs = [await addOf(world, 0, 'Alpha', 'http://10.0.0.1:47812'), await addOf(world, 1, 'Beta', 'http://10.0.0.2:47812')] as const;
  const fresh = await world.add('Gamma', 'http://10.0.0.3:47812', { setUp: false });
  await settle();
  assert.deepEqual(devs.map((dev) => dev.company.ids().companyId), [NUMBER, NUMBER], 'one number for both');
  const asked: string[] = [];
  fresh.via = async (address, body) => { asked.push(address); return world.post(fresh, address, body); };
  return { world, devs, fresh, asked };
}

const failure = (code: string, message?: string | RegExp) => (error: unknown) => {
  assert.ok(error instanceof WorkforceError, String(error));
  assert.equal(error.code, code, error.message);
  if (typeof message === 'string') assert.equal(error.message, message);
  else if (message) assert.match(error.message, message);
  return true;
};
const waiting = (dev: Dev) => dev.remote.state().incoming.length;

for (const at of [0, 1] as const) {
  test(`a link that names company ${at + 1}: its device is asked and takes the code, the other company's device hears nothing`, async () => {
    const { devs, fresh, asked } = await two();
    const named = devs[at];
    const other = devs[1 - at]!;
    const out = await fresh.remote.connect({ code: codeLink(NUMBER, KEYS[at]), name: 'Jamie' });
    await settle();
    assert.deepEqual([out.deviceId, out.check], [named.identity.deviceId, undefined], 'nothing to type');
    assert.match(out.code, /^\d{4}$/, 'the four digits to type there');
    assert.deepEqual([other.shown.length, waiting(other)], [0, 0]);

    await acceptOn(named, named.shown[0]!.id);
    await settle(20);
    assert.equal(fresh.remote.state().outgoing?.status, 'accepted', fresh.remote.state().outgoing?.reason);
    assert.equal(fresh.company.keys.pub(), KEYS[at]);
    assert.deepEqual([linkedIds(fresh), linkedIds(other)], [[named.identity.deviceId], []]);
    assert.deepEqual([...new Set(asked)], [named.address], 'not one message went to the other one');
  });
}

test('a link whose company has no device online finds nobody, whoever else has its number', async () => {
  const { devs, fresh, asked } = await two();
  devs[0].off = true;
  await assert.rejects(fresh.remote.connect({ code: codeLink(NUMBER, KEYS[0]) }), failure('not_found'));
  await assert.rejects(fresh.remote.find(NUMBER, { company: KEYS[0] }), failure('not_found'), 'nor does the look before it');
  await fresh.remote.find(NUMBER, { company: KEYS[1] });
  assert.deepEqual([asked, waiting(devs[1]), fresh.remote.state().outgoing], [[], 0, undefined]);
});

test('the meeting server\'s answer is read the same way: the company goes along, and a device of another one is left out', async () => {
  const { devs, fresh } = await two();
  const answers = devs.map((dev) => dev.hello!() as Found);
  const sent: Array<FindBy | undefined> = [];
  const search = (list: Found[], by: FindBy) => findCode({
    self: fresh.identity.deviceId, meeting: async (_code, _signal, given) => { sent.push(given); return list; },
  }, NUMBER, by);
  for (const at of [0, 1] as const) {
    assert.deepEqual((await search(answers, { company: KEYS[at]! })).map((found) => found.deviceId), [devs[at].identity.deviceId]);
  }
  await assert.rejects(search([answers[1]!], { company: KEYS[0]! }), failure('not_found'));
  assert.deepEqual(sent, [{ company: KEYS[0] }, { company: KEYS[1] }, { company: KEYS[0] }]);
  await assert.rejects(search(answers, {}), failure('conflict', SEVERAL_COMPANIES), 'the digits alone: no pick');
  assert.deepEqual((await search([answers[1]!], {})).map((found) => found.deviceId), [devs[1].identity.deviceId], 'one company: found by its digits');
});

test('the meeting server hears what the code holds: a join code its bind, a link its company, typed digits only themselves', async () => {
  const world = new World();
  const at = await addOf(world, 0, 'Alpha', 'http://10.0.0.1:47812');
  const answer = at.hello!() as Found;
  const { code: invite } = await at.remote.invite({});
  const bind = b64url(readInvite(invite).bind);
  const cases: Array<[string, FindBy]> = [[invite, { bind }], [codeLink(NUMBER, KEYS[0]), { company: KEYS[0]! }], [NUMBER, {}]];
  for (const [n, [code, by]] of cases.entries()) {
    const sent: unknown[] = [];
    const fresh = await world.add(`New ${n}`, `http://10.0.1.${n}:47812`, { setUp: false, meeting: async (digits, _signal, given) => { sent.push([digits, given]); return [answer]; } });
    at.hello = undefined; // in another network
    const out = await fresh.remote.connect({ code, name: 'Jamie' });
    assert.deepEqual([sent, out.deviceId], [[[NUMBER, by]], at.identity.deviceId]);
    await settle();
    fresh.remote.cancel();
    await settle(); // its goodbye reaches the other device first
    fresh.off = true; // the join code made it a device of the company: it would answer the next one on this network
    await settle();
  }

  const asked: string[] = [];
  const fresh = await world.add('Last', 'http://10.0.1.9:47812', { setUp: false, meeting: async () => { throw new WorkforceError('conflict', SEVERAL_COMPANIES); } });
  fresh.via = async (address, body) => { asked.push(address); return world.post(fresh, address, body); };
  at.hello = undefined;
  await assert.rejects(fresh.remote.connect({ code: NUMBER }), failure('conflict', SEVERAL_COMPANIES), 'its words when several companies have the digits');
  assert.deepEqual([asked, waiting(at), fresh.company.keys.pub()], [[], 0, undefined]);
});

test('digits that fit devices of two companies on this network ask neither', async () => {
  const { devs, fresh, asked } = await two();
  await assert.rejects(fresh.remote.connect({ code: NUMBER }), failure('conflict', SEVERAL_COMPANIES));
  assert.deepEqual([asked, ...devs.map(waiting)], [[], 0, 0]);
});

test('an answer of another company than the one asked is not taken', async () => {
  const { devs, fresh } = await two();
  await fresh.remote.connect({ code: codeLink(NUMBER, KEYS[0]), name: 'Jamie' });
  await settle();
  await devs[0].company.keys.take(keyOf(1), true); // the device that accepts holds the other key by then
  await settle();
  await acceptOn(devs[0], devs[0].shown[0]!.id);
  await settle(20);
  const out = fresh.remote.state().outgoing!;
  assert.equal(out.status, 'failed');
  assert.match(out.reason!, /of another company than the one asked/);
  assert.deepEqual([fresh.company.keys.pub(), linkedIds(fresh)], [undefined, []], 'nothing of it is kept');
});
