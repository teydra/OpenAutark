import os from 'node:os';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IPC } from '../../../src/shared/api/desktop.ts';
import type { RuntimeStatus } from '../../../src/shared/api/desktop.ts';
import type { MainToRuntime } from '../../../src/shared/api/host-bridge.ts';
import { parseMainMessage } from '../../../src/shared/api/host-bridge.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import { RendererLink } from '../../../src/main/renderer-link.ts';
import { RuntimeLink, runtimeEnv } from '../../../src/main/runtime-link.ts';
import type { RuntimeHostLike } from '../../../src/main/runtime-link.ts';
import type { PortLike } from '../../../src/main/runtime/rpc-client.ts';
import { DEFAULT_DESKTOP_PREFERENCES, SettingsView, changedPreferences } from '../../../src/main/settings-view.ts';
import type { SettingsRpc } from '../../../src/main/settings-view.ts';

/** Manual timers: tests fire them explicitly. */
function timers() {
  const pending = new Map<number, () => void>();
  let next = 1;
  return {
    setTimer: (fn: () => void) => { const id = next++; pending.set(id, fn); return id; },
    clearTimer: (id: unknown) => { pending.delete(id as number); },
    fireAll: () => { for (const [id, fn] of [...pending]) { pending.delete(id); fn(); } },
    get size() { return pending.size; },
  };
}

function contents(id = 5) {
  const sent: Array<[string, ...unknown[]]> = [], throttled: boolean[] = [];
  let destroyed = false;
  return { id, sent, throttled, getOSProcessId: () => 0, setBackgroundThrottling: (allowed: boolean) => { throttled.push(allowed); }, isDestroyed: () => destroyed, destroy: () => { destroyed = true; }, send: (channel: string, ...args: unknown[]) => { sent.push([channel, ...args]); } };
}

test('renderer link: pushes only to a live page, queues navigate until the page loaded', () => {
  const loaded: string[] = [];
  const link = new RendererLink({ onLoaded: () => loaded.push('loaded') });
  link.send(IPC.updateState, { status: 'idle' }); // no window: dropped
  link.sendWhenLoaded(IPC.navigate, { conversationId: 'ch_01jab3k9z7mx2c4q' });
  const page = contents();
  link.attach(page);
  assert.equal(link.contentsId, 5);
  assert.deepEqual(page.sent, []);
  link.finishedLoading();
  assert.deepEqual(loaded, ['loaded']);
  assert.deepEqual(page.sent, [[IPC.navigate, { conversationId: 'ch_01jab3k9z7mx2c4q' }]]);
  page.destroy();
  assert.equal(link.contentsId, null, 'destroyed window is not trusted any more');
});

test('renderer link: restart readiness and the prepare-restart ack', async () => {
  const t = timers();
  let changes = 0;
  const link = new RendererLink({ onReadyChange: () => { changes++; }, setTimer: t.setTimer, clearTimer: t.clearTimer });
  assert.equal(link.rendererReady, true, 'no window: nothing to lose');
  assert.equal(await link.prepareRestart(1000), true);
  const page = contents();
  link.attach(page);
  assert.equal(link.rendererReady, false, 'loading page is not ready');
  link.finishedLoading();
  link.setReady(true);
  assert.equal(link.rendererReady, true);
  link.loading(); // reload
  assert.equal(link.rendererReady, false);
  link.finishedLoading();

  const confirmed = link.prepareRestart(1000);
  const [, requestId] = page.sent.at(-1) as [string, number];
  assert.equal(page.sent.at(-1)![0], IPC.prepareRestart);
  link.ack(requestId, true);
  assert.equal(await confirmed, true);

  const refused = link.prepareRestart(1000);
  link.ack((page.sent.at(-1) as [string, number])[1], false);
  assert.equal(await refused, false);

  const silent = link.prepareRestart(1000);
  t.fireAll();
  assert.equal(await silent, false, 'timeout = not confirmed');

  const closing = link.prepareRestart(1000);
  link.detach();
  assert.equal(await closing, true, 'window gone: nothing left to flush');
  assert.ok(changes >= 3);
});

