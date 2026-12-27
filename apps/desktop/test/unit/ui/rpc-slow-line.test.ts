// A slow line is no dead one (lib/rpc.ts `patience`, 24.12.2026): past its daily budget the meeting server lets a device's bytes
// through at 16,000 a second instead of cutting it. One answer of 150 KB takes 9.4 s there, longer than the 4 + 3 s after
// which a page gives up a line without answers – it opened again, asked for everything again, and never got through.
// Here the real rpc.ts and the real phone link talk to a fake app whose line carries so many bytes a second, one frame after
// the other. The line outlives the page's socket, as the app's channel does: what was asked before still takes its time.
// Every load must come through, a dead line must be noticed as fast as ever, also right after a slow load.
// Owns: these assertions on fake time. Never: a real app, meeting server or runtime (its budget: apps/rendezvous).

import { mock, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { OLDEST_PC } from '../../../src/ui/lib/pc-floor.ts';

type RpcModule = typeof import('../../../src/ui/lib/rpc.ts');
type Get = (bytes: number) => Promise<unknown>;

const RATE = 16_000;
const KB = 1_000;
const STEP = 50;
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
let instance = 0;

/** A page in the phone app that runs `load` at every opening, on a line of RATE bytes a second. */
async function phone(t: TestContext, load: (get: Get) => Promise<unknown>) {
  const globals = globalThis as Record<string, unknown>;
  const keys = ['window', 'document', 'location', 'history'] as const;
  const saved = keys.map((key) => [key, globals[key]] as const);
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'AutarkAndroid/0.3.28' } });
  globals.window = { addEventListener: () => undefined };
  globals.document = { visibilityState: 'visible', addEventListener: () => undefined };
  globals.location = { protocol: 'https:', host: 'phone.test', hash: '', pathname: '/', search: '' };
  globals.history = { replaceState: () => undefined };
  resetNativePort();
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.after(() => {
    mock.timers.reset();
    resetNativePort();
    if (navigator) Object.defineProperty(globalThis, 'navigator', navigator); else delete globals.navigator;
    for (const [key, value] of saved) { if (value === undefined) delete globals[key]; else globals[key] = value; }
  });

  const line = { dead: false, ahead: 0, free: 0 };
  const under: Array<{ at: number; f: object }> = [];
  const down = (f: object, bytes: number) => {
    line.free = Math.max(line.free, Date.now()) + (bytes / RATE) * 1000;
    under.push({ at: line.free + line.ahead, f });
  };
  const opened: number[] = []; // when the page asked a fresh socket's PC for its version
  const port = {
    onmessage: null as ((event: { data: string }) => void) | null,
    close: () => undefined,
    postMessage: (data: string) => {
      const { t: type, f } = JSON.parse(data) as { t: string; f?: { id: number; method: string; params?: { bytes?: number } } };
      if (type !== 'link' || !f) return;
      if (f.method === 'system.info') opened.push(Date.now());
      if (line.dead) return;
      down({ id: f.id, result: f.method === 'system.info' ? { version: OLDEST_PC, deviceName: 'PC' } : { ok: true } }, f.params?.bytes ?? 100);
    },
  };
  const state = (up: boolean) => port.onmessage!({ data: JSON.stringify({ t: 'link.state', up, pc: 'PC' }) });
  adoptPort(port as never);
  const mod = (await import(new URL(`../../../src/ui/lib/rpc.ts?slow-${instance++}`, import.meta.url).href)) as RpcModule;
  const get: Get = (bytes) => mod.rpc.call('messages.list', { bytes } as never);
  const loads = { started: 0, done: [] as number[] };
  mod.rpc.onOpen(() => { loads.started += 1; void load(get).then(() => { loads.done.push(Date.now()); }, () => undefined); });
  mod.rpc.start();
  state(true);

  let beat = 15_000;
  /** Lets time pass until `done` or for `ms`. */
  const run = async (ms: number, done: () => boolean = () => false) => {
    for (const end = Date.now() + ms; Date.now() < end && !done();) {
      mock.timers.tick(STEP);
      if (Date.now() >= beat) { beat += 15_000; if (!line.dead) down({}, 10); }
      while (!line.dead && under.length && under[0].at <= Date.now()) {
        port.onmessage!({ data: JSON.stringify({ t: 'link', f: under.shift()!.f }) });
        await flush();
      }
      await flush();
    }
  };
  const loaded = (ms: number, times = 1) => run(ms, () => loads.done.length >= times);
  return { mod, get, line, state, opened, loads, run, loaded };
}

/** How long until the page opens again once the line is dead and something is asked. */
async function noticed(page: Awaited<ReturnType<typeof phone>>): Promise<number> {
  page.line.dead = true;
  const before = page.opened.length;
  const from = Date.now();
  void page.get(100).catch(() => undefined);
  await page.run(130_000, () => page.opened.length > before);
  return page.opened[before] - from;
}

