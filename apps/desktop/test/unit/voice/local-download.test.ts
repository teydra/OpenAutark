// B-047 D14 model downloads (src/runtime/voice/local/download.ts): SHA-256 checked, resumed with a Range
// request after a stop, started over when the server ignores the range, a damaged or oversized download
// leaves no part behind, too little disk is refused before anything is fetched, a plain-http hop is refused,
// only a fully checked set with its manifest is installed.
// Owns: these assertions only. Never: the network (a fake fetch serves the bytes).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { localSpeechModel, type LocalSpeechModel } from '../../../src/shared/model/local-speech-models.ts';
import { installModel, type DownloadFetch } from '../../../src/runtime/voice/local/download.ts';
import { isInstalled, modelDir, partFile, pendingDir, speechRoot } from '../../../src/runtime/voice/local/store.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { installFake, tempData } from './local-fixture.ts';

const BYTES = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz'.repeat(1000));
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function fileModel(bytes: Uint8Array = BYTES, patch: Pick<LocalSpeechModel['download'], 'earlier'> & { sha256?: string } = {}): LocalSpeechModel {
  return {
    id: 'test-vad', purpose: 'vad', tier: 'tiny', kind: 'silero-vad', label: 'Test VAD', publisher: 'Test', languages: [], licence: 'MIT', licenceUrl: 'https://example.com',
    files: ['model.onnx'], sizeMb: 1, ramMb: 10, note: '',
    download: { parts: [{ url: 'https://example.com/model.onnx', file: 'model.onnx', bytes: bytes.byteLength, sha256: patch.sha256 ?? sha(bytes) }], bytes: bytes.byteLength, earlier: patch.earlier },
  };
}

/** Serves `bytes` (honouring Range unless `ignoreRange`), in chunks; records the request headers. */
function server(bytes: Uint8Array, options: { ignoreRange?: boolean; url?: string; status?: number; stopAfter?: number } = {}) {
  const requests: Array<Record<string, string>> = [];
  const fetch: DownloadFetch = async (_url, init) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    requests.push(headers);
    if (options.status) return new Response('no', { status: options.status });
    const from = !options.ignoreRange && headers.Range ? Number(/bytes=(\d+)-/.exec(headers.Range)![1]) : 0;
    const end = options.stopAfter && requests.length === 1 ? options.stopAfter : bytes.byteLength;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = from; at < end; at += 4096) controller.enqueue(bytes.subarray(at, Math.min(end, at + 4096)));
        controller.close();
      },
    });
    const response = new Response(body, { status: from ? 206 : 200 });
    if (options.url) Object.defineProperty(response, 'url', { value: options.url });
    return response;
  };
  return { fetch, requests };
}

test('a file download is hashed, checked and installed with its manifest; progress reaches the total', async () => {
  const data = tempData();
  try {
    const model = fileModel();
    const { fetch } = server(BYTES);
    const progress: Array<[string, number, number]> = [];
    await installModel(model, { dataDir: data.dir, fetch, freeDisk: async () => 10e9, progress: (state, done, total) => progress.push([state, done, total]) });
    assert.ok(isInstalled(data.dir, model));
    assert.deepEqual(readFileSync(path.join(modelDir(data.dir, model), 'model.onnx')), BYTES);
    assert.ok(!existsSync(path.join(pendingDir(data.dir, model), 'model.onnx')), 'the part became the model file');
    assert.deepEqual(progress.at(-1), ['unpacking', BYTES.byteLength, BYTES.byteLength]);
    assert.ok(progress.some(([state, done]) => state === 'downloading' && done === BYTES.byteLength));
    await installModel(model, { dataDir: data.dir, fetch: async () => { throw new Error('no second download'); } });
  } finally { data.done(); }
});

test('a stopped download resumes with a Range request and hashes the bytes it already had', async () => {
  const data = tempData();
  try {
    const model = fileModel();
    const first = server(BYTES, { stopAfter: 10_000 });
    await assert.rejects(installModel(model, { dataDir: data.dir, fetch: first.fetch, freeDisk: async () => undefined }), (error: unknown) => error instanceof WorkforceError && /continues where it stopped/.test(error.message));
    assert.equal(readFileSync(path.join(pendingDir(data.dir, model), 'model.onnx')).byteLength, 10_000, 'the part stays for the next try');
    const second = server(BYTES);
    await installModel(model, { dataDir: data.dir, fetch: second.fetch, freeDisk: async () => undefined });
    assert.equal(second.requests[0].Range, 'bytes=10000-');
    assert.ok(isInstalled(data.dir, model));
  } finally { data.done(); }
});

test('a server that ignores the range starts the download over (200 instead of 206)', async () => {
  const data = tempData();
  try {
    const model = fileModel();
    mkdirSync(pendingDir(data.dir, model), { recursive: true });
    writeFileSync(path.join(pendingDir(data.dir, model), 'model.onnx'), BYTES.subarray(0, 5_000));
    const { fetch, requests } = server(BYTES, { ignoreRange: true });
    await installModel(model, { dataDir: data.dir, fetch, freeDisk: async () => undefined });
    assert.equal(requests[0].Range, 'bytes=5000-');
    assert.deepEqual(readFileSync(path.join(modelDir(data.dir, model), 'model.onnx')), BYTES);
  } finally { data.done(); }
});

