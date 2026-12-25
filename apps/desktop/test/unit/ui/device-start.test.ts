// Start where the app says a PC is away (src/ui/settings/device-start.ts, CEO 23.12.2026: "it must give a button to wake it
// on, but only the app, not the whole PC"): what is known of the PC is asked once and once more, and again only while "it is on" stands there; one start per
// PC runs until the PC is online or 90 s are over, and then says why; an employee's PC, a session that may not and a phone app
// that cannot start a PC show no button; a phone without any PC starts over its own link.
// Owns: these assertions. Never: a real PC, phone, meeting server or window (rpc.call, rpc.on and rpc.onOpen are fakes).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { computed, type Signal } from '@preact/signals';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { deviceList } from '../../../src/ui/lib/devices.ts';
import { RpcError } from '../../../src/ui/lib/rpc-error.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { cachedAt, loaded, systemInfo } from '../../../src/ui/lib/store.ts';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { COLD_GRACE_MS, CONNECTION_ACTIONS, DOWN_GRACE_MS, connectionAway, connectionFacts, connectionLine, connectionStart, down, watchConnection } from '../../../src/ui/shell/connection-line.ts';
import { ASK_PAUSE_MS, FRESH_MS, LOOK_AGAIN_MS, ONLINE_WAIT_MS, askWaiting, askable, elsewhereText, followWaiting, forgetFailure, lateText, startPc, startView } from '../../../src/ui/settings/device-start.ts';
import { watchKept, type WakeDeps } from '../../../src/ui/settings/device-wake.ts';

/** The shared device list as the views read it: here the test writes it, in place of the runtime. */
const shown = deviceList.items as Signal<Device[]>;
const listRead = deviceList.loaded as Signal<boolean>;

const calls: string[] = [];
let answers: Record<string, () => unknown> = {};
Object.assign(rpc, {
  call: async (method: string, params?: { id?: string }) => { calls.push(params?.id ? `${method} ${params.id}` : method); return answers[method](); },
  on: () => () => undefined,
  onOpen: () => () => undefined,
});
const asked = (id: string) => calls.filter((call) => call === `devices.waiting ${id}`).length;

const pc = (id: string, extra: Partial<Device> = {}): Device => ({
  id, name: 'Tower', kind: 'pc', role: 'home', fingerprint: id.padEnd(64, '0'), addresses: [], caps: { wakeKey: 'k'.repeat(43) }, status: 'offline', self: false, ...extra,
});
const OWNER = { kind: 'owner', capabilities: [], secure: true, allowedMethods: [] } as unknown as SessionInfo;
const phone = (...allowedMethods: string[]) => ({ kind: 'device', capabilities: [], secure: true, allowedMethods }) as unknown as SessionInfo;

/** Lets every promise already on its way finish (no timer: the clock may be a fake). */
const settle = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };
/** The page of the owner, connected, with these devices; every answer of the runtime is `over`'s. */
function page(t: TestContext, list: Device[], over: Record<string, () => unknown> = {}): void {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  calls.length = 0;
  answers = { 'devices.list': () => shown.peek(), 'devices.waiting': () => ({ waiting: false }), 'devices.wake': () => ({ ok: true }), ...over };
  session.value = OWNER;
  rpc.status.value = 'open';
  shown.value = list;
  t.after(() => { session.value = null; rpc.status.value = 'connecting'; shown.value = []; });
}
const online = (id: string) => { shown.value = shown.peek().map((device) => (device.id === id ? { ...device, status: 'online' as const } : device)); };

test('the helper answers: the PC is on, only Autark is closed there – and Start is offered', async (t) => {
  const tower = pc('waits');
  page(t, [tower], { 'devices.waiting': () => ({ waiting: true }) });
  assert.deepEqual(startView(tower), { button: true, busy: false }, 'not known yet: nothing is claimed');
  assert.deepEqual(await Promise.all([askWaiting('waits'), askWaiting('waits')]), [true, true]);
  assert.equal(asked('waits'), 1, 'two views share one question');
  assert.deepEqual(startView(tower), { button: true, busy: false, waiting: true });
});

