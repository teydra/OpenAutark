// devices.remove_mine (person/remove-tool.ts): an agent of this PC may remove one of the person's devices in Trust AI mode on
// the CEO's own PC, and nowhere else. It names devices, never keys, and asks what goes with one before it removes anything.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { MyIdDeps } from '../../../src/runtime/person/service.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';
import { first } from '../numbers/rig.ts';
import { shortId } from '../../../src/runtime/person/remove-tool.ts';
import { ONE, open, root, type Company, type Open } from './app.ts';
import { comesIn, home, press, until, type Home } from './homes.ts';
import { meetingServer, type Server } from './meeting-server.ts';

const forbidden = (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden';
const text = (result: ToolOutput): string => JSON.stringify(result);
/** The answer of the tool as the agent reads it. */
const says = (result: ToolOutput): { ok?: boolean; note?: string; devices?: { id: string; name: string }[]; alsoGoes?: { id: string; name: string }[]; removed?: string[] } =>
  JSON.parse(typeof result === 'string' ? result : (result as { content: string | { text: string }[] }).content instanceof Array ? (result as { content: { text: string }[] }).content[0]!.text : (result as unknown as { content: string }).content);

/** The office PC, a laptop it let in, and a kitchen PC the laptop let in; a company runs on the office PC. */
async function three(t: TestContext, how: Open = {}, at?: Server): Promise<{ office: Home; laptop: Home; kitchen: Home; app: Company; names(): Promise<string[]> }> {
  const [office, laptop, kitchen] = [await home(t, 'Office', at), await home(t, 'Laptop', at), await home(t, 'Kitchen', at)];
  await office.service.start();
  await comesIn(laptop, office);
  if (at) await until('the laptop has the office', async () => (await laptop.get()).devices.length === 2);
  await comesIn(kitchen, laptop);
  if (at) await until('the office hears of the kitchen', async () => (await office.get()).devices.every(({ name }) => name) && (await office.get()).devices.length === 3);
  const app = open(t, root(t), { ...how, service: office.service });
  return { office, laptop, kitchen, app, names: async () => (await office.get()).devices.map(({ name }) => name ?? '').sort() };
}

test('an agent of this PC removes one of the person\'s devices, and the others show who did it', async (t) => {
  const at = await meetingServer(t);
  const { laptop, kitchen, office, app, names } = await three(t, {}, at);
  const list = says(await app.tool({}));
  assert.deepEqual(list.devices!.map(({ name }) => name).sort(), ['Kitchen', 'Laptop', 'Office']);
  const answer = await app.tool({ device: 'Kitchen' });
  assert.deepEqual(says(answer).removed, ['Kitchen']);
  assert.deepEqual(await names(), ['Laptop', 'Office']);
  await until('the laptop shows the agent', async () => (await laptop.get()).news.some(({ what, device, by, agent }) => what === 'removed' && device === 'Kitchen' && by === 'Office' && agent === 'Ida'));
  await until('the kitchen PC hears it', async () => (await kitchen.get()).is === 'out');
  const number = await until('the number', async () => (await office.get()).number);
  for (const said of [text(answer), JSON.stringify(list)]) for (const secret of [number, office.pc.me, laptop.pc.me, kitchen.pc.me]) assert.ok(!said.includes(secret), 'a key or the number went to the agent');
});

test('what the removed device had let in: the agent hears it first, and nothing goes before it has answered for each', async (t) => {
  const at = await meetingServer(t);
  const { app, names } = await three(t, {}, at);
  const asked = says(await app.tool({ device: 'Laptop' }));
  assert.equal(asked.ok, false);
  assert.deepEqual(asked.alsoGoes!.map(({ name }) => name), ['Kitchen']);
  assert.equal((await names()).length, 3);
  // Both at once is no answer, and neither is a device it does not know.
  for (const args of [{ also: ['Kitchen'], keep: ['Kitchen'] }, { also: ['Garage'] }]) assert.equal(says(await app.tool({ device: 'Laptop', ...args })).ok, false);
  assert.equal((await names()).length, 3);
  assert.deepEqual(says(await app.tool({ device: 'Laptop', keep: ['Kitchen'] })).removed, ['Laptop']);
  assert.deepEqual(await names(), ['Kitchen', 'Office']);
});

/** The tool in this company: not offered, and refused when it is called all the same. */
async function closed(t: TestContext, how: Open, more: (app: Company) => void = () => undefined): Promise<void> {
  const [office, laptop] = [await home(t, 'Office', undefined), await home(t, 'Laptop', undefined)];
  await office.service.start();
  await comesIn(laptop, office);
  const app = open(t, root(t), { ...how, service: office.service });
  more(app);
  assert.equal(app.seen.tools.get('devices.remove_mine')!.worksWhen!.here(app.s), false);
  await assert.rejects(app.tool({}), forbidden);
  await assert.rejects(app.tool({ device: 'Laptop' }), forbidden);
  assert.equal((await office.get()).devices.length, 2);
}

test('Secure mode: the tool is not there', (t) => closed(t, { mode: 'secure' }));

test('a member\'s PC: the tool is not there', (t) => closed(t, {}, (app) => {
  app.db.run('UPDATE devices SET user_n = ? WHERE id = ?', [app.s.numbers!.userOf('per_anna0001')!.n, first]);
}));
test('a PC whose own person nobody knows: the tool is not there', (t) => closed(t, {}, (app) => { app.db.run('UPDATE devices SET self = 0'); }));

test('a mode that changes while the tool is open counts at the press', async (t) => {
  const { app, laptop, names } = await three(t);
  const device = shortId(laptop.pc.me); // no server here, so the office PC has not heard its name
  app.mode.is = 'secure';
  await assert.rejects(app.tool({ device }), forbidden);
  assert.equal((await names()).length, 2);
  app.mode.is = 'trust';
  assert.equal(says(await app.tool({ device })).ok, true);
  assert.deepEqual(await names(), ['Office']);
});

test('a call from another device that says of itself "I am this agent", from another company, or of an agent that is gone', async (t) => {
  const { app, names } = await three(t);
  const before = await names();
  const elsewhere = { ...app.s, org: { get: () => ({ id: 'ag_ida00001', name: 'Ida' }) } } as unknown as RuntimeServices;
  const tool = app.seen.tools.get('devices.remove_mine')!;
  assert.equal(tool.localAgentOnly, true); // the registry refuses it for guests before it runs
  const said = [
    await app.tool({ device: 'Laptop' }, { fromPc: 'Ben PC' }),
    await tool.run({ device: 'Laptop' }, { agent: { id: 'ag_ida00001', name: 'Ida' }, runId: 'run_1', services: app.s } as never), // no turn of this runtime
    await tool.run({ device: 'Laptop' }, { ...(await turnOf(elsewhere)), services: app.s } as never),
    await app.tool({ device: 'Laptop' }, { agent: 'ag_old00001' }),
  ];
  for (const one of said) assert.match(text(one), /My ID is not available here/);
  assert.deepEqual(await names(), before);
});

async function turnOf(services: RuntimeServices) {
  const { localAgentTurn } = await import('../../../src/runtime/tools/types.ts');
  return localAgentTurn(services, services.org.get('ag_ida00001') as never, 'run_1');
}

test('this device itself is not removed by the agent that runs on it', async (t) => {
  const { app, names } = await three(t);
  const before = await names();
  assert.match(text(await app.tool({ device: 'Office' })), /the device I run on/);
  assert.deepEqual(await names(), before);
});

/** A store whose speaker answers `remove` with `answer` and signs nothing. */
function answering(store: MyIdDeps['store'], answer: string): MyIdDeps['store'] {
  const over = <T extends object>(one: T, instead: Record<string, unknown>): T => new Proxy(one, {
    get(target, key) {
      if (typeof key === 'string' && Object.hasOwn(instead, key)) return instead[key];
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) as unknown : value;
    },
  });
  return over(store, { speak: async (...args: Parameters<typeof store.speak>) => {
    const speaker = await store.speak(...args);
    return typeof speaker === 'string' ? speaker : over(speaker, { remove: () => answer });
  } });
}

