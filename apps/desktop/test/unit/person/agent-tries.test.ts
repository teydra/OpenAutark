// The two digits of a new device, and an agent of this PC that has read them and wants to confirm it in the person's place:
// a press in this window, a page or dashboard it wrote, a call to the runtime. Over the real server and the real way of an
// input (computer/helper-route.ts), with a stand-in for the Windows helper. Each is refused and spends no try, and the
// person's own press then lets the device in. In Trust AI mode an agent has a named tool for it (join-tool.test.ts).
// Never: what person/own-screen.ts itself decides, scope by scope (doors.test.ts).

import { before, beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ClientScope, RpcResponse } from '../../../src/shared/api/protocol.ts';
import type { MyId } from '../../../src/shared/model/my-id.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { HelperClient } from '../../../src/runtime/computer/helper.ts';
import { HelperRoute } from '../../../src/runtime/computer/helper-route.ts';
import { OUTSIDE_SLACK_MS, useOutsideFolder } from '../../../src/runtime/computer/outside.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { MemoryLogger } from '../fakes.ts';
import { rpcFixture, TestClient } from '../rpc/s1-helpers.ts';
import { WINDOW } from './app.ts';
import { press, type Home } from './homes.ts';
import { digitsOf, firstHome, isIn, LIMITS, names, newcomer, numberOf, rings } from './joining-homes.ts';
import { meetingServer } from './meeting-server.ts';

const outside = mkdtempSync(path.join(os.tmpdir(), 'wf-tries-'));
before((t) => { (t as TestContext).after(() => rmSync(outside, { recursive: true, force: true })); });
let round = 0;
beforeEach(() => useOutsideFolder(path.join(outside, String(++round))));

/** The runtime of a company on this device, with every call it has; what comes back opens a connection to it. */
function runtime(t: TestContext, one: Home) {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(() => f.cleanup());
  Object.assign(f.services, { myId: one.service });
  return (scope: ClientScope) => new TestClient(f.server, scope);
}

/** The office PC, and a new PC that asks there and shows `digits`. */
async function asking(t: TestContext) {
  const at = await meetingServer(t, { limits: LIMITS });
  const [office, notebook] = [await firstHome(t, 'Office', at), await newcomer(t, 'Notebook', at)];
  await notebook.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(notebook);
  await rings(office);
  const from = runtime(t, office);
  const window = from(WINDOW);
  return {
    office, notebook, digits, from, window,
    /** Nobody came in, it still asks, and no try was spent: the person's press with the same digits lets it in. */
    async still() {
      assert.equal(await names(office), 'Office');
      assert.equal((await office.get()).asking?.count, 1);
      const entered = await window.request('myId.enter', { digits });
      assert.equal(entered.error, undefined, entered.error?.message);
      await isIn(notebook);
      assert.equal(await names(office), 'Notebook,Office');
    },
  };
}

/** What would answer the request or change the person's devices, with params that would do. */
const answers = (digits: string, office: Home): [string, unknown][] => [
  ['myId.enter', { digits }], ['myId.decline', {}], ['myId.remove', { key: office.pc.me, asked: [], mine: [] }],
  ['myId.first', { instead: true }], ['myId.connect', { number: '123456782', instead: true }], ['myId.again', {}], ['myId.cancel', {}],
];

/** The agent's click tool: the helper finds Autark's window under the pointer, and what it lets through presses the button there. */
function clickTool(mode: 'trust' | 'secure', button: () => Promise<void>) {
  const helper: HelperClient = {
    call: async <T>(...[op, args]: Parameters<HelperClient['call']>) => {
      if (op === 'config') return undefined as T;
      if (args?.app !== 77) throw new WorkforceError('forbidden', "That is Autark's own window", { details: { appWindow: { window: 77 } } });
      await button();
      return { ok: true } as T;
    },
    running: () => true, dispose: async () => {},
  };
  const services = { myId: {}, host: { app: { pid: 4321 } }, security: { current: () => securityDefaults(mode), openApps: () => [] } };
  return new HelperRoute({
    platform: 'win32', supervisor: { spawn: () => { throw new Error('no processes in tests'); } }, resourcesDir: '/r', log: new MemoryLogger(),
    unpacked: (file) => file, helper, services: () => services as unknown as RuntimeServices, secure: () => mode === 'secure',
  }).client();
}

