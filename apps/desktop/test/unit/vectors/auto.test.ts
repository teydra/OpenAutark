// The automatic download of this PC's search model (vectors/auto.ts): Off (or another choice) ends a running download at once
// and the part stays for a later try – no failure counts against the model; the stop ends it too; the older MiniLM's folders
// go once the new model is here; a full disk is a log line, no failure.
// Owns: these assertions only. Never: the network (a fake fetch hangs or serves) or a real model.

import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import os, { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { LEGACY_MODEL_IDS, removeLegacyModels, SearchModelAuto } from '../../../src/runtime/vectors/auto.ts';
import { LOCAL_EMBEDDINGS, type LocalEmbeddingKey } from '../../../src/runtime/vectors/local-catalog.ts';
import { LocalEmbedder } from '../../../src/runtime/vectors/local-model.ts';
import { modelDir, partFile } from '../../../src/runtime/voice/local/store.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { DownloadFetch } from '../../../src/runtime/voice/local/download.ts';

// Only the runtime's presence is checked here. No test starts a worker or loads ONNX.
const runtime = registerHooks({
  resolve: (id, context, next) => id === 'onnxruntime-web' ? { url: import.meta.url, shortCircuit: true } : next(id, context),
});
after(() => runtime.deregister());

const RETRY_MS = 5 * 60_000;
const tempDir = () => mkdtempSync(path.join(tmpdir(), 'autark-auto-'));

function setup(dir: string, value: string, fetch: DownloadFetch, freeDisk?: () => Promise<number | undefined>) {
  let routing = value;
  const listeners: Array<() => void> = [];
  const logs: Array<[string, string]> = [];
  const log = (level: string) => (message: string) => { logs.push([level, message]); };
  const services = {
    paths: { data: dir },
    settings: { get: () => ({ routing: { embeddings: routing } }) },
    accounts: { list: () => [] }, catalog: { list: () => [] },
    bus: { on: (_event: string, fn: () => void) => { listeners.push(fn); return () => undefined; } },
    log: { info: log('info'), warn: log('warn'), debug: log('debug'), error: log('error') },
    knowledge: { indexMeaning: async () => 0 },
  } as unknown as RuntimeServices;
  const embedders = new Map<string, LocalEmbedder>();
  const local = (key: LocalEmbeddingKey) => {
    let own = embedders.get(key);
    if (!own) { own = new LocalEmbedder({ dataDir: dir, spec: LOCAL_EMBEDDINGS[key], enabled: true, fetch, ...(freeDisk ? { freeDisk } : {}) }); embedders.set(key, own); }
    return own;
  };
  const auto = new SearchModelAuto({ services: () => services, local, delayMs: 0, enabled: true });
  return { auto, logs, local, services, set: (next: string, notify = true) => { routing = next; if (notify) for (const fn of [...listeners]) fn(); } };
}

/** Observe and await only the checks triggered by the service itself. */
function startTimed(t: TestContext, auto: SearchModelAuto) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const checks = t.mock.method(auto, 'check').mock;
  auto.start();
  t.after(() => auto.stop());
  const advance = async (ms: number) => {
    t.mock.timers.tick(ms);
    await checks.calls.at(-1)?.result;
  };
  return { checks, advance };
}

test('Off ends a running download at once: its part stays, the model is not marked as failed, and the next check does nothing', async (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const spec = LOCAL_EMBEDDINGS.standard;
  let aborted = false;
  let requests = 0;
  let started!: () => void;
  const begun = new Promise<void>((resolve) => { started = resolve; });
  const fetch: DownloadFetch = async (_url, init) => {
    requests++;
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(1024)); // then the connection stalls
        init.signal?.addEventListener('abort', () => { aborted = true; controller.error(new Error('aborted')); });
        started();
      },
    }), { status: 200 });
  };
  const w = setup(dir, 'standard', fetch);
  w.auto.start();
  await begun;
  assert.equal(aborted, false, 'running');
  w.set('off');
  await w.auto.check();
  assert.equal(aborted, true, 'Off ended the download');
  assert.ok(w.logs.some(([level, line]) => level === 'info' && line === 'search model download stopped'), JSON.stringify(w.logs));
  assert.ok(!w.logs.some(([level]) => level === 'warn'), 'a stopped download is no warning');
  assert.ok(w.local('standard').possible(), 'no failure counted');
  assert.ok(existsSync(partFile(dir, spec.tokenizerFile)), 'the part stays');
  await w.auto.check();
  assert.equal(requests, 1, 'Off fetches nothing more');
  w.auto.stop();
});