test('nobody answers, or the question fails: known as "nobody" or not known at all; Start stays', async (t) => {
  const tower = pc('silent');
  page(t, [tower]);
  await askWaiting('silent');
  assert.deepEqual(startView(tower), { button: true, busy: false, waiting: false });
  answers['devices.waiting'] = () => { throw new RpcError({ code: 'unavailable', message: 'no' }); };
  assert.equal(await askWaiting('silent'), undefined);
  assert.deepEqual(startView(tower), { button: true, busy: false }, 'an old answer does not stay as a fact');
});

test('a view asks when it shows the PC and once more; a PC nobody answered for is never asked in a loop', async (t) => {
  page(t, [pc('looked')]);
  const stop = followWaiting(['looked']);
  await settle();
  assert.equal(asked('looked'), 1);
  t.mock.timers.tick(LOOK_AGAIN_MS);
  await settle();
  assert.equal(asked('looked'), 2, 'a PC that was just closing has its helper up by now');
  t.mock.timers.tick(60 * 60_000);
  await settle();
  assert.equal(asked('looked'), 2, 'an hour on the same page asks nothing more');
  stop();

  answers['devices.waiting'] = () => ({ waiting: true });
  const again = followWaiting(['looked']);
  await settle();
  t.mock.timers.tick(LOOK_AGAIN_MS);
  await settle();
  assert.equal(asked('looked'), 3, 'its helper answered: nothing to look for again');
  again();
  followWaiting(['looked'])();
  t.mock.timers.tick(LOOK_AGAIN_MS);
  assert.equal(asked('looked'), 3 + 1, 'a view that is gone asks no second time');
});

test('"the PC is on" is asked again while it stands in a view somebody can see, and goes with the helper', async (t) => {
  let there = true;
  page(t, [pc('stands')], { 'devices.waiting': () => ({ waiting: there }) });
  const seen = { visibilityState: 'visible', addEventListener: () => undefined, removeEventListener: () => undefined };
  Object.assign(globalThis, { document: seen });
  t.after(() => { delete (globalThis as { document?: unknown }).document; });
  const minute = async () => { t.mock.timers.tick(FRESH_MS); await settle(); };
  const stop = followWaiting(['stands']);
  await settle();
  await minute();
  assert.equal(asked('stands'), 2);
  seen.visibilityState = 'hidden';
  await minute();
  assert.equal(asked('stands'), 2, 'nobody looks: nothing is asked');
  seen.visibilityState = 'visible';
  there = false; // the PC was switched off
  await minute();
  assert.deepEqual(startView(pc('stands')), { button: true, busy: false, waiting: false }, 'the line changes by itself');
  for (let i = 0; i < 5; i += 1) await minute();
  assert.equal(asked('stands'), 3);
  there = true;
  await askWaiting('stands');
  stop();
  await minute();
  assert.equal(asked('stands'), 4, 'a view that is gone asks nothing');
});

test('several views of one PC do not add up their questions', async (t) => {
  page(t, [pc('seen-twice')], { 'devices.waiting': () => ({ waiting: true }) });
  const after = async (ms: number) => { t.mock.timers.tick(ms); await settle(); };
  const chat = followWaiting(['seen-twice']);
  await settle();
  await after(ASK_PAUSE_MS + 1_000);
  const settings = followWaiting(['seen-twice']);
  await settle();
  assert.equal(asked('seen-twice'), 2);
  await after(FRESH_MS - ASK_PAUSE_MS - 1_000); // the chat's minute
  assert.equal(asked('seen-twice'), 3);
  await after(ASK_PAUSE_MS + 1_000); // the settings' minute
  assert.equal(asked('seen-twice'), 3, 'the chat asked just now');
  chat();
  settings();
});

test('from chat to chat a PC is asked about at most once in 15 s; after a reconnect, or when it was back in between, at once', async (t) => {
  const tower = pc('chats');
  page(t, [tower]);
  const view = async () => { followWaiting(['chats'])(); await settle(); };
  await view();
  t.mock.timers.tick(ASK_PAUSE_MS - 1);
  await view();
  assert.equal(asked('chats'), 1);
  t.mock.timers.tick(1);
  answers['devices.waiting'] = () => { rpc.status.value = 'closed'; throw new RpcError({ code: 'unavailable', message: 'the connection went' }); };
  await view();
  rpc.status.value = 'open';
  answers['devices.waiting'] = () => ({ waiting: false });
  await view();
  assert.equal(asked('chats'), 3, 'the connection went, not the PC');
  const run = startPc(tower);
  await settle();
  online('chats');
  await run;
  shown.value = [tower];
  await view();
  assert.equal(asked('chats'), 4, 'it was back: what was asked before is over');
});

