// Who may let a device in, ask to join, remove a device of the person or begin anew (person/own-screen.ts, design 1.4 'Own
// screen'): only a press in this very window, and this device's own agent. Every other way in is refused here, one test each,
// through every real call that signs or stops something, and after each of them the list is what it was. The office PC has a
// laptop beside it, which the caller wants out.

import { before, beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { intoOwnWindow, OUTSIDE_SLACK_MS, useOutsideFolder } from '../../../src/runtime/computer/outside.ts';
import { watched } from '../../../src/runtime/devices/tools.ts';
import { pressOf, type AgentRule, type Press } from '../../../src/runtime/person/own-screen.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { scopeDenial } from '../../../src/runtime/rpc/table.ts';
import { longOf, personNumberOf, scanText } from '../../../src/shared/person/index.ts';
import type { ToolDef } from '../../../src/runtime/tools/types.ts';
import { open, root, TWO, WINDOW, type Company } from './app.ts';
import { comesIn, home, press as pressed, type Home } from './homes.ts';

const table = createHandlerTable();
const forbidden = (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden';
/** Another My ID, typed and scanned. */
const other = await longOf('a'.repeat(43));
const NINE = await personNumberOf(other);
const SCANNED = scanText({ number: NINE, device: 'b'.repeat(64), at: [], value: new Uint8Array(16) });
const refused = (error: unknown) => error instanceof WorkforceError && (error.code === 'forbidden' || error.code === 'unavailable');

const outside = mkdtempSync(path.join(os.tmpdir(), 'wf-outside-'));
before((t) => { (t as TestContext).after(() => rmSync(outside, { recursive: true, force: true })); });
let round = 0;
beforeEach(() => useOutsideFolder(path.join(outside, String(++round))));

interface Desk { office: Home; laptop: Home; app: Company; keys(): Promise<string[]> }

async function desk(t: TestContext): Promise<Desk> {
  const [office, laptop] = [await home(t, 'office', undefined), await home(t, 'laptop', undefined)];
  await office.service.start();
  await comesIn(laptop, office);
  const app = open(t, root(t), { service: office.service });
  return { office, laptop, app, keys: async () => (await office.get()).devices.map(({ key }) => key).sort() };
}

/** Every call that needs the person's own press, with params that would do. */
const NEEDS_A_PRESS = (laptop: Home) => [
  ['myId.load', { key: laptop.pc.me }],
  ['myId.stopLoad', { id: 'company-2', key: 'a'.repeat(43), operation: 'b'.repeat(64) }],
  ['myId.mine', { key: laptop.pc.me, by: laptop.pc.me }],
  ['myId.remove', { key: laptop.pc.me, asked: [], mine: [] }], ['myId.first', { instead: true }],
  ['myId.connect', { number: NINE, instead: true }], ['myId.connect', { url: SCANNED, instead: true }], ['myId.again', {}], ['myId.cancel', {}], ['myId.cancel', { waiting: 'pending' }],
  ['myId.enter', { digits: '42' }], ['myId.decline', {}],
] as const;

/** Each of them from `scope`: refused by the table's rule or by the handler, and nothing changed. */
async function shut(t: TestContext, scope: ClientScope, check: (error: unknown) => boolean = forbidden): Promise<void> {
  const { app, laptop, office, keys } = await desk(t);
  const was = await keys();
  assert.equal(was.length, 2);
  for (const [method, params] of NEEDS_A_PRESS(laptop)) {
    if (scopeDenial(table.get(method)!.rule, scope) !== undefined) continue;
    await assert.rejects(app.call(method, params, scope), check, method);
  }
  assert.deepEqual(await keys(), was);
  const { is, joining } = await office.get();
  assert.deepEqual({ is, joining }, { is: 'in', joining: undefined });
}

test('the check itself, without the calls before it: every part of it is needed', () => {
  assert.ok(pressOf(WINDOW));
  const window = { kind: 'owner', desktop: true, person: true };
  for (const [why, scope] of Object.entries({
    'no window': { kind: 'owner', person: true }, 'a window nobody signed in to': { kind: 'owner', desktop: true }, 'the main process': { ...window, main: true },
    'an agent\'s command line': { ...window, agentId: 'ag_1' }, 'a guest': { ...window, guest: 'guest_1' },
    'a phone that says it is a window': { ...window, kind: 'device', deviceId: 'dev_1' }, 'a linked PC that says so': { ...window, kind: 'peer', deviceId: 'dev_2' }, 'a person that says so': { ...window, kind: 'person', personId: 'per_1', deviceId: 'dev_3' },
  })) assert.equal(pressOf(scope as unknown as ClientScope), undefined, why);
  const agent = { kind: 'agent', agentId: 'ag_1', runId: 'run_1' } as ClientScope;
  const rule = (over: Partial<AgentRule> = {}): AgentRule => ({ trusted: () => true, ceo: () => true, name: () => 'Ida', ...over });
  assert.equal(pressOf(agent, rule())?.agent, 'Ida');
  assert.equal(pressOf(agent), undefined, 'a step for the person alone');
  assert.equal(pressOf(agent, rule({ trusted: () => false })), undefined, 'Secure mode');
  assert.equal(pressOf(agent, rule({ ceo: () => false })), undefined, 'a member\'s PC');
  assert.equal(pressOf(agent, rule({ name: () => undefined })), undefined, 'no such agent');
});

test('the window of this PC: a press there removes the laptop', async (t) => {
  const { app, laptop, office, keys } = await desk(t);
  assert.deepEqual(await app.call('myId.remove', { key: laptop.pc.me, asked: [], mine: [] }, WINDOW), { ok: true });
  assert.deepEqual(await keys(), [office.pc.me]);
});

test('the person\'s token over the loopback address, and the repair page', (t) => shut(t, { kind: 'owner', person: true }));
test('the launch token, which any program of this user can read', (t) => shut(t, { kind: 'owner' }));
test('the main process\'s own port', (t) => shut(t, { kind: 'owner', main: true, person: true, desktop: true }));
test('an agent\'s command line, which calls as the owner and names the agent', (t) => shut(t, { kind: 'owner', desktop: true, person: true, agentId: 'ag_ida00001' }));
test('a guest\'s window', (t) => shut(t, { kind: 'owner', desktop: true, person: true, guest: 'guest_1' } as unknown as ClientScope, refused));
test('a paired phone on its own tunnel', (t) => shut(t, { kind: 'device', deviceId: 'dev_phone1', secure: true }, refused));
test('a paired browser in the same network', (t) => shut(t, { kind: 'device', deviceId: 'dev_browser1', secure: false }, refused));
test('a phone whose app shows on another display', (t) => shut(t, { kind: 'device', deviceId: 'dev_phone1', secure: true, aside: true }, refused));
test('a person of the company, a CEO too', async (t) => {
  await shut(t, { kind: 'person', personId: 'per_1', deviceId: 'dev_1', secure: true } as ClientScope, refused);
  await shut(t, { kind: 'person', personId: 'per_1', deviceId: 'dev_1', secure: true, role: 'ceo' } as ClientScope, refused);
});
test('a linked PC', (t) => shut(t, { kind: 'peer', deviceId: 'dev_pc2' }, refused));
test('a scope that says of itself it is an agent, over the calls', (t) => shut(t, { kind: 'agent', agentId: 'ag_ida00001', runId: 'run_1' }, refused));

test('only the person in the desktop window sees the list of companies on other devices', async (t) => {
  const { app } = await desk(t);
  for (const scope of [{ kind: 'owner' }, { ...WINDOW, agentId: 'ag_ida00001' }, { ...WINDOW, main: true }] as ClientScope[]) {
    await assert.rejects(app.call('myId.companies', {}, scope), forbidden);
    await assert.rejects(app.call('myId.loads', {}, scope), forbidden);
  }
  assert.deepEqual(await app.call('myId.companies', {}, WINDOW), []);
});

test('reading is for this device\'s person too: a phone, a linked PC, another person and a guest get neither number nor devices', async (t) => {
  const { app, laptop } = await desk(t);
  const others = [{ kind: 'device', deviceId: 'dev_phone1', secure: true }, { kind: 'peer', deviceId: 'dev_pc2' }, { kind: 'person', personId: 'per_ben', deviceId: 'dev_b', role: 'ceo' }, { kind: 'agent', agentId: 'ag_ida00001', runId: 'run_1' }, { ...WINDOW, guest: 'guest_1' }];
  for (const scope of others) for (const [method, params] of [['myId.loads', {}], ['myId.companies', {}], ['myId.get', {}], ['myId.qr', { size: 'small' }], ['myId.qrClosed', {}], ['myId.falls', { key: laptop.pc.me }]] as const) {
    await assert.rejects(async () => app.call(method, params, scope as unknown as ClientScope), (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable', `${scope.kind} ${method}`);
  }
});

test('none of these ways is in the table\'s own rule for people and linked devices', () => {
  for (const method of ['myId.load', 'myId.stopLoad', 'myId.mine', 'myId.remove', 'myId.first', 'myId.newUser', 'myId.connect', 'myId.again', 'myId.cancel', 'myId.enter', 'myId.decline'] as const) {
    const { rule } = table.get(method)!;
    for (const scope of [{ kind: 'peer', deviceId: 'd' }, { kind: 'agent', agentId: 'a', runId: 'r' }, { kind: 'person', personId: 'p', deviceId: 'd', secure: true, role: 'ceo' }] as ClientScope[]) {
      assert.notEqual(scopeDenial(rule, scope), undefined, `${method} ${scope.kind}`);
    }
  }
});

// A row that came over from another device, devices.decide from one, linkPhone and linkPc with `byHand`, remote.invite with
// role "own": all five let something into one company, and end there as a row of the same person. They know a person only by
// hearsay and have no press to hand on.
test('a device of the same person that came into the company through any of them is not in the person\'s own list', async (t) => {
  const app = open(t, root(t), { seed: TWO });
  assert.equal((await app.get()).is, 'ask');
  assert.deepEqual(app.s.numbers!.devices().map(({ name }) => name).sort(), ['Notebook', 'Tower']);
  await app.call('myId.first');
  app.bus.emit('numbers.changed', {} as never);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual((await app.get()).devices.map(({ name }) => name), ['Notebook']);
});

test('what such a door could hand on instead of a press is refused', async (t) => {
  const { office, laptop, keys } = await desk(t);
  const was = await keys();
  for (const press of [{}, { agent: 'Ida' }, { byHand: true }, { role: 'own' }] as Press[]) {
    await assert.rejects(office.service.remove({ key: laptop.pc.me, asked: [], mine: [] }, press), forbidden);
    await assert.rejects(office.service.first({ instead: true }, press), forbidden);
    await assert.rejects(office.service.join({ number: NINE }, { instead: true }, press), forbidden);
    await assert.rejects(office.service.joinAgain(press), forbidden);
    assert.throws(() => office.service.joinCancel(press), forbidden);
    assert.throws(() => office.service.joinCancel(press, 'pending'), forbidden);
    await assert.rejects(office.service.enter('42', press), forbidden);
    await assert.rejects(office.service.agentEnters('42', { at: Date.now(), body: '42' }, press), forbidden);
    await assert.rejects(office.service.decline(press), forbidden);
  }
  await assert.rejects(office.service.enter('42', pressed('Ida')), forbidden, 'an agent has a way of its own, with what the person said');
  assert.deepEqual(await keys(), was);
});

test('an agent presses Add only on the local CEO PC in Trust AI, with its own name, never a code', async (t) => {
  const app = open(t, root(t));
  const name = 'companies.load_mine';
  const pressed: string[] = [];
  app.s.personCompanies!.menu = () => [{ key: 'a'.repeat(43), name: 'North Star', on: 'Laptop' }];
  app.s.loadTap!.load = async (_key, press) => {
    pressed.push(press.agent!);
    return { reason: 'accept', code: 'test only', on: 'Laptop' };
  };
  const args = { company: 'North Star' };
  const call = (more: { agent?: string; fromPc?: string } = {}) => app.tool(args, { ...more, name });
  await call({ fromPc: 'other' }).catch(() => undefined);
  await call({ agent: 'unknown' }).catch(() => undefined);
  app.mode.is = 'secure';
  await call().catch(() => undefined);
  assert.deepEqual(pressed, []);
  app.mode.is = 'trust';
  const answer = await call();
  assert.deepEqual(pressed, ['Ida']);
  assert.ok(!JSON.stringify(answer).includes('test only'));
});

/** Who outside runtime/person/ may reach the person's service or key at all, and why. */
const KNOWN = [
  'calls/live/utterance.ts', // SAYS: the person's words in a call
  'clipboard/index.ts', // only the type of the own-devices door (devices, sure, send, on, changed) and sealOf, for the text copied on one of them
  'clipboard/kept.ts', // only the seal type: encrypts its own file, no person key and no signer
  'computer/outside.ts', // asks only whether it is on, to note whose hands are on the screen
  'main.ts', // starts it, wakes it, stops it
  'remote/give-load.ts', // only the ask, reply and tie types for admission in this company
  'remote/load-check.ts', // only the pure ask verifier and types, never a service or signer
  'remote/other-pcs.ts', // gives own-plans.ts the one door, ownDevices(services)
  'remote/own-logins.ts', // only the type of that door: sure, ask, on, for plan.login
  'remote/own-plans.ts', // only the type of that door: devices, trusts, sure, ask, on, changed, for plan.offers and plan.removed
  'root/local-users.ts', // only whether a local profile already has a linked My ID, never a signer
  'rpc/handlers/chats.ts', // SAYS: the first line of a new chat
  'rpc/handlers/companies.ts', // myId.stopLoad and, with My ID on, profiles.join check the screen only, without keeping the press; companiesOfPerson reads names; profiles.open checks the screen form, no key
  'rpc/handlers/friends.ts', // the People screen's calls: only the app's own window, writing ones ask for its screen; no key
  'rpc/handlers/messages.ts', // SAYS: a line in a chat
  'rpc/handlers/my-id.ts', // the menu's calls: every signing one asks for the press
  'rpc/handlers/remote.ts', // lends the line to another company of this PC, by a ticket that works once, for local runtimes only (scope owner): no key, no signing
  'rpc/own-events.ts', // only the rule which window is this PC's own, so that friends' events reach no other
];
/** These only pass on what the person just said (said.ts decides whether it counts); neither the service nor the key is in reach. */
const SAYS = ['calls/live/utterance.ts', 'rpc/handlers/chats.ts', 'rpc/handlers/messages.ts'];

test('no other part of the runtime reaches the person\'s service or key: a new one is a decision, made here', () => {
  const src = path.resolve(import.meta.dirname, '../../../src/runtime');
  // shared/person is the bare rule of the list: it holds no key and no service.
  const reaches = /from '[^']*(?<!shared)\/person\/|import\('[^']*(?<!shared)\/person\/|\b(services|s|parts|ctx)\??\.(myId|ownDevices)\b/;
  const found = (readdirSync(src, { recursive: true }) as string[]).map((name) => name.replaceAll('\\', '/'))
    .filter((name) => name.endsWith('.ts') && !name.startsWith('person/') && reaches.test(readFileSync(path.join(src, name), 'utf8')));
  assert.deepEqual(found.sort(), KNOWN);
  const imports = (name: string) => readFileSync(path.join(src, 'remote', name), 'utf8').split(/\r?\n/)
    .filter((line) => /(?<!shared)\/person\/|\b(services|s|parts|ctx)\??\.(myId|ownDevices)\b/.test(line));
  assert.deepEqual(imports('give-load.ts'), [
    "import type { Load } from '../person/companies/ask.ts';",
    "import type { Given } from '../person/companies/hand.ts';",
    "import type { Tie } from '../person/companies/ties.ts';",
  ]);
  assert.deepEqual(imports('load-check.ts'), [
    "import { askOk, type Load } from '../person/companies/ask.ts';",
    "import type { Tie } from '../person/companies/ties.ts';",
  ]);
  const localUsers = readFileSync(path.join(src, 'root/local-users.ts'), 'utf8').split(/\r?\n/);
  assert.deepEqual(localUsers.filter(line => reaches.test(line)), [
    "import { hasLinkedId } from '../person/store.ts';",
  ]);
  const companies = readFileSync(path.join(src, 'rpc/handlers/companies.ts'), 'utf8').split(/\r?\n/);
  assert.deepEqual(companies.filter((line) => reaches.test(line) || line.includes('requireOwnScreen')), [
    "import { requireOwnScreen } from '../../person/own-screen.ts';",
    "import { companiesOfPerson } from '../../person/companies.ts';",
    '    if (ctx.services.myId) requireOwnScreen(ctx.scope);',
    '    const choices = ctx.services.myId ? companiesOfPerson(app) : seen(ctx, true);',
    '    requireOwnScreen(ctx.scope);', // profiles.open: another user's window
    '    requireOwnScreen(ctx.scope);',
  ]);
  for (const name of SAYS) {
    const reached = readFileSync(path.join(src, name), 'utf8').match(new RegExp(reaches.source, 'g'));
    assert.deepEqual(reached?.length, 1, name);
    assert.match(readFileSync(path.join(src, name), 'utf8'), /^import \{ said(Here|InCall) \} from '(\.\.\/)+person\/said\.ts';$/m, name);
  }
});
/** computer.act as a linked PC calls it here, in the company `app`. */
function clicks(app: Company, fromPc: string | undefined, name = 'computer.act') {
  const tool = { name, run: async () => { await click?.(); return 'done'; } } as unknown as ToolDef;
  let click: (() => Promise<void>) | undefined;
  const activity = { run: (_info: unknown, work: (signal: AbortSignal) => unknown) => work(new AbortController().signal) };
  return (meanwhile?: () => Promise<void>) => {
    click = meanwhile;
    return watched(tool, activity as never).run({}, { agent: { id: 'a', name: 'A' }, services: { ...app.s, secrets: { redact: (text: string) => text } }, ...(fromPc ? { fromPc } : {}) } as never);
  };
}

test('Autark\'s own remote control: a linked PC\'s agent that clicks in this window is not the person', async (t) => {
  const { app, laptop, keys } = await desk(t);
  const was = await keys();
  const remove = () => app.call('myId.remove', { key: laptop.pc.me, asked: [], mine: [] }, WINDOW);
  // While its step runs, and what the click set off a moment later.
  await clicks(app, 'Ben PC')(async () => { await assert.rejects(remove(), forbidden); });
  for (const [method, params] of NEEDS_A_PRESS(laptop)) {
    await assert.rejects(app.call(method, params, WINDOW), (error: unknown) => forbidden(error) && /Another device is working/.test((error as Error).message), method);
  }
  assert.deepEqual(await keys(), was);
});

test('another company\'s process carried that click: its note counts here too', async (t) => {
  const { app, laptop, keys } = await desk(t);
  const folder = path.join(outside, String(round));
  await clicks(app, 'Ben PC')();
  useOutsideFolder(folder); // this process remembers nothing itself
  await assert.rejects(app.call('myId.remove', { key: laptop.pc.me, asked: [], mine: [] }, WINDOW), forbidden);
  assert.equal((await keys()).length, 2);
});

test('looking from another device locks nobody out, and neither does this PC\'s own agent at work in another window', async (t) => {
  const { app, laptop } = await desk(t);
  await clicks(app, 'Ben PC', 'computer.ui_tree')();
  // Its step runs while the person presses here: computer/own-window.ts notes only what goes into Autark's own window.
  await clicks(app, undefined)(async () => {
    assert.deepEqual(await app.call('myId.remove', { key: laptop.pc.me, asked: [], mine: [] }, WINDOW), { ok: true });
  });
});

const agentHere = (error: unknown) => forbidden(error) && /^An agent is working in Autark's window right now.*devices\.add_mine/.test((error as Error).message);

test('an agent that works in this very window is not the person: not while its input goes out, and not a moment later', async (t) => {
  const { app, laptop, office, keys } = await desk(t);
  const was = await keys();
  const none = async () => { for (const [method, params] of NEEDS_A_PRESS(laptop)) await assert.rejects(app.call(method, params, WINDOW), agentHere, method); };
  await intoOwnWindow(none);
  await none();
  assert.deepEqual(await keys(), was);
  const { is, joining } = await office.get();
  assert.deepEqual({ is, joining }, { is: 'in', joining: undefined });
});

test('and once it has stopped for a few seconds the person\'s press counts again', async (t) => {
  const { app, laptop, office, keys } = await desk(t);
  const then = Date.now() - OUTSIDE_SLACK_MS - 1;
  await intoOwnWindow(() => {}, () => then);
  assert.deepEqual(await app.call('myId.remove', { key: laptop.pc.me, asked: [], mine: [] }, WINDOW), { ok: true });
  assert.deepEqual(await keys(), [office.pc.me]);
});

test('an agent of another company\'s process that works in this window: its note counts here too', async (t) => {
  const { app, laptop, keys } = await desk(t);
  const folder = path.join(outside, String(round));
  await intoOwnWindow(() => {});
  useOutsideFolder(folder); // this process remembers nothing itself
  for (const [method, params] of NEEDS_A_PRESS(laptop)) await assert.rejects(app.call(method, params, WINDOW), agentHere, method);
  assert.equal((await keys()).length, 2);
});
