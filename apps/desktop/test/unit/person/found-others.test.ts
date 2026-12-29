// Two own devices with no server of ours and no common network (29.12.2026): the public relays bring them together, as they do for
// the PCs of a company. The relays are those of find-net.ts on real time, a connection is one of ways-rig.ts.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { AppFinder } from '../../../src/runtime/devices/finding.ts';
import { Air as Connections } from '../devices/ways-rig.ts';
import { silentLog } from '../devices/fakes.ts';
import { comesIn, press, until, type Home } from './homes.ts';
import { Air as Relays } from './joining-air.ts';
import { firstHome, newcomer, online } from './joining-homes.ts';

function world(t: TestContext) {
  const { net } = new Relays(t), air = new Connections();
  /** What a device needs for the relays; `on.is` is the switch in its settings. */
  const far = (name: string, on = { is: true }) => {
    const finding = new AppFinder({ on: () => on.is, open: () => net.finder(name), log: silentLog });
    t.after(() => finding.stop());
    return { finding, relays: { rtc: air.rtc(name) }, on };
  };
  return { net, air, far };
}
const linkOf = async (one: Home, name: string) => (await one.get()).devices.find((device) => device.name === name || (!device.name && !device.here))?.link;
const away = (one: Home) => until('no line stands', async () => !(await one.get()).devices.some((device) => device.online));

async function two(t: TestContext) {
  const { net, air, far } = world(t);
  const pc = far('Home PC'), notebook = far('Notebook');
  const older = await firstHome(t, 'Home PC', undefined, pc);
  const newer = await newcomer(t, 'Notebook', undefined, notebook);
  await comesIn(newer, older);
  return { net, air, far, older, newer, pc, notebook };
}

test('two own devices without our server get a line over the public relays, again after a restart and when a line breaks', async (t) => {
  const { air, older, newer } = await two(t);
  await online(older, 'Notebook');
  await online(newer, 'Home PC');
  await newer.restart();
  await online(newer, 'Home PC');
  await online(older, 'Notebook');
  const before = air.opened.length;
  for (const one of air.opened) one.cut();
  await until('a new connection', () => air.opened.length > before);
  await online(older, 'Notebook');
  await online(newer, 'Home PC');
});

test('a removed device hears of it on its line and gets none afterwards', async (t) => {
  const { air, older, newer } = await two(t);
  await online(older, 'Notebook');
  await online(newer, 'Home PC');
  const { key } = (await older.get()).devices.find((device) => !device.here)!;
  await older.service.remove({ key, asked: [], mine: [] }, press());
  await until('it knows that it is out', async () => (await newer.get()).is === 'out');
  const before = air.opened.length;
  await newer.restart();
  await older.restart();
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  assert.equal(air.opened.length, before, 'no connection is tried any more');
  assert.equal((await older.get()).devices.length, 1);
});

test('the screen hears why there is no line: still trying, off, or two networks that let nothing through', async (t) => {
  const { air, older, newer } = await two(t);
  await online(older, 'Notebook');
  await online(newer, 'Home PC');
  newer.stop();
  await away(older);
  assert.equal(await linkOf(older, 'Notebook'), 'connecting');
  await until('it is silent', async () => await linkOf(older, 'Notebook') === 'silent', 12_000);
  air.blocked = true;
  await newer.restart();
  await until('the networks block', async () => await linkOf(older, 'Notebook') === 'network', 25_000);
});

test('finding switched off: this way is off, and nothing is said about a device', async (t) => {
  const { air, older, newer, notebook } = await two(t);
  await online(older, 'Notebook');
  notebook.on.is = false;
  notebook.finding.look();
  const before = air.opened.length;
  for (const one of air.opened) one.cut();
  await away(newer);
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  assert.equal(air.opened.length, before);
  assert.equal(await linkOf(newer, 'Home PC'), undefined);
  notebook.on.is = true;
  notebook.finding.look();
  await online(newer, 'Home PC');
});

test('a device that another one let in shows its rows at the door of one that never heard of it', async (t) => {
  const { far, older, newer } = await two(t);
  await online(older, 'Notebook');
  await online(newer, 'Home PC');
  newer.stop(); // it hears nothing of the third
  const third = await newcomer(t, 'Laptop', undefined, far('Laptop'));
  await comesIn(third, older);
  await online(third, 'Home PC');
  older.stop(); // and nobody can tell it
  await newer.restart();
  // It asks at the door after 0, 4, 12 and 30 s, so how soon depends on when it last did.
  await until('Laptop is online', async () => (await newer.get()).devices.some((device) => device.name === 'Laptop' && device.online), 40_000);
  await online(third, 'Notebook');
});