test('only PCs that can be started are asked about, and only by a session that may', (t) => {
  const mine = pc('mine');
  const list = [mine, pc('on', { status: 'online' }), pc('staff', { personId: 'pe_1' }), pc('joined', { joinedAs: 'employee' }), pc('old', { caps: {} }), pc('laptop', { self: true })];
  page(t, list);
  assert.equal(askable(list), 'mine');
  session.value = phone('devices.list', 'devices.wake');
  assert.equal(askable(list), '', 'an older PC knows no devices.waiting');
  assert.deepEqual(startView(mine), { button: true, busy: false }, 'its Start works all the same');
  rpc.status.value = 'closed';
  session.value = OWNER;
  assert.equal(askable(list), '', 'no connection');
});

test('an employee\'s PC, a PC I joined as an employee and a session that may not start it: no button', (t) => {
  page(t, []);
  for (const extra of [{ personId: 'pe_1' }, { joinedAs: 'employee' as const }, { status: 'online' as const }, { caps: {} }]) {
    assert.deepEqual(startView(pc('none', extra)), { button: false, busy: false }, JSON.stringify(extra));
  }
  session.value = phone('devices.list');
  assert.deepEqual(startView(pc('none')), { button: false, busy: false }, 'plain LAN http, a colleague');
});

test('Start: "Starting…" at rest until the PC is online, then nothing is left of it', async (t) => {
  const tower = pc('starts');
  page(t, [tower], { 'devices.waiting': () => ({ waiting: true }) });
  await askWaiting('starts');
  const run = startPc(tower);
  await settle();
  assert.deepEqual(startView(tower), { button: true, busy: true, waiting: true });
  await startPc(tower);
  assert.equal(calls.filter((call) => call === 'devices.wake starts').length, 1, 'a second press meanwhile starts nothing');
  t.mock.timers.tick(ONLINE_WAIT_MS - 1);
  online('starts');
  await run;
  assert.deepEqual(startView(tower), { button: true, busy: false }, 'no answer, no error left over');
});

test('not online within 90 s: one sentence with what is known, and Start again', async (t) => {
  const late = async (id: string, waiting: () => unknown, wake: () => unknown) => {
    const tower = pc(id);
    shown.value = [tower];
    Object.assign(answers, { 'devices.waiting': waiting, 'devices.wake': wake });
    const run = startPc(tower);
    await settle();
    t.mock.timers.tick(ONLINE_WAIT_MS);
    await run;
    const { button, busy, error } = startView(tower);
    assert.deepEqual([button, busy], [true, false]);
    return error;
  };
  page(t, []);
  assert.equal(await late('still', () => ({ waiting: true }), () => ({ ok: true })), 'Autark did not start on Tower. Try again, or open it there.', 'its helper still waits');
  assert.equal(await late('taken', () => ({ waiting: false }), () => ({ ok: true })), 'Autark was started on Tower, but Tower has not connected yet.');
  assert.equal(await late('packet', () => ({ waiting: false }), () => ({ ok: true, packet: true })), 'Tower did not answer within 90 seconds. It may be off, asleep or offline.', 'a packet into the network proves nothing');
  assert.equal(await late('both', () => ({ waiting: false }), () => ({ ok: true, packet: true, helper: true })), 'Autark was started on Tower, but Tower has not connected yet.', 'its helper took the start');
  assert.equal(await late('sent', () => ({ waiting: false }), () => ({ ok: true, packet: true, by: ['Desk', 'Laptop'] })),
    'Desk and Laptop sent a wake-up signal, but Tower did not answer within 90 seconds. It may have no power or network, or not be set up to wake.', 'who tried, and what may be missing');
  assert.equal(await late('hung', () => ({ waiting: true }), () => ({ ok: true, packet: true, by: ['Desk'] })), 'Autark did not start on Tower. Try again, or open it there.', 'its helper waits by now: the PC is on');
  assert.doesNotMatch([lateText('Tower', true, true), lateText('Tower', false, true), lateText('Tower', undefined, false), lateText('Tower', false, false, ['Desk']), elsewhereText('Tower', ['Desk'])].join(' '), /Tower is off/);
});

