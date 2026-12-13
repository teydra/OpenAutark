// Owns: Granite's tokenizer reference cases, worker contract and opt-in acceptance smoke.
// Never: downloads files. The real model runs only with GRANITE_DATA_DIR set to a provisioned test profile.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { LOCAL_EMBEDDINGS } from '../../../src/runtime/vectors/local-catalog.ts';
import { LocalEmbedder } from '../../../src/runtime/vectors/local-model.ts';
import { WORKER_SOURCE } from '../../../src/runtime/vectors/local-worker.ts';
import { BpeTokenizer, graniteTokenizer } from '../../../src/runtime/vectors/tokenizer.ts';

const spec = LOCAL_EMBEDDINGS.large;
const GraniteTokenizer = graniteTokenizer(BpeTokenizer);
const tiny = {
  model: { type: 'BPE', ignore_merges: true, vocab: { a: 1, b: 2, c: 3, ab: 4, bc: 5, 'Ġab': 6, 'Ã': 7, '©': 8 }, merges: ['b c', 'a b'] },
  added_tokens: [{ id: 179934, content: '<|startoftext|>' }, { id: 179938, content: '<|return|>' }],
  pre_tokenizer: { pretokenizers: [{ type: 'Split', pattern: { Regex: ' ?[^ ]+' } }, { type: 'ByteLevel', add_prefix_space: false, use_regex: false }] },
  post_processor: { single: [{ SpecialToken: { id: '<|startoftext|>' } }, {}, { SpecialToken: { id: '<|return|>' } }] },
} satisfies ConstructorParameters<typeof GraniteTokenizer>[0];

test('Large splits before ByteLevel BPE, takes whole hits and preserves the CLS/SEP pair under truncation', () => {
  const tokenizer = new GraniteTokenizer(tiny);
  assert.deepEqual(tokenizer.encode('abc ab'), [179934, 1, 5, 6, 179938]);
  assert.deepEqual(tokenizer.encode('é'), [179934, 7, 8, 179938]);
  assert.deepEqual(tokenizer.encode('abc ab', 3), [179934, 1, 179938]);
  assert.deepEqual(tokenizer.encode('a<|return|>b'), [179934, 1, 179938, 2, 179938]);
  assert.throws(() => new GraniteTokenizer({ ...tiny, added_tokens: [] }), /CLS or SEP/);
});

// Independent IDs from Hugging Face Python tokenizers 0.21.4, Tokenizer.from_file(...).encode(text).ids,
// IBM d0638e6c9b1f30388df3fd3187951b547c422883. Set GRANITE_TOKENIZER to that tokenizer.json to replay.
const cases: [string, number[]][] = [
  ["", [179934, 179938]],
  ["Hello, world!", [179934, 12988, 11, 2318, 0, 179938]],
  [" Hello, world!", [179934, 31998, 11, 2318, 0, 179938]],
  ["Don't forget, I'll be there.", [179934, 30678, 13563, 11, 16943, 373, 1305, 13, 179938]],
  ["WE'RE ready!", [179934, 17714, 6, 1052, 6862, 0, 179938]],
  ["A quick brown fox", [179934, 32, 4769, 19287, 65009, 179938]],
  ["microservicesHTTPServer", [179934, 76841, 15203, 17520, 6336, 179938]],
  ["Invoice #12345678, €42.50", [179934, 32364, 1022, 7505, 18943, 4314, 11, 7818, 4608, 13, 1385, 179938]],
  ["  two  spaces   ", [179934, 180, 1865, 180, 18212, 231, 179938]],
  ["line one\r\nZeile zwei\n", [179934, 1090, 956, 330, 48854, 513, 19730, 177, 179938]],
  ["a\tb\u00a0c", [179934, 64, 3658, 5217, 66, 179938]],
  ["Grüße aus Österreich!", [179934, 3133, 531, 12919, 3907, 67442, 0, 179938]],
  ["Wie spät ist es in München?", [179934, 33130, 152468, 2439, 834, 266, 59165, 30, 179938]],
  ["Fußgängerüberweg", [179934, 61487, 2761, 70, 41078, 20561, 14628, 179938]],
  ["Äpfel, Öl & süßes Gebäck", [179934, 12689, 16275, 256, 11, 83606, 783, 20292, 2761, 228, 18994, 66431, 179938]],
  ["Café vs. Cafe\u0301", [179934, 34, 96302, 10037, 13, 49749, 13189, 179938]],
  ["Das Boot fährt über den See. ⛵", [179934, 15789, 24486, 149025, 5376, 1735, 5507, 13, 2911, 209, 113, 179938]],
  ["Schön! 😊🚀", [179934, 14660, 3900, 0, 22338, 192, 105005, 182, 179938]],
  ["👩🏽‍💻 writes code", [179934, 28079, 102, 50547, 121, 2467, 30568, 119, 25824, 3429, 179938]],
  ["🇩🇪 → 🇦🇹", [179934, 53230, 102, 53230, 103, 14860, 157542, 99, 53230, 117, 179938]],
  ["Ein [MASK] fehlt.", [179934, 26361, 180, 179955, 105802, 13, 179938]],
  ["<|startoftext|>test<|return|>", [179934, 179934, 3130, 179938, 179938]],
  ["<|endoftext|>", [179934, 179935, 179938]],
];