test('another model chosen ends the running download of the first; the stop of the app ends it too', async (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const aborts: string[] = [];
  let started!: () => void;
  let begun = new Promise<void>((resolve) => { started = resolve; });
  const fetch: DownloadFetch = async (url, init) => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(16));
      init.signal?.addEventListener('abort', () => { aborts.push(url); controller.error(new Error('aborted')); });
      started();
    },
  }), { status: 200 });
  const w = setup(dir, 'standard', fetch);
  w.auto.start();
  await begun;
  begun = new Promise<void>((resolve) => { started = resolve; });
  w.set('small'); // the Standard download ends, the one of Small starts
  await begun;
  assert.equal(aborts.length, 1);
  assert.match(aborts[0], /bekko-embedding-v1-a8m/);
  w.auto.stop();
  await w.auto.check().catch(() => undefined);
  assert.equal(aborts.length, 2, 'the stop ended the second one');
  assert.match(aborts[1], /bekko-static-embedding/);
});

test('Standard logs low disk space without fetching, counting a failure or scheduling a retry', async (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let requests = 0;
  const w = setup(dir, 'standard', async () => { requests++; throw new Error('no'); }, async () => 1_000_000);
  const { checks, advance } = startTimed(t, w.auto);
  await advance(0);
  await advance(RETRY_MS);
  assert.equal(checks.callCount(), 1);
  assert.equal(requests, 0);
  assert.ok(w.logs.some(([level, line]) => level === 'info' && line === 'search model not downloaded: disk low'), JSON.stringify(w.logs));
  assert.ok(w.local('standard').possible());
});

test('Auto Large retries low RAM, low disk and busy turns on one timer, then fetches without a settings change', async (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  t.mock.method(os, 'totalmem', () => 28_000 * 1_048_576);
  let free = 2_295;
  t.mock.method(os, 'freemem', () => free * 1_048_576);
  let disk = 2_500_000_000; // the tokenizer fits above the reserve, the model does not
  const requests: string[] = [];
  const w = setup(dir, 'auto', async (url) => { requests.push(url); throw new Error('test fetch'); }, async () => disk);
  const { checks, advance } = startTimed(t, w.auto);
  await advance(0);
  await advance(RETRY_MS);
  await advance(RETRY_MS);
  assert.equal(checks.callCount(), 3);
  assert.ok(w.logs.some(([, line]) => line === 'search model not downloaded: memory low'));
  free = 4_000;
  await advance(RETRY_MS);
  assert.ok(w.logs.some(([, line]) => line === 'search model not downloaded: disk low'));
  assert.deepEqual(requests, []);
  assert.ok(w.local('large').possible(), 'resource limits do not count as failures');
  disk = 4_000_000_000;
  w.services.memoryWaits = () => ({ waiting: 1, waitedMs: 200, freeMiB: free, short: 'busy' });
  await advance(RETRY_MS);
  assert.deepEqual(requests, [], 'a waiting turn takes priority');
  w.services.memoryWaits = () => undefined;
  await advance(RETRY_MS - 1);
  assert.equal(checks.callCount(), 5);
  await advance(1);
  assert.deepEqual(requests, [LOCAL_EMBEDDINGS.large.tokenizerFile.download.url]);
  await advance(RETRY_MS * 2);
  assert.equal(checks.callCount(), 6, 'an ordinary download failure does not schedule another try');
});

for (const action of ['off', 'small', 'stop'] as const) {
  test(`Large cancels its pending retry on ${action}`, async (t) => {
    const dir = tempDir();
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    t.mock.method(os, 'totalmem', () => 28_000 * 1_048_576);
    const requests: string[] = [];
    const w = setup(dir, 'large', async (url) => { requests.push(url); throw new Error('test fetch'); }, async () => 4_000_000_000);
    w.services.memoryWaits = () => ({ waiting: 1, waitedMs: 200, freeMiB: 4_000 });
    const { checks, advance } = startTimed(t, w.auto);
    await advance(0);
    w.services.memoryWaits = () => undefined;
    if (action === 'stop') w.auto.stop();
    else w.set(action);
    await advance(0);
    await advance(RETRY_MS * 2);
    assert.equal(checks.callCount(), action === 'stop' ? 1 : 2);
    assert.deepEqual(requests, action === 'small' ? [LOCAL_EMBEDDINGS.small.tokenizerFile.download.url] : []);
  });
}