test('the signal went out only where the PC is not: said at once, nobody waits 90 s for it', async (t) => {
  const tower = pc('elsewhere');
  page(t, [tower], { 'devices.wake': () => ({ ok: true, packet: true, by: ['Desk'], there: false }) });
  await startPc(tower);
  assert.deepEqual(startView(tower), { button: true, busy: false, waiting: false, error: 'Desk sent a wake-up signal, but it only works in the same network, and none of your PCs that are on seems to be where Tower is.' });
});

test('a start that is refused, or has no meeting server: its real reason at once', async (t) => {
  const tower = pc('refused');
  page(t, [tower], { 'devices.wake': () => { throw new RpcError({ code: 'forbidden', message: 'Tower did not accept the start.' }); } });
  await startPc(tower);
  assert.deepEqual(startView(tower), { button: true, busy: false, waiting: false, error: 'Tower did not accept the start.' });
  answers['devices.wake'] = () => { throw new RpcError({ code: 'unavailable', message: 'Starting goes through the meeting server, and this PC is not connected to one.' }); };
  await startPc(tower);
  assert.equal(startView(tower).error, 'Starting goes through the meeting server, and this PC is not connected to one.');
  answers['devices.wake'] = () => { throw new RpcError({ code: 'unavailable', message: 'no sentence' }); };
  await startPc(tower);
  assert.equal(startView(tower).error, 'no sentence.', 'it stands beside other sentences');
  forgetFailure('refused');
  assert.equal(startView(tower).error, undefined);
});

test('an old reason goes when the page looks again', async (t) => {
  const tower = pc('older');
  page(t, [tower], { 'devices.wake': () => { throw new RpcError({ code: 'forbidden', message: 'Tower did not accept the start.' }); } });
  await startPc(tower);
  t.mock.timers.tick(FRESH_MS - 1);
  followWaiting(['older'])();
  assert.ok(startView(tower).error, 'still about now');
  t.mock.timers.tick(1);
  followWaiting(['older'])();
  assert.equal(startView(tower).error, undefined);
});

test('two PCs start side by side', async (t) => {
  const [one, two] = [pc('one'), pc('two')];
  page(t, [one, two]);
  const runs = [startPc(one), startPc(two)];
  await settle();
  assert.deepEqual([startView(one).busy, startView(two).busy], [true, true]);
  online('two');
  await runs[1];
  assert.deepEqual([startView(one).busy, startView(two).busy], [true, false]);
  online('one');
  await runs[0];
});

test('a phone with no PC: the start goes over its own link; only a list from after the reconnect says the PC is online', async (t) => {
  const tower = pc('phoned');
  page(t, [{ ...tower, status: 'online' }]); // the list of before the PC was closed
  rpc.status.value = 'closed';
  const woken: string[] = [];
  const deps: WakeDeps = { open: () => rpc.status.peek() === 'open', call: async () => { throw new Error('no PC to ask'); }, own: 'android', android: async (device) => { woken.push(device.id); } };
  let done = false;
  const run = startPc(tower, deps).then(() => { done = true; });
  await settle();
  assert.deepEqual(woken, ['phoned']);
  rpc.status.value = 'open';
  await settle();
  assert.equal(done, false, 'the old list still says online: no proof');
  shown.value = [{ ...tower, self: true, status: 'online' }]; // the PC this phone rides now is the started one
  await run;
  assert.equal(startView(tower).busy, false);
  assert.equal(startView(tower).error, undefined);
});

