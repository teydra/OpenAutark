// The two digits of a device that joins are what lets it in, so they are on this device's own screen and nowhere else: not in the
// answer to any other caller that may read My ID here, not in the event everybody hears, not in a log.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { MyId } from '../../../src/shared/model/my-id.ts';
import { open, root, TWO, WINDOW, type Company } from './app.ts';
import { press, until, type Home } from './homes.ts';
import { digitsOf, firstHome, isIn, LIMITS, newcomer, numberOf, rings } from './joining-homes.ts';
import { meetingServer } from './meeting-server.ts';

/** A phone that shows its digits, with the calls of an app around it. */
async function showing(t: TestContext): Promise<{ app: Company; phone: Home; digits: string }> {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  const phone = await newcomer(t, 'Pocket', server);
  const app = open(t, root(t), { service: phone.service });
  await phone.service.join({ number: await numberOf(office) }, {}, press());
  return { app, phone, digits: await digitsOf(phone) };
}

const OWNERS: Record<string, ClientScope> = {
  'the launch token, which any program of this user can read': { kind: 'owner' },
  'the person\'s token over the loopback address, and the repair page': { kind: 'owner', person: true },
  'a window nobody signed in to': { kind: 'owner', desktop: true },
  'the main process\'s own port': { kind: 'owner', main: true, person: true, desktop: true },
  'an agent\'s command line, which calls as the owner and names the agent': { kind: 'owner', desktop: true, person: true, agentId: 'ag_ida00001' },
};
const OTHERS = {
  'a guest\'s window': { kind: 'owner', desktop: true, person: true, guest: 'guest_1' },
  'a paired phone on its own tunnel': { kind: 'device', deviceId: 'dev_phone1', secure: true },
  'a paired browser in the same network': { kind: 'device', deviceId: 'dev_browser1', secure: false },
  'a person of the company': { kind: 'person', personId: 'per_1', deviceId: 'dev_1', secure: true, role: 'ceo' },
  'a linked PC': { kind: 'peer', deviceId: 'dev_pc2' },
  'an agent': { kind: 'agent', agentId: 'ag_ida00001', runId: 'run_1' },
} as unknown as Record<string, ClientScope>;

test('the window of this device gets its digits', async (t) => {
  const { app, digits } = await showing(t);
  const { joining } = await app.call<MyId>('myId.get', {}, WINDOW);
  assert.equal(joining?.digits, digits);
  assert.match(digits, /^[0-9]{2}$/);
});

for (const [who, scope] of Object.entries(OWNERS)) {
  test(`${who}: it hears that this device joins, and no digits`, async (t) => {
    const { app } = await showing(t);
    const { joining } = await app.call<MyId>('myId.get', {}, scope);
    assert.deepEqual(Object.keys(joining!), ['until']);
  });
}

test('everybody else is told nothing at all', async (t) => {
  const { app } = await showing(t);
  for (const [who, scope] of Object.entries(OTHERS)) {
    await assert.rejects(async () => app.call('myId.get', {}, scope), (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable', who);
  }
});

test('no other call of My ID answers with them, not even in the window', async (t) => {
  const { app, phone } = await showing(t);
  for (const scope of [WINDOW, ...Object.values(OWNERS)]) {
    assert.equal(await app.call('myId.qr', { size: 'small' }, scope), null);
    assert.deepEqual(await app.call('myId.falls', { key: phone.pc.store.look().joining!.key }, scope), { falls: [] });
  }
});

test('the event everybody hears says only that something changed, from the first digit to the last word', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  const app = open(t, root(t), { seed: TWO, server });
  assert.equal((await app.get()).is, 'ask');
  const heard: unknown[] = [];
  app.bus.onAny((event, payload) => { heard.push([event, payload]); });
  const { myId } = app.s;
  await myId!.join({ number: await numberOf(office) }, {}, press());
  const digits = await until('its digits', async () => (await app.call<MyId>('myId.get')).joining?.digits);
  await rings(office);
  assert.ok(heard.length > 0);
  assert.ok('ok' in await office.service.enter(digits, press()));
  await isIn({ get: () => app.get() } as Home);
  for (const one of heard) {
    const [event, payload] = one as [string, Record<string, unknown>];
    assert.equal(event, 'myId.updated');
    assert.deepEqual(Object.keys(payload), ['at']);
  }
  assert.equal(app.seen.lines.some((line) => /digit/i.test(line)), false);
});