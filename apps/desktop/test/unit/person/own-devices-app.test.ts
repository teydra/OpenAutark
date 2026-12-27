// The door to a person's other devices (person/own-devices.ts) in whole apps: two PCs that joined by their calls, and a second
// company on one of them. What that company sends goes through the one that holds the lines, by the real calls between companies.

import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import type { Told } from '../../../src/runtime/person/own-devices.ts';
import type { callCompany } from '../../../src/runtime/root/companies.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import type { HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { MyId } from '../../../src/shared/model/my-id.ts';
import { ONE, open, root, TWO, type Company } from './app.ts';
import { until } from './homes.ts';
import { LIMITS, quick } from './joining-homes.ts';
import { meetingServer } from './meeting-server.ts';

/** The calls between the companies of one PC (root/companies.ts) without the network: the real handlers answer. */
function between() {
  const table = createHandlerTable();
  const running = new Map<string, Company>();
  const calls: string[] = [];
  const call: typeof callCompany = async (dir, method, params) => {
    const there = running.get(path.resolve(dir));
    if (!there) throw new WorkforceError('unavailable', 'It does not run.', { details: { reachable: false } });
    calls.push(method);
    const ctx = { scope: { kind: 'owner' }, services: there.s, extras: {} } as unknown as HandlerContext;
    return JSON.parse(JSON.stringify(await table.get(method)!.handler(JSON.parse(JSON.stringify(params)) as never, ctx))) as unknown;
  };
  return {
    call, calls,
    runs: (app: Company): Company => { running.set(path.resolve(app.dir), app); return app; },
    ends: (app: Company): void => { running.delete(path.resolve(app.dir)); app.wiring.stop(); },
  };
}
const door = (app: Company) => app.s.ownDevices!;
/** Its only other device, once the line to it stands. */
const online = (app: Company) => until('the line stands', () => door(app).devices().find((device) => device.online), 40_000);

test('two PCs and a second company on one of them: it reaches the other PC through the company with the lines, and takes them over', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const pc = between();
  const desk = root(t);
  const office = pc.runs(open(t, desk, { seed: ONE, server, start: { timers: quick, call: pc.call } }));
  const number = await until('its number', async () => (await office.get()).number);
  const laptop = open(t, root(t), { seed: TWO, server, start: { timers: quick } });
  await until('it is asked', async () => (await laptop.get()).is === 'ask');
  assert.deepEqual([door(office).devices(), door(laptop).devices()], [[], []], 'nobody before they joined');

  await laptop.call('myId.connect', { number });
  const digits = await until('its digits', async () => (await laptop.call<MyId>('myId.get')).joining?.digits);
  await until('the office is asked', async () => (await office.get()).asking);
  assert.deepEqual(await office.call('myId.enter', { digits }), { ok: true, device: 'Tower' });
  const [there, here] = [await online(office), await online(laptop)];
  assert.notEqual(there.key, here.key);

  // The second company of the office: the same device, without the lines.
  const second = pc.runs(open(t, desk, { id: 'company-2', server, start: { timers: quick, call: pc.call } }));
  await until('it knows the other PC', () => door(second).devices().length);
  assert.deepEqual(door(second).devices().map(({ key, online: is }) => [key, is]), [[there.key, undefined]], 'online is not known here');
  assert.deepEqual([door(second).trusts(there.key), door(second).trusts(here.key)], [true, false], 'itself is no other device');

  const told: Told[] = [];
  door(laptop).on('plan.test', (one) => { told.push(one); return { got: one.body }; });
  assert.equal(await door(second).send(there.key, 'plan.test', { n: 1 }), true);
  assert.deepEqual(await door(second).ask(there.key, 'plan.test', { n: 2 }, 5_000), { body: { got: { n: 2 } } });
  assert.deepEqual(told, [{ from: here.key, body: { n: 1 }, ask: false }, { from: here.key, body: { n: 2 }, ask: true }]);
  assert.deepEqual(await door(second).ask(there.key, 'plan.other', {}, 5_000), { no: 'unknown' });
  assert.deepEqual(await door(second).fresh(), { heard: [there.key], silent: [] });
  assert.deepEqual(pc.calls, Array.from({ length: 4 }, () => ['profiles.useLine', 'profiles.takeLine']).flat());

  // A handler stands in both companies and runs in the one with the lines.
  door(office).on('plan.who', () => 'first');
  door(second).on('plan.who', () => 'second');
  assert.deepEqual(await door(laptop).ask(here.key, 'plan.who', null, 5_000), { body: 'first' });

  // The first company closes: the second one holds the lines, hears of it and needs nobody any more.
  let changes = 0;
  door(second).changed(() => { changes++; });
  pc.ends(office);
  second.wiring.wake();
  assert.equal((await online(second)).key, there.key);
  assert.ok(changes > 0);
  await until('the other PC reaches it', async () => (await door(laptop).ask(here.key, 'plan.who', null, 5_000)).body === 'second', 40_000);
  const calls = pc.calls.length;
  assert.deepEqual(await door(second).ask(there.key, 'plan.test', { n: 3 }, 5_000), { body: { got: { n: 3 } } });
  assert.equal(pc.calls.length, calls);
  assert.deepEqual(door(office).devices(), [], 'a company that ended knows nobody');
});
