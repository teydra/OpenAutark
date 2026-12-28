// B-084 reconnect on the phone (src/ui/lib/rpc.ts): a socket that does not open within 5 s (OPEN_LIMIT_MS) is given up (a
// dead tunnel would keep it 'connecting' for minutes and block every resume check); a page coming back replaces a connect
// attempt older than that even when a sleeping phone froze its timer; refresh() (pull-down) connects at once when not open and,
// on an open socket, reloads everything (rpc.open) once the probe answers; the Android app's
// native `resume` message run the same check. The Android app's replacement channel can already be up before RPC asks
// for it; the replayed state must open the socket and send the queued call. The older rules: rpc-alive.test.ts.
// Owns: these assertions with fake sockets and a fake app port. Never: a real browser, phone or runtime.

import { mock, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { OLDEST_PC } from '../../../src/ui/lib/pc-floor.ts';

interface Frame { id?: number; method?: string; params?: { topics?: string[] } }

class FakeSocket {
  static all: FakeSocket[] = [];
  readonly sent: Frame[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  constructor() { FakeSocket.all.push(this); }
  send(data: string) {
    const frame = JSON.parse(data) as Frame;
    // the version ask right behind the Hello (lib/rpc.ts): a fitting PC answers at once
    if (frame.method === 'system.info') { this.onmessage?.({ data: JSON.stringify({ id: frame.id, result: { version: OLDEST_PC, deviceName: 'PC' } }) }); return; }
    this.sent.push(frame);
  }
  close() { this.closed = true; }
  probes(): Frame[] { return this.sent.filter((frame) => frame.method === 'events.subscribe' && frame.params?.topics?.length === 0); }
  answer(id: number | undefined) { this.onmessage?.({ data: JSON.stringify({ id, result: { kind: 'device', capabilities: [], secure: true, allowedMethods: [] } }) }); }
}

type RpcModule = typeof import('../../../src/ui/lib/rpc.ts');

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const last = () => FakeSocket.all[FakeSocket.all.length - 1];
let instance = 0;

async function page(t: TestContext, agent?: string) {
  const globals = globalThis as Record<string, unknown>;
  const keys = ['window', 'document', 'location', 'history', 'WebSocket'] as const;
  const saved = keys.map((key) => [key, globals[key]] as const);
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  if (agent) Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: agent } });
  const win: Record<string, unknown> = { addEventListener: () => undefined };
  globals.window = win;
  globals.document = { visibilityState: 'visible', addEventListener: () => undefined };
  globals.location = { protocol: 'https:', host: 'phone.test', hash: '', pathname: '/', search: '' };
  globals.history = { replaceState: () => undefined };
  globals.WebSocket = FakeSocket;
  FakeSocket.all = [];
  resetNativePort();
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.after(() => {
    mock.timers.reset();
    resetNativePort();
    if (agent && navigator) Object.defineProperty(globalThis, 'navigator', navigator);
    else if (agent) delete globals.navigator;
    for (const [key, value] of saved) {
      if (value === undefined) delete globals[key];
      else globals[key] = value;
    }
  });
  const mod = (await import(new URL(`../../../src/ui/lib/rpc.ts?reconnect-${instance++}`, import.meta.url).href)) as RpcModule;
  const opened = async () => { const socket = last(); socket.onopen!(); await flush(); return socket; };
  let reloads = 0;
  mod.rpc.onOpen(() => { reloads += 1; });
  mod.rpc.start();
  return { mod, rpc: mod.rpc, win, opened, reloads: () => reloads };
}

test('a microphone turn never waits for a new connection, but a stop still goes out', async (t) => {
  const { rpc, opened } = await page(t);
  const grant = { conversationId: 'ch_room', callId: 'call_1', ticket: 'consent_123456' };
  const sent = rpc.call('calls.roomSpeech', { ...grant, action: 'turn', epoch: 1, wav: 'audio' });
  const stop = rpc.call('calls.roomSpeech', { ...grant, action: 'stop' });
  await assert.rejects(sent);
  const socket = await opened();
  const frames = socket.sent.filter((frame) => frame.method === 'calls.roomSpeech');
  assert.deepEqual(frames.map((frame) => frame.params), [{ ...grant, action: 'stop' }]);
  socket.onmessage!({ data: JSON.stringify({ id: frames[0]!.id, result: { active: false } }) });
  assert.equal((await stop).active, false);
});

test('a socket that does not open within 5 s is given up; the next try goes out at once', async (t) => {
  const { rpc } = await page(t);
  const stuck = last();
  mock.timers.tick(4_999);
  assert.equal(stuck.closed, false);
  assert.equal(rpc.status.value, 'connecting');
  mock.timers.tick(1);
  await flush();
  assert.equal(stuck.closed, true, 'given up after 5 s (OPEN_LIMIT_MS)');
  assert.equal(stuck.onopen, null, 'a late open of it changes nothing');
  assert.equal(rpc.status.value, 'closed');
  mock.timers.tick(0);
  assert.equal(FakeSocket.all.length, 2, 'the next try without a wait');
});

test('a page coming back replaces an attempt older than 5 s whose timer a sleeping phone froze; a young one stays', async (t) => {
  const { mod, rpc, opened } = await page(t);
  const first = last();
  mock.timers.setTime(3_000); // no timer fires: the phone slept
  mod.checkAlive();
  assert.equal(FakeSocket.all.length, 1, 'a 3 s old attempt goes on');
  mock.timers.setTime(6_000);
  mod.checkAlive();
  assert.equal(FakeSocket.all.length, 2, 'a 6 s old attempt is replaced at once');
  assert.equal(first.closed, true);
  await flush();
  assert.equal(rpc.status.value, 'connecting', 'the given-up attempt settling late changes nothing');
  await opened();
  assert.equal(rpc.status.value, 'open');
  mock.timers.tick(10_000);
  assert.equal(FakeSocket.all.length, 2, 'no timer of the old attempt fires later');
});