// Last: from here on this file runs as a phone app (the app's 'status' is heard once per page life).
test('the phone\'s connection line: Start only in an app that said it can; an older app shows none', async (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!;
  t.after(() => { Object.defineProperty(globalThis, 'navigator', before); });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Mozilla/5.0 AutarkAndroid/2.1' } });
  const channel = new MessageChannel();
  const said: Array<Record<string, unknown>> = [];
  channel.port2.onmessage = (event: MessageEvent) => { said.push(JSON.parse(String(event.data)) as Record<string, unknown>); };
  adoptPort(channel.port1);
  t.after(() => { resetNativePort(); channel.port2.close(); });
  const status = async (msg: Record<string, unknown>) => { channel.port2.postMessage(JSON.stringify({ t: 'status', ...msg })); await new Promise((resolve) => setTimeout(resolve, 20)); };
  const tower = pc('line');
  session.value = OWNER;
  rpc.status.value = 'closed';
  t.after(() => { session.value = null; rpc.status.value = 'connecting'; });

  await status({ connected: false });
  const view = computed(() => startView(tower)); // the first ask for the app's way comes from inside a computed
  assert.deepEqual(view.value, { button: false, busy: false }, 'an older phone app: no button');
  await status({ connected: false, wake: true });
  assert.deepEqual(view.value, { button: true, busy: false }, 'it says so: the button comes by itself');

  const kept: string[][] = [];
  const stop = watchKept((list) => kept.push(list.map((device) => device.id)));
  t.after(stop);
  assert.deepEqual(kept, [], 'not connected: the list is an old one');
  shown.value = [tower];
  listRead.value = true;
  rpc.status.value = 'open';
  assert.deepEqual(kept, [['line']], 'connected: the list the next outage needs is kept');
  shown.value = [{ ...tower, status: 'online', lastSeenAt: 5 }];
  assert.equal(kept.length, 1, 'nothing a start needs changed');
  shown.value = [{ ...tower, caps: { wakeKey: 'n'.repeat(43) } }];
  assert.equal(kept.length, 2, 'a new key is kept');
  t.after(() => { shown.value = []; listRead.value = false; loaded.value = false; cachedAt.value = null; systemInfo.value = null; down.value = false; });

  rpc.status.value = 'closed';
  down.value = true;
  assert.equal(connectionStart.value, null, 'no kept list yet: nothing to start');
  CONNECTION_ACTIONS.start?.();
  assert.deepEqual(said, [], 'and nothing is asked of the app');
  down.value = false;

  // the whole way: away for its grace, Start on the line, the app wakes the PC, the PC answers
  const g = globalThis as unknown as { indexedDB?: unknown };
  g.indexedDB = keptStore({ v: 1, at: 1, list: [{ ...tower, self: true, status: 'online' }] });
  t.after(() => { delete g.indexedDB; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const turn = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
  const watch = watchConnection(rpc.status);
  t.after(watch);
  t.mock.timers.tick(COLD_GRACE_MS);
  await turn();
  assert.equal(connectionStart.value, 'offered');
  assert.match(connectionAway.value ?? '', /^Your PC not reachable · reconnecting by itself/);
  CONNECTION_ACTIONS.start?.();
  CONNECTION_ACTIONS.start?.();
  await turn();
  assert.deepEqual(said, [{ t: 'wake', id: 'line', key: 'k'.repeat(43), name: 'Tower' }], 'asked once');
  assert.deepEqual([connectionStart.value, connectionAway.value], ['busy', 'Starting Autark on your PC…']);
  channel.port2.postMessage(JSON.stringify({ t: 'woken', id: 'line', error: 'Tower does not answer.' }));
  await turn();
  assert.equal(connectionStart.value, null, 'the reason and its Start are the status line\'s, not the header\'s');
  assert.match(connectionAway.value ?? '', /reconnecting by itself/);
  const failed = connectionFacts({ status: rpc.status.value, loaded: true, loadError: null });
  assert.equal(connectionLine({ ...failed, chatOpen: true }, CONNECTION_ACTIONS)?.text, 'Tower does not answer.');
  CONNECTION_ACTIONS.letGo?.();
  assert.equal(connectionStart.value, 'offered', 'closed: the header offers it again');
  CONNECTION_ACTIONS.start?.();
  await turn();
  channel.port2.postMessage(JSON.stringify({ t: 'woken', id: 'line' }));
  await turn();
  assert.equal(connectionStart.value, 'busy', 'taken: it is starting');
  rpc.status.value = 'open';
  shown.value = [{ ...tower, self: true, status: 'online' }];
  await turn();
  assert.deepEqual([connectionStart.value, connectionAway.value], [null, null], 'the PC is back: the line is gone');
  rpc.status.value = 'closed';
  t.mock.timers.tick(DOWN_GRACE_MS);
  await turn();
  assert.equal(connectionStart.value, 'offered', 'the next outage begins without the last one\'s words');
  assert.match(connectionAway.value ?? '', /reconnecting by itself/);
});

/** An IndexedDB whose store holds this one value (pwa/idb.ts idbGet). */
function keptStore(value: unknown): unknown {
  const request = (result: unknown) => { const req: { result: unknown; onsuccess?: () => void } = { result }; queueMicrotask(() => req.onsuccess?.()); return req; };
  const db = { transaction: () => ({ objectStore: () => ({ get: () => request(value) }) }), close: () => undefined };
  return { open: () => request(db) };
}