test('its click tool: the click arrives in the window, and the answer it sends is not taken as the person\'s', async (t) => {
  const { window, office, digits, still } = await asking(t);
  const said: (string | undefined)[] = [];
  const all = answers(digits, office);
  const buttons = async () => { for (const [method, params] of all) said.push((await window.request(method, params)).error?.code); };
  await clickTool('trust', buttons).call('click', { x: 5, y: 6 });
  await buttons(); // what the click set off a moment later
  assert.deepEqual(said, [...all, ...all].map(() => 'forbidden'));
  const now = Date.now;
  t.mock.method(Date, 'now', () => now() + OUTSIDE_SLACK_MS + 100);
  await still();
});

test('its click tool in Secure mode: the click does not arrive at all', async (t) => {
  const { still } = await asking(t);
  let arrived = 0;
  await assert.rejects(clickTool('secure', async () => { arrived++; }).call('click', { x: 5, y: 6 }), /own window/);
  assert.equal(arrived, 0);
  await still();
});

test('a page it wrote: its script calls over the person\'s own window, and neither answers nor reads anything', async (t) => {
  const { window, office, digits, still } = await asking(t);
  let id = 50_000;
  const page = (method: string, params: unknown) => new Promise<RpcResponse>((resolve) => {
    const mine = ++id;
    const off = window.raw.onFrame((frame) => {
      if ((frame as RpcResponse).id !== mine || 'event' in (frame as object)) return;
      off();
      resolve(frame as RpcResponse);
    });
    window.raw.send({ id: mine, method, params, page: true });
  });
  const reads: [string, unknown][] = [['myId.get', {}], ['myId.qr', { size: 'small' }], ['profiles.join', { profileId: 'another' }]];
  for (const [method, params] of [...answers(digits, office), ...reads]) {
    const { result, error } = await page(method, params);
    assert.deepEqual([result, error?.code], [undefined, 'forbidden'], method);
  }
  await still();
});

/** The connections a program or an agent of this user can open to the runtime. */
const DIRECT: Record<string, ClientScope> = {
  'the launch token': { kind: 'owner' },
  'the person\'s token over the loopback address': { kind: 'owner', person: true },
  'the agent\'s command line': { kind: 'owner', agentId: 'ag_ida00001' },
  'an agent\'s session': { kind: 'agent', agentId: 'ag_ida00001', runId: 'run_1' },
  'a plugin\'s own code': { kind: 'owner', guest: true, plugin: 'mine' },
};

test('a call to the runtime without the window: refused on every connection it can open', async (t) => {
  const { from, office, digits, still } = await asking(t);
  for (const [who, scope] of Object.entries(DIRECT)) {
    const client = from(scope);
    for (const [method, params] of answers(digits, office)) {
      const { result, error } = await client.request(method, params);
      assert.equal(result, undefined, `${who} ${method}`);
      assert.match(error?.code ?? 'taken', /^(forbidden|unavailable)$/, `${who} ${method}`);
    }
  }
  await still();
});

test('on the new PC only its window hears the digits it shows', async (t) => {
  const { notebook, digits } = await asking(t);
  const from = runtime(t, notebook);
  assert.equal((await from(WINDOW).call<MyId>('myId.get')).joining?.digits, digits);
  for (const [who, scope] of Object.entries(DIRECT)) {
    const { result, error } = await from(scope).request('myId.get', {});
    if (!error) assert.equal((result as MyId).joining?.digits, undefined, who);
  }
});