test('renderer link: the page runs at full speed while its drafts are awaited, and as before afterwards', async () => {
  const t = timers();
  const link = new RendererLink({ setTimer: t.setTimer, clearTimer: t.clearTimer });
  const page = contents();
  const speedAtRequest: Array<boolean | undefined> = [];
  const send = page.send;
  page.send = (channel, ...args) => { if (channel === IPC.prepareRestart) speedAtRequest.push(page.throttled.at(-1)); send(channel, ...args); };
  const id = () => (page.sent.at(-1) as [string, number])[1];
  link.attach(page);
  link.finishedLoading();

  const confirmed = link.prepareRestart(1000);
  assert.deepEqual(speedAtRequest, [false], 'lifted before the page is asked');
  link.ack(id(), true);
  await confirmed;
  assert.deepEqual(page.throttled, [false, true]);

  const silent = link.prepareRestart(1000);
  t.fireAll();
  await silent;
  assert.deepEqual(page.throttled, [false, true, false, true], 'a timeout puts it back too');

  page.throttled.length = 0;
  link.setVoiceLive(true);
  const inCall = link.prepareRestart(1000);
  link.ack(id(), true);
  await inCall;
  assert.deepEqual(page.throttled, [false], 'a call keeps its full speed after the answer');
  const ending = link.prepareRestart(1000);
  link.setVoiceLive(false);
  assert.deepEqual(page.throttled, [false], 'the call ended, the answer is still awaited');
  link.ack(id(), true);
  await ending;
  assert.deepEqual(page.throttled, [false, true]);
});

test("renderer link: the page's process is above normal while its drafts are awaited, and as before afterwards", async () => {
  const t = timers();
  const { PRIORITY_ABOVE_NORMAL: high, PRIORITY_LOW: low, PRIORITY_NORMAL: normal } = os.constants.priority;
  let now: number = low;
  let allowed = true;
  const link = new RendererLink({ setTimer: t.setTimer, clearTimer: t.clearTimer, priorities: {
    get: pid => { assert.equal(pid, 4711); return now; },
    set: (pid, priority) => { assert.equal(pid, 4711); if (!allowed) throw new Error('EACCES'); now = priority; },
  } });
  const page = contents();
  page.getOSProcessId = () => 4711;
  const atRequest: number[] = [];
  const send = page.send;
  page.send = (channel, ...args) => { if (channel === IPC.prepareRestart) atRequest.push(now); send(channel, ...args); };
  const id = () => (page.sent.at(-1) as [string, number])[1];
  link.attach(page);
  link.finishedLoading();
  link.setVoiceLive(true);
  assert.equal(now, low, 'a call alone raises nothing');
  link.setVoiceLive(false);

  const confirmed = link.prepareRestart(1000);
  link.ack(id(), true);
  await confirmed;
  assert.deepEqual(atRequest, [high], 'raised before the page is asked');
  assert.equal(now, low);

  const silent = link.prepareRestart(1000);
  assert.equal(now, high);
  t.fireAll();
  assert.equal(await silent, false);
  assert.equal(now, low, 'a timeout puts it back too');

  const first = link.prepareRestart(1000), firstId = id();
  const second = link.prepareRestart(1000);
  link.ack(firstId, true);
  await first;
  assert.equal(now, high, 'the second answer is still awaited');
  link.ack(id(), true);
  await second;
  assert.equal(now, low);

  const shown = link.prepareRestart(1000);
  now = normal; // Chromium: the window came to the front
  link.ack(id(), true);
  await shown;
  assert.equal(now, normal, 'what Chromium set meanwhile stays');

  allowed = false;
  const asItIs = link.prepareRestart(1000);
  link.ack(id(), true);
  assert.equal(await asItIs, true, 'where the system refuses, the page is asked all the same');
});

test('renderer link: the log tells a refusal from a missing answer, and names the steps the page began', async () => {
  const t = timers();
  const lines: string[] = [];
  let clock = 0;
  const link = new RendererLink({ setTimer: t.setTimer, clearTimer: t.clearTimer, now: () => clock, log: line => lines.push(line) });
  const page = contents();
  const id = () => (page.sent.at(-1) as [string, number])[1];
  link.attach(page);
  link.finishedLoading();

  const fine = link.prepareRestart(8000);
  link.step(id(), 'heard');
  link.ack(id(), true);
  await fine;
  assert.deepEqual(lines, [], 'a confirmation in time is not worth a line');

  const refused = link.prepareRestart(8000);
  clock = 40;
  link.step(id(), 'open chat');
  clock = 90;
  link.ack(id(), false);
  await refused;
  assert.deepEqual(lines.splice(0), ['drafts before a restart: the window refused (90 ms); steps begun: open chat at 40 ms']);

  clock = 0;
  const silent = link.prepareRestart(8000);
  const late = id();
  clock = 12;
  link.step(late, 'heard');
  link.step(late, 'task line');
  clock = 8000;
  t.fireAll();
  assert.equal(await silent, false);
  clock = 9500;
  link.step(late, 'open chat');
  clock = 9600;
  link.ack(late, true);
  link.ack(late, true);
  assert.deepEqual(lines, [
    'drafts before a restart: the window gave no answer (8000 ms); steps begun: heard at 12 ms, task line at 12 ms',
    'drafts before a restart: the window confirmed too late (9600 ms); steps begun: heard at 12 ms, task line at 12 ms, open chat at 9500 ms',
  ]);
});