test('pinned Granite tokenizer matches Hugging Face for all 23 inputs', { skip: !process.env.GRANITE_TOKENIZER }, () => {
  const file = readFileSync(process.env.GRANITE_TOKENIZER!);
  assert.equal(file.byteLength, spec.tokenizerFile.download.bytes);
  assert.equal(createHash('sha256').update(file).digest('hex'), spec.tokenizerFile.download.sha256);
  const tokenizer = new GraniteTokenizer(JSON.parse(file.toString('utf8')));
  for (const [text, ids] of cases) assert.deepEqual(tokenizer.encode(text), ids, text);
  const long = tokenizer.encode(' Hello'.repeat(600));
  assert.deepEqual(long, [179934, ...Array(510).fill(31998), 179938]);
});

test('the inline worker feeds each tokenizer’s IDs and normalizes CLS, mean or pre-pooled output', { timeout: 10_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'autark-granite-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tokenizerFile = join(dir, 'tokenizer.json');
  const ortFile = join(dir, 'fake.cjs');
  writeFileSync(ortFile, `
    const { ids, dims, data } = require('node:worker_threads').workerData;
    exports.env = { wasm: {} };
    exports.Tensor = class { constructor(type, data, dims) { this.data = data; this.dims = dims; } };
    exports.InferenceSession = { create: async () => ({
      inputNames: ['input_ids', 'attention_mask'], outputNames: ['last_hidden_state'],
      run({ input_ids, attention_mask }) {
        const assert = require('node:assert/strict');
        assert.deepEqual(input_ids.dims, [1, ids.length]);
        assert.deepEqual([...input_ids.data], ids.map(BigInt));
        assert.deepEqual([...attention_mask.data], ids.map(() => 1n));
        return { last_hidden_state: { data, dims } };
      },
    }) };
  `);
  async function check(key: keyof typeof LOCAL_EMBEDDINGS, file: object, ids: number[], dims: number[], data: Float32Array) {
    const { tokenizer, pooling } = LOCAL_EMBEDDINGS[key];
    writeFileSync(tokenizerFile, JSON.stringify(file));
    const worker = new Worker(WORKER_SOURCE, { eval: true, workerData: { ortFile, tokenizerFile, tokenizer, pooling, ids, dims, data } });
    try {
      const [ready] = await once(worker, 'message');
      assert.equal(ready.loaded, true, ready.failed);
      worker.postMessage({ seq: 1, text: 'abc' });
      const [reply] = await once(worker, 'message');
      assert.equal(reply.error, undefined);
      assert.equal(reply.vector.length, dims.at(-1));
      assert.deepEqual(reply.vector.slice(0, 2), new Float32Array([0.6, 0.8]));
    } finally { await worker.terminate(); }
  }
  const hidden = new Float32Array(4 * 384);
  hidden.set([3, 4]);
  hidden[384] = 100; // token one must not affect CLS
  await check('large', tiny, [179934, 1, 5, 179938], [1, 4, 384], hidden);
  const bpe = { model: { type: 'BPE', vocab: { '▁': 4, a: 5, b: 6, c: 7 }, merges: [] } };
  await check('standard', bpe, [2, 4, 5, 6, 7, 1], [1, 6, 2], new Float32Array([3, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0]));
  await check('small', { model: { type: 'WordPiece', vocab: { abc: 8 } } }, [8], [1, 2], new Float32Array([3, 4]));
});

// Real-model acceptance pending on a PC with enough memory. Uses only synthetic inputs and existing files.
test('Large fp32 smoke on a provisioned PC', { skip: !process.env.GRANITE_DATA_DIR, timeout: 120_000 }, async (t) => {
  const own = new LocalEmbedder({ dataDir: process.env.GRANITE_DATA_DIR!, spec, fetch: async () => { throw new Error('No downloads in the smoke'); } });
  t.after(() => { own.stop(); });
  assert.ok(own.ready(), 'install both pinned Large files in the test profile first');
  const [query] = await own.embed(['Where can I buy fresh bread?'], 'query');
  const [bread, train] = await own.embed(['Die Bäckerei verkauft frisches Brot.', 'Der Zug fährt um neun Uhr ab.'], 'document');
  for (const vector of [query, bread, train]) {
    assert.equal(vector.length, 384);
    assert.ok(Math.abs(Math.hypot(...vector) - 1) < 1e-5);
  }
  const score = (doc: Float32Array) => query.reduce((sum, value, i) => sum + value * doc[i], 0);
  assert.ok(score(bread) > score(train));
});