test('a removal that would finish the My ID: the screen hears "full", the agent reads why, and nothing is kept or told', async (t) => {
  const [office, laptop] = [await home(t, 'Office', undefined), await home(t, 'Laptop', undefined)];
  await office.service.start();
  await comesIn(laptop, office);
  await office.restart({ store: answering(office.pc.store, 'full') });
  const app = open(t, root(t), { service: office.service });
  const notes = () => (existsSync(office.pc.store.notes) ? readFileSync(office.pc.store.notes, 'hex') : '');
  await until('its nine digits', () => office.service.codes.number); // they are told once, by themselves, and are no part of a removal
  // The start still tells of its own listening for a moment; only what comes after that belongs to the removal.
  for (let last = -1; last !== office.events;) { last = office.events; await new Promise((resolve) => { setTimeout(resolve, 200); }); }
  const [was, events] = [notes(), office.events];
  const full = (error: unknown) => error instanceof WorkforceError && /^Nothing was removed: .*Remove it on another device of the person/.test(error.message);
  assert.deepEqual(await office.service.remove({ key: laptop.pc.me, asked: [], mine: [] }, press()), { no: 'full' });
  await assert.rejects(app.tool({ device: shortId(laptop.pc.me) }), full);
  assert.equal(notes(), was);
  assert.equal(office.events, events);
  assert.equal((await office.get()).devices.length, 2);
  assert.deepEqual((await office.get()).devices.filter(({ behind }) => behind), []);
});

test('without the switch no tool of My ID is registered at all', (t) => {
  const app = open(t, root(t), { seed: ONE, start: { on: false } });
  assert.deepEqual([...app.seen.tools.keys()], []);
});