class FakeHost implements RuntimeHostLike<PortLike> {
  isUp = false;
  child = false;
  sent: MainToRuntime[] = [];
  connects: string[] = [];
  started = 0;
  start() { this.started++; this.child = true; }
  connect(client: 'desktop' | 'main'): PortLike | null {
    if (!this.child) return null;
    this.connects.push(client);
    return { postMessage() {}, on() { return this; }, start() {}, close() {} };
  }
  send(message: MainToRuntime) { this.sent.push(message); }
  async stop() { this.child = false; }
}

test('runtime link: desktop ports wait for a restarting runtime, main RPC re-attaches on up', async () => {
  const t = timers();
  const link = new RuntimeLink<PortLike>({ setTimer: t.setTimer, clearTimer: t.clearTimer });
  const host = new FakeHost();
  link.bind(host);
  const statuses: RuntimeStatus[] = [];
  link.onChange(status => statuses.push(status));

  const early = link.desktopPort(); // before start: no process yet
  link.start();
  link.handleStatus({ state: 'starting' });
  link.handleStatus({ state: 'up' });
  assert.ok(await early, 'answered on up');
  assert.equal(link.rpc.connected, true, 'main RpcClient attached');
  assert.deepEqual(host.connects, ['main', 'desktop']);

  assert.ok(await link.desktopPort(), 'immediate while running');
  host.child = false;
  link.handleStatus({ state: 'restarting', inMs: 1000 });
  assert.equal(link.rpc.connected, false);
  const waiting = link.desktopPort();
  link.handleStatus({ state: 'stopped' });
  assert.equal(await waiting, null, 'stopped: no port');
  assert.equal(await link.desktopPort(), null);

  const timedOut = link.desktopPort();
  link.handleStatus({ state: 'restarting', inMs: 1000 });
  const pending = link.desktopPort();
  t.fireAll();
  assert.equal(await pending, null, 'gives up after the wait');
  assert.equal(await timedOut, null);

  link.power('resume');
  link.event('update.state', { status: 'idle', version: '1', percent: 0, automaticInstall: true });
  assert.deepEqual(host.sent.map(message => message.type), ['power', 'event']);
  assert.deepEqual(statuses.map(status => status.state), ['starting', 'up', 'restarting', 'stopped', 'restarting']);
});

test('host bridge: the runtime takes the power events, B-044 online among them, and drops unknown ones', () => {
  for (const event of ['resume', 'suspend', 'lock', 'unlock', 'online', 'ac', 'battery']) assert.deepEqual(parseMainMessage({ type: 'power', event }), { type: 'power', event });
  assert.equal(parseMainMessage({ type: 'power', event: 'offline' }), null);
});

function settings(prefs: Partial<Settings['preferences']> = {}): Settings {
  return { preferences: { ...DEFAULT_DESKTOP_PREFERENCES, ...prefs } } as unknown as Settings;
}

test('settings view: defaults before the runtime answers, change notification after', async () => {
  let stored = settings({ theme: 'dark' });
  let updatedListener: ((value: Settings) => void) | null = null;
  const topics: string[] = [];
  const rpc = {
    call: async (method: string, params?: unknown) => {
      if (method === 'settings.get') return stored;
      if (method === 'settings.update') { stored = settings({ ...stored.preferences, ...(params as { preferences: object }).preferences }); return stored; }
      throw new Error(method);
    },
    on: (_event: string, listener: (value: Settings) => void) => { updatedListener = listener; return () => {}; },
    subscribe: async (topic: string) => { topics.push(topic); return () => {}; },
  } as unknown as SettingsRpc;
  const view = new SettingsView(rpc);
  assert.deepEqual(view.preferences(), DEFAULT_DESKTOP_PREFERENCES);
  const seen: string[][] = [];
  view.onChange((next, previous) => seen.push(changedPreferences(next, previous)));
  await view.start();
  assert.deepEqual(topics, ['system']);
  assert.equal(view.preferences().theme, 'dark');
  assert.equal(seen[0].length, 2, 'first load reports everything');
  await view.update({ preferences: { openAtLogin: true } });
  assert.deepEqual(seen[1], ['openAtLogin']);
  updatedListener!(settings({ theme: 'light', openAtLogin: true }));
  assert.deepEqual(seen[2], ['theme']);
  assert.equal(view.preferences().openAtLogin, true);
  await view.start(); // a runtime restart: reload only, no second subscription
  assert.deepEqual(topics, ['system']);
});

test('runtime env: inherited, but never runs the runtime as plain node or with injected options', () => {
  const env = runtimeEnv({ PATH: '/bin', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--require evil.js', NO_AT_BRIDGE: '1', WORKFORCE_FAKE_ENGINE: '1' });
  assert.deepEqual(env, { PATH: '/bin', WORKFORCE_FAKE_ENGINE: '1' });
});