test('a damaged download fails with a clear message and leaves no part; so does an oversized one', async () => {
  const data = tempData();
  try {
    const model = fileModel(BYTES, { sha256: 'f'.repeat(64) });
    await assert.rejects(installModel(model, { dataDir: data.dir, fetch: server(BYTES).fetch, freeDisk: async () => undefined }), /damaged \(its checksum does not match\)/);
    assert.ok(!existsSync(path.join(pendingDir(data.dir, model), 'model.onnx')));
    assert.ok(!isInstalled(data.dir, model));
    const small = fileModel(BYTES.subarray(0, 1_000));
    await assert.rejects(installModel(small, { dataDir: data.dir, fetch: server(BYTES).fetch, freeDisk: async () => undefined }), /larger than expected/);
    assert.ok(!existsSync(path.join(pendingDir(data.dir, small), 'model.onnx')));
  } finally { data.done(); }
});

test('too little disk is refused before any request; a plain-http hop and a server error are refused', async () => {
  const data = tempData();
  try {
    const model = fileModel();
    const { fetch, requests } = server(BYTES);
    await assert.rejects(installModel(model, { dataDir: data.dir, fetch, freeDisk: async () => 1_000 }), /Not enough disk space for Test VAD/);
    assert.equal(requests.length, 0);
    await assert.rejects(installModel(model, { dataDir: data.dir, fetch: server(BYTES, { url: 'http://mirror.example/model.onnx' }).fetch, freeDisk: async () => undefined }), /redirected away from HTTPS/);
    await assert.rejects(installModel(model, { dataDir: data.dir, fetch: server(BYTES, { status: 404 }).fetch, freeDisk: async () => undefined }), /answered 404/);
  } finally { data.done(); }
});

function pair() {
  const model = fileModel();
  const tokens = Buffer.from('0123456789');
  model.files = [...model.files, 'tokens.txt'];
  model.download = { bytes: BYTES.length + tokens.length, parts: [
    ...model.download.parts,
    { file: 'tokens.txt', url: 'https://example.com/tokens.txt', bytes: tokens.length, sha256: sha(tokens) },
  ] };
  return { model, tokens };
}

test('resume the second file, reuse the first, report progress over both, publish only the whole set', async () => {
  const data = tempData();
  try {
    const { model, tokens } = pair();
    mkdirSync(speechRoot(data.dir), { recursive: true });
    writeFileSync(partFile(data.dir, model), 'obsolete archive');
    const first = server(BYTES);
    const second = server(tokens, { stopAfter: 3 });
    const progress: number[] = [];
    const deps = {
      dataDir: data.dir,
      fetch: ((url, init) => (url.endsWith('tokens.txt') ? second : first).fetch(url, init)) as DownloadFetch,
      progress: (_: string, done: number, total: number) => { assert.equal(total, model.download.bytes); progress.push(done); },
    };
    await assert.rejects(installModel(model, deps), /continues where it stopped/);
    assert.ok(!existsSync(modelDir(data.dir, model)));
    assert.ok(!isInstalled(data.dir, model));
    await installModel(model, { ...deps, freeDisk: async () => 50_000_007 });
    assert.equal(first.requests.length, 1);
    assert.equal(first.requests[0].Range, undefined);
    assert.equal(second.requests[1].Range, 'bytes=3-');
    assert.ok(progress.includes(BYTES.length + 3));
    assert.equal(progress.at(-1), model.download.bytes);
    assert.ok(progress.every((n, i) => !i || n >= progress[i - 1]));
    assert.ok(isInstalled(data.dir, model));
    assert.deepEqual(readFileSync(path.join(modelDir(data.dir, model), 'tokens.txt')), tokens);
    assert.ok(!existsSync(partFile(data.dir, model)));
    assert.ok(!isInstalled(data.dir, { ...model, download: { ...model.download, parts: model.download.parts.map((f, i) => i ? { ...f, sha256: 'f'.repeat(64) } : f) } }));
  } finally { data.done(); }
});

test('B-058: two installs of one model at once download it once (the voice pull, the sound model and the auto download share it)', async () => {
  const data = tempData();
  try {
    const model = fileModel();
    const { fetch, requests } = server(BYTES);
    const both = await Promise.all([installModel(model, { dataDir: data.dir, fetch, freeDisk: async () => undefined }), installModel(model, { dataDir: data.dir, fetch, freeDisk: async () => undefined })]);
    assert.equal(both.length, 2);
    assert.equal(requests.length, 1);
    assert.ok(isInstalled(data.dir, model));
    await installModel(model, { dataDir: data.dir, fetch, freeDisk: async () => undefined });
    assert.equal(requests.length, 1, 'installed: nothing fetched');
  } finally { data.done(); }
});

