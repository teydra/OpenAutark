// Whole devices against the real server code: a number is taken, lists go from one to the other, one is removed and hears it,
// and a stranger who knows the number gets nothing.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fingerprintOf, fromB64url } from '../../../src/runtime/devices/keys.ts';
import { isPersonNumber } from '../../../src/shared/person/index.ts';
import { comesIn, home, until, type Home, press } from './homes.ts';
import { meetingServer, stranger } from './meeting-server.ts';

const number = (one: Home) => until('a number', async () => (await one.get()).number);
const sees = (one: Home, names: string[]) => until(`${one.pc.dir} sees ${names.join()}`, async () => {
  const { devices } = await one.get();
  return JSON.stringify(devices.filter((device) => device.left === undefined).map(({ name }) => name).sort()) === JSON.stringify([...names].sort()) && devices;
});

test('a device that is alone takes its number and shows it; the server hears of it as well', async (t) => {
  const at = await meetingServer(t);
  const office = await home(t, 'Office', at);
  await office.service.start();
  const mine = await number(office);
  assert.ok(isPersonNumber(mine));
  await until('the server has it', () => at.records.get(mine)?.state === 'set up');
  const { is, devices } = await office.get();
  assert.equal(is, 'in');
  assert.deepEqual(devices.map(({ name, here }) => [name, here]), [['Office', true]]);
  assert.ok(office.events > 0);
});

test('three devices of one person: names and lists go round, a removed one hears it, a stranger with the number gets nothing', async (t) => {
  const at = await meetingServer(t);
  const office = await home(t, 'Office', at);
  await office.service.start();
  const mine = await number(office);
  const laptop = await home(t, 'Laptop', at);
  const kitchen = await home(t, 'Kitchen', at);
  await comesIn(laptop, office);
  await sees(laptop, ['Office', 'Laptop']);
  assert.equal(await number(laptop), mine);
  await comesIn(kitchen, laptop); // through the second one: the first hears it from there
  for (const one of [office, laptop, kitchen]) await sees(one, ['Office', 'Laptop', 'Kitchen']);
  assert.deepEqual((await office.get()).news.filter(({ what }) => what === 'added').map(({ device, by }) => [device, by]).sort(), [['Kitchen', 'Laptop'], ['Laptop', 'Office']]);

  const other = await stranger(t, at.url);
  const found = await other.ask({ t: 'find', id: mine });
  assert.ok((found.entries as unknown[] | undefined)?.length);
  assert.doesNotMatch(JSON.stringify(found), /Office|Laptop|Kitchen|company/);
  const opened = await other.ask({ t: 'open', to: fingerprintOf(fromB64url(kitchen.pc.me)), e: 'x', es: 'y' });
  assert.equal(opened.t, 'error');

  const key = kitchen.pc.me;
  assert.deepEqual(office.service.falls(key), []);
  assert.deepEqual(await office.service.remove({ key, asked: [], mine: [] }, press('Sarah')), { ok: true });
  await until('the removed one hears it', async () => (await kitchen.get()).is === 'out');
  const out = await kitchen.get();
  assert.equal(out.outBy, 'Office');
  assert.equal(out.number, undefined);
  await sees(laptop, ['Office', 'Laptop']);
  await until('the agent is named on the other device', async () => (await laptop.get()).news.some(({ what, device, by, agent }) => what === 'removed' && device === 'Kitchen' && by === 'Office' && agent === 'Sarah'));
  await until('the laptop knows', async () => (await office.get()).devices.every(({ behind }) => !behind));
  assert.equal(kitchen.pc.store.look().list!.some((entry) => entry.t === 'remove'), true);
  for (const { lines } of [office, laptop, kitchen]) for (const line of lines) assert.ok(!line.includes(mine) && !line.includes(key), `a number or key in the log: ${line}`);
  assert.ok(!at.lines.some((line) => line.includes(mine)));
});