for (const { kb, within, openings } of [
  { kb: 30, within: 2, openings: 1 },
  { kb: 150, within: 20, openings: 2 }, // 9.4 s for the answer
  { kb: 800, within: 105, openings: 2 }, // 50 s, twice: the one asked for first still has to go by
  { kb: 1_100, within: 145, openings: 2 }, // 69 s: longer than a silent minute, no beat comes past it
]) {
  test(`one answer of ${kb} KB at 16,000 bytes a second comes through`, async (t) => {
    const page = await phone(t, (get) => get(kb * KB));
    await page.loaded(600_000);
    t.diagnostic(`${kb} KB: loaded after ${(page.loads.done[0] ?? NaN) / 1000} s, ${page.loads.started} loads, versions asked at ${page.opened.map((at) => Math.round(at / 1000)).join(', ')} s`);
    assert.equal(page.loads.done.length, 1, 'loaded');
    assert.ok(page.loads.done[0] <= within * 1000, `within ${within} s`);
    assert.equal(page.loads.started, openings, 'everything was asked for so many times');
    await page.run(60_000);
    assert.equal(page.loads.started, openings, 'and then it rests');
  });
}

test('a small answer first, then one that takes just over a silent minute: the silence cut learns too', async (t) => {
  const page = await phone(t, (get) => Promise.all([get(1 * KB), get(990 * KB)])); // 61.9 s, and no beat comes past it
  await page.loaded(600_000);
  t.diagnostic(`990 KB: behind 1 KB, loaded after ${(page.loads.done[0] ?? NaN) / 1000} s, ${page.loads.started} loads, versions asked at ${page.opened.map((at) => Math.round(at / 1000)).join(', ')} s`);
  assert.equal(page.loads.done.length, 1, 'loaded');
  assert.equal(page.loads.started, 2, 'asked for twice, not for ever');
  assert.ok(page.loads.done[0] <= 130_000, `within 130 s: ${page.loads.done[0]} ms`);
});

test('a load in steps keeps its patience: the small answer before the large one ends it not', async (t) => {
  const page = await phone(t, async (get) => { await get(1 * KB); await get(200 * KB); });
  await page.loaded(300_000);
  assert.ok(page.loads.done[0] <= 40_000, `loaded after ${page.loads.done[0]} ms`);
});

test('a line that drops right after the load, before the pause: the next load starts with the patience it needs', async (t) => {
  const page = await phone(t, (get) => get(200 * KB));
  await page.loaded(300_000);
  assert.equal(page.loads.started, 2);
  await page.run(1_000);
  page.state(false);
  page.state(true);
  await page.loaded(300_000, 2);
  assert.equal(page.loads.started, 3, 'loaded at the first opening');
});

test('someone else\'s bytes are ahead of every answer for 10 s: the page opens and loads', async (t) => {
  const page = await phone(t, (get) => get(1 * KB));
  page.line.ahead = 10_000;
  await page.loaded(300_000);
  assert.ok(page.loads.done[0] <= 45_000, `loaded after ${page.loads.done[0]} ms`);
});

test('back in the app while many answers come in: the probe\'s answer is behind them, the socket stays', async (t) => {
  const page = await phone(t, (get) => Promise.all(Array.from({ length: 20 }, () => get(30 * KB)))); // 37.5 s
  await page.run(5_000);
  page.mod.checkAlive();
  await page.loaded(300_000);
  assert.equal(page.loads.started, 1, 'nothing was asked for twice');
  assert.ok(page.loads.done[0] < 38_000);
});

test('after a slow load a dead line is noticed 7 s after a call, as ever', async (t) => {
  const page = await phone(t, (get) => get(150 * KB));
  await page.loaded(300_000);
  assert.equal(page.loads.started, 2, 'it needed patience');
  await page.run(5_000);
  const after = await noticed(page);
  assert.ok(after >= 7_000 && after <= 7_000 + STEP, `after a slow load: ${after} ms`);
});

test('a dead line is noticed 7 s after a call on a fresh page', async (t) => {
  const page = await phone(t, (get) => get(1 * KB));
  await page.run(5_000);
  const after = await noticed(page);
  assert.ok(after >= 7_000 && after <= 7_000 + STEP, `${after} ms`);
});

test('a line that stays dead is asked again at least every 50 s', async (t) => {
  const page = await phone(t, (get) => get(1 * KB));
  await page.run(5_000);
  await noticed(page);
  await page.run(900_000);
  const gaps = page.opened.slice(1).map((at, index) => at - page.opened[index]).slice(1);
  assert.ok(gaps[0] <= 6_500, `the first is short: ${gaps[0]} ms`);
  assert.ok(Math.max(...gaps) <= 50_100, `the longest: ${Math.max(...gaps)} ms`);
});