test('a bad second file is discarded; even a complete first file is rechecked on retry', async () => {
  const data = tempData();
  try {
    const { model, tokens } = pair();
    const wrong = server(Buffer.from(tokens).reverse());
    const first = server(BYTES);
    await assert.rejects(installModel(model, { dataDir: data.dir, fetch: (url, init) => (url.endsWith('tokens.txt') ? wrong : first).fetch(url, init) }), /checksum/);
    assert.ok(!isInstalled(data.dir, model));
    const stage = pendingDir(data.dir, model);
    assert.ok(!existsSync(path.join(stage, 'tokens.txt')));
    assert.deepEqual(readFileSync(path.join(stage, 'model.onnx')), BYTES);
    writeFileSync(path.join(stage, 'model.onnx'), Buffer.from(BYTES).reverse());
    await assert.rejects(installModel(model, { dataDir: data.dir, fetch: first.fetch }), /checksum/);
    assert.equal(first.requests.length, 1);
    assert.ok(!existsSync(path.join(stage, 'model.onnx')));
  } finally { data.done(); }
});

test('a signal ends a running download at once: "cancelled", the part stays for a later try; a signal that is already set fetches nothing', async () => {
  const data = tempData();
  try {
    const model = fileModel();
    const abort = new AbortController();
    let started!: () => void;
    const first = new Promise<void>((resolve) => { started = resolve; });
    const fetch: DownloadFetch = async (_url, init) => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(BYTES.subarray(0, 4096)); // then it hangs, as a stalled server does
        init.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
        started();
      },
    }), { status: 200 });
    const running = installModel(model, { dataDir: data.dir, fetch, freeDisk: async () => undefined, signal: abort.signal });
    await first;
    await new Promise((resolve) => setTimeout(resolve, 50));
    abort.abort();
    await assert.rejects(running, (error: unknown) => error instanceof WorkforceError && error.code === 'cancelled');
    assert.equal(readFileSync(path.join(pendingDir(data.dir, model), 'model.onnx')).byteLength, 4096, 'the part stays');
    assert.ok(!isInstalled(data.dir, model));
    let asked = 0;
    await assert.rejects(installModel(model, { dataDir: data.dir, fetch: async () => { asked++; throw new Error('no'); }, freeDisk: async () => undefined, signal: abort.signal }), (error: unknown) => error instanceof WorkforceError && error.code === 'cancelled');
    assert.equal(asked, 0);
  } finally { data.done(); }
});

test('keepFree: the disk must hold the model and the margin to keep; the refusal says it is the disk (no failure of the model)', async () => {
  const data = tempData();
  try {
    const model = fileModel();
    const enough = BYTES.byteLength + 50_000_000;
    const { fetch, requests } = server(BYTES);
    await assert.rejects(
      installModel(model, { dataDir: data.dir, fetch, freeDisk: async () => enough + 1_999_999_999, keepFree: 2_000_000_000 }),
      (error: unknown) => error instanceof WorkforceError && error.details?.disk === true && /Not enough disk space/.test(error.message),
    );
    assert.equal(requests.length, 0, 'nothing fetched');
    await installModel(model, { dataDir: data.dir, fetch, freeDisk: async () => enough + 2_000_000_000, keepFree: 2_000_000_000 });
    assert.ok(isInstalled(data.dir, model));
  } finally { data.done(); }
});

// 14.12.2026: Parakeet's archive was replaced under the same name; the SHA-256 below is the one PCs installed it from.
test('a copy installed from the replaced Parakeet archive stays installed and is not fetched again; any other is not', async () => {
  const data = tempData();
  try {
    const parakeet = localSpeechModel('parakeet-tdt-0.6b-v3-int8', 'stt')!;
    installFake(data.dir, parakeet, '5793d0fd397c5778d2cf2126994d58e9d56b1be7c04d13c7a15bb1b4eafb16bf');
    assert.ok(isInstalled(data.dir, parakeet));
    await installModel(parakeet, { dataDir: data.dir, fetch: async () => { throw new Error('nothing is fetched'); }, freeDisk: async () => 10e9 });
    installFake(data.dir, parakeet, 'a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1');
    assert.ok(isInstalled(data.dir, parakeet));
    installFake(data.dir, parakeet, '0'.repeat(64));
    assert.ok(!isInstalled(data.dir, parakeet));
  } finally { data.done(); }
});

test('an earlier archive counts for a copy already there only: a download that serves it is refused', async () => {
  const data = tempData();
  try {
    const before = Buffer.from(BYTES).reverse();
    const model = fileModel(BYTES, { earlier: [sha(before)] });
    await assert.rejects(installModel(model, { dataDir: data.dir, fetch: server(before).fetch, freeDisk: async () => 10e9 }), /checksum does not match/);
    assert.ok(!isInstalled(data.dir, model));
    assert.ok(!existsSync(path.join(pendingDir(data.dir, model), 'model.onnx')), 'the next try starts clean');
  } finally { data.done(); }
});
