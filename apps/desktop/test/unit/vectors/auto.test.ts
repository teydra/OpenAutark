// The automatic download of this PC's search model (vectors/auto.ts): Off (or another choice) ends a running download at once
// and the part stays for a later try – no failure counts against the model; the stop ends it too; the older MiniLM's folders
// go once the new model is here; a full disk is a log line, no failure.
// Owns: these assertions only. Never: the network (a fake fetch hangs or serves) or a real model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LEGACY_MODEL_IDS, removeLegacyModels, SearchModelAuto } from '../../../src/runtime/vectors/auto.ts';
import { LOCAL_EMBEDDINGS } from '../../../src/runtime/vectors/local-catalog.ts';
import { LocalEmbedder } from '../../../src/runtime/vectors/local-model.ts';
import { modelDir, partFile } from '../../../src/runtime/voice/local/store.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { DownloadFetch } from '../../../src/runtime/voice/local/download.ts';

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
  const local = (key: 'standard' | 'small') => {
    let own = embedders.get(key);
    if (!own) { own = new LocalEmbedder({ dataDir: dir, spec: LOCAL_EMBEDDINGS[key], enabled: true, fetch, ...(freeDisk ? { freeDisk } : {}) }); embedders.set(key, own); }
    return own;
  };
  const auto = new SearchModelAuto({ services: () => services, local, delayMs: 0, enabled: true });
  return { auto, logs, local, set: (next: string) => { routing = next; for (const fn of [...listeners]) fn(); } };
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

test('a full disk is a log line, not a failure of the model; nothing is fetched', async (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let requests = 0;
  const w = setup(dir, 'standard', async () => { requests++; throw new Error('no'); }, async () => 1_000_000);
  w.auto.start();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await w.auto.check();
  assert.equal(requests, 0);
  assert.ok(w.logs.some(([level, line]) => level === 'info' && line === 'search model not downloaded: disk low'), JSON.stringify(w.logs));
  assert.ok(w.local('standard').possible());
  w.auto.stop();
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