test('refresh: not open connects at once (a young attempt goes on); open probes and reloads once it answers', async (t) => {
  const { mod, rpc, opened, reloads } = await page(t);
  mod.refresh();
  assert.equal(FakeSocket.all.length, 1, 'a pull leaves a young attempt alone, like a resume');
  mock.timers.setTime(6_000); // no timer fires: the phone slept
  mod.refresh();
  assert.equal(FakeSocket.all.length, 2, 'an attempt older than 5 s is replaced at once');
  const socket = await opened();
  assert.equal(reloads(), 1, 'the fresh open reloads');

  mod.refresh();
  assert.equal(socket.probes().length, 1);
  socket.answer(socket.probes()[0].id);
  await flush();
  assert.equal(reloads(), 2, 'the answer reloads everything (rpc.open → loadAll)');
  assert.equal(FakeSocket.all.length, 2, 'a live socket stays');

  mod.checkAlive(); // a resume probe is running when the pull comes: one probe, its answer reloads
  mod.refresh();
  assert.equal(socket.probes().length, 2);
  socket.answer(socket.probes()[1].id);
  await flush();
  assert.equal(reloads(), 3);

  mod.checkAlive(); // a plain resume check reloads nothing
  socket.answer(socket.probes()[2].id);
  await flush();
  assert.equal(reloads(), 3);

  socket.onclose!({ code: 1006 });
  assert.equal(rpc.status.value, 'closed');
  mod.refresh();
  assert.equal(FakeSocket.all.length, 3, 'closed: a new socket right away');
});

test('refresh after a resume while closed: one reopen, not two', async (t) => {
  const { mod, rpc, opened } = await page(t);
  const socket = await opened();
  socket.onclose!({ code: 1006 }); // dropped while the phone slept; the first attempt is due at once
  mock.timers.tick(0);
  last().onclose!({ code: 1006 }); // it failed: the next waits a step
  await flush();
  assert.equal(FakeSocket.all.length, 2);
  mod.checkAlive(); // the page comes back
  mod.refresh(); // and the person pulls down at once
  mod.checkAlive();
  assert.equal(FakeSocket.all.length, 3, 'one reopen');
  await opened();
  assert.equal(rpc.status.value, 'open');
});

test('the app\'s native resume runs the liveness check', async (t) => {
  const { mod, opened } = await page(t);
  const socket = await opened();
  const port = { onmessage: null as ((event: { data: string }) => void) | null, postMessage: () => undefined, close: () => undefined };
  adoptPort(port as unknown as MessagePort);
  port.onmessage!({ data: JSON.stringify({ t: 'resume' }) });
  assert.equal(socket.probes().length, 1, 'resume probes the open socket');
  mock.timers.tick(3_000);
  assert.equal(FakeSocket.all.length, 2, 'no answer: replaced');
});

test('Android RPC reconnects to an already-open replacement channel and flushes a queued line', async (t) => {
  const { rpc, reloads } = await page(t, 'AutarkAndroid/0.3.28');
  let channel = 'A';
  const sent: Array<{ channel: string; frame: { id: number; method: string; params?: unknown } }> = [];
  const port = {
    onmessage: null as ((event: { data: string }) => void) | null,
    postMessage(data: string) { sent.push({ channel, frame: JSON.parse(data).f }); },
    close() {},
  };
  adoptPort(port as unknown as MessagePort);
  const fromApp = (data: object) => port.onmessage!({ data: JSON.stringify(data) });
  const up = () => fromApp({ t: 'link.state', up: true, pc: 'Test PC' });
  const answer = (id: number, result: object) => fromApp({ t: 'link', f: { id, result } });
  const info = { version: OLDEST_PC, deviceName: 'Test PC' };

  up();
  await flush();
  assert.equal(sent.at(-1)?.frame.method, 'system.info');
  answer(sent.at(-1)!.frame.id, info);
  await flush();
  assert.equal(rpc.status.peek(), 'open');

  mock.timers.tick(85);
  fromApp({ t: 'link.state', up: false });
  assert.equal(rpc.status.peek(), 'closed');
  const line = { conversationId: 'ch_test', body: 'Test line', clientId: 'msg_test' };
  const sending = rpc.call('messages.send', line);
  assert.deepEqual(sent.map(({ channel, frame }) => [channel, frame.method]), [['A', 'system.info']]);

  channel = 'B';
  up(); // B is live before the next socket subscribes: only the replayed link.state can open it.
  mock.timers.tick(0);
  await flush();
  assert.deepEqual(sent.map(({ channel, frame }) => [channel, frame.method]), [['A', 'system.info'], ['B', 'system.info']]);
  answer(sent.at(-1)!.frame.id, info);
  await flush();

  assert.equal(rpc.status.peek(), 'open');
  assert.equal(reloads(), 2);
  assert.equal(sent.length, 3);
  assert.equal(sent[2].channel, 'B');
  assert.equal(sent[2].frame.method, 'messages.send');
  assert.deepEqual(sent[2].frame.params, line);
  const saved = { id: line.clientId, body: line.body };
  answer(sent[2].frame.id, saved);
  assert.deepEqual(await sending, saved);
});