test('a Large retry reads the current setting even if the Off notification was missed', async (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  t.mock.method(os, 'totalmem', () => 28_000 * 1_048_576);
  const w = setup(dir, 'auto', async () => { throw new Error('unexpected fetch'); });
  w.services.memoryWaits = () => ({ waiting: 1, waitedMs: 200, freeMiB: 4_000 });
  const installs = t.mock.method(w.local('large'), 'install', async () => {});
  const { checks, advance } = startTimed(t, w.auto);
  await advance(0);
  w.set('off', false);
  w.services.memoryWaits = () => undefined;
  await advance(RETRY_MS);
  await advance(RETRY_MS);
  assert.equal(installs.mock.callCount(), 0);
  assert.equal(checks.callCount(), 2);
});

test('Large keeps its retry deadline through settings updates and a late disk skip cannot restart a stopped service', async (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  t.mock.method(os, 'totalmem', () => 28_000 * 1_048_576);
  const w = setup(dir, 'large', async () => { throw new Error('unexpected fetch'); });
  w.services.memoryWaits = () => ({ waiting: 1, waitedMs: 200, freeMiB: 4_000 });
  const pending = Promise.withResolvers<void>();
  const installs = t.mock.method(w.local('large'), 'install', (_signal?: AbortSignal) => pending.promise);
  const { checks, advance } = startTimed(t, w.auto);
  await advance(0);
  w.services.memoryWaits = () => undefined;
  t.mock.timers.tick(RETRY_MS - 1);
  w.set('large');
  await advance(0);
  assert.equal(installs.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(installs.mock.callCount(), 1);
  w.set('large');
  t.mock.timers.tick(RETRY_MS * 2);
  assert.equal(installs.mock.callCount(), 1, 'no overlapping install');
  w.auto.stop();
  assert.ok(installs.mock.calls[0].arguments[0]?.aborted);
  pending.reject(new WorkforceError('unavailable', 'disk low', { details: { disk: true } }));
  await advance(0);
  await advance(RETRY_MS * 2);
  assert.equal(checks.callCount(), 4, 'no queued check or retry after stop');
});

test('explicit Large still respects the PC memory reserve even with enough free RAM for the weights', async (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  t.mock.method(os, 'totalmem', () => 6_000 * 1_048_576);
  t.mock.method(os, 'freemem', () => 4_000 * 1_048_576);
  const requests: string[] = [];
  const w = setup(dir, 'large', async (url) => { requests.push(url); throw new Error('test fetch'); });
  const { checks, advance } = startTimed(t, w.auto);
  await advance(0);
  await advance(RETRY_MS);
  assert.equal(checks.callCount(), 1, 'waiting cannot increase total RAM');
  assert.deepEqual(requests, []);
  assert.ok(w.logs.some(([, line]) => line === 'search model not downloaded: memory low'));
});

test('the older MiniLM\'s folders and partial downloads are deleted (and only those)', async (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const id of LEGACY_MODEL_IDS) { mkdirSync(modelDir(dir, { id }), { recursive: true }); writeFileSync(path.join(modelDir(dir, { id }), 'model.onnx'), 'x'); }
  writeFileSync(partFile(dir, { id: LEGACY_MODEL_IDS[0] }), 'part');
  const keep = LOCAL_EMBEDDINGS.small.model;
  mkdirSync(modelDir(dir, keep), { recursive: true });
  assert.equal(await removeLegacyModels(dir), 3);
  for (const id of LEGACY_MODEL_IDS) assert.ok(!existsSync(modelDir(dir, { id })));
  assert.ok(!existsSync(partFile(dir, { id: LEGACY_MODEL_IDS[0] })));
  assert.ok(existsSync(modelDir(dir, keep)), 'a current model stays');
  assert.equal(await removeLegacyModels(dir), 0, 'nothing left');
});
