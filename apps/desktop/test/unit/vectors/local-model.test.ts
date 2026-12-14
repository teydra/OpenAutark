// The Standard and Small tokenizers and the choice of this PC's own model. Granite has its own tokenizer tests.
// Owns: these assertions only, with tiny vocabularies. Never: the real model (the bench checks that the ids equal Hugging Face's).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BpeTokenizer, WordPieceTokenizer } from '../../../src/runtime/vectors/tokenizer.ts';
import { autoEmbedding, embeddingReady, LOCAL_EMBEDDINGS, OFFERED_EMBEDDINGS, STANDARD_MIN_RAM_MB } from '../../../src/runtime/vectors/local-catalog.ts';
import { LocalEmbedder } from '../../../src/runtime/vectors/local-model.ts';

test('the BPE tokenizer merges by rank, cuts out the line breaks first, falls back to bytes and keeps the length limit', () => {
  const vocab = { '<pad>': 0, '<eos>': 1, '<bos>': 2, '<unk>': 3, '▁': 4, a: 5, b: 6, '▁a': 7, '▁ab': 8, '\n': 9, '<0xC3>': 10, '<0xA9>': 11 };
  const tokenizer = new BpeTokenizer({
    model: { type: 'BPE', vocab, merges: ['▁ a', '▁a b'], unk_token: '<unk>' },
    added_tokens: [{ id: 9, content: '\n', special: false }],
  } as never);
  assert.deepEqual(tokenizer.encode('ab'), [2, 8, 1]);
  assert.deepEqual(tokenizer.encode('b'), [2, 4, 6, 1], 'no merge for it: the pieces stay');
  assert.deepEqual(tokenizer.encode('ab\nab'), [2, 8, 9, 8, 1], 'after a line break a word starts with the mark again');
  assert.deepEqual(tokenizer.encode('é'), [2, 4, 10, 11, 1], 'a character outside the vocabulary goes by its bytes');
  assert.deepEqual(tokenizer.encode('ab\nab', 4), [2, 8, 9, 1], 'a longer text is cut at the end, <bos> and <eos> stay');
  assert.throws(() => new BpeTokenizer({ model: { type: 'Unigram', vocab: [] } } as never));
});

test('the WordPiece tokenizer lowercases, strips accents, splits at punctuation and has no special tokens', () => {
  const vocab = { '[PAD]': 0, '[UNK]': 1, boot: 2, schiff: 3, '##e': 4, der: 5, ',': 6 };
  const tokenizer = new WordPieceTokenizer({ model: { type: 'WordPiece', vocab, unk_token: '[UNK]', continuing_subword_prefix: '##', max_input_chars_per_word: 100 } } as never);
  assert.deepEqual(tokenizer.encode('Boote, der Schiff'), [2, 4, 6, 5, 3]);
  assert.deepEqual(tokenizer.encode('Bóót'), [2], 'accents are gone, the case too');
  assert.deepEqual(tokenizer.encode('xyz'), [1], 'a word it cannot build is [UNK]');
  assert.deepEqual(tokenizer.encode('boot der schiff', 2), [2, 5], 'the length limit cuts at the end');
  assert.deepEqual(tokenizer.encode('   '), []);
  assert.throws(() => new WordPieceTokenizer({ model: { type: 'BPE', vocab: {} } } as never));
});

test('auto takes Large from 28,000 MB and keeps both smaller tiers below it', () => {
  assert.equal(autoEmbedding(STANDARD_MIN_RAM_MB).key, 'standard');
  assert.equal(autoEmbedding(STANDARD_MIN_RAM_MB - 1).key, 'small');
  assert.equal(autoEmbedding(27_999).key, 'standard');
  assert.equal(autoEmbedding(28_000).key, 'large');
  assert.equal(autoEmbedding(2_000).key, 'small');
  assert.ok(STANDARD_MIN_RAM_MB <= 7_500, 'an 8 GB PC reports a little under 8 GB');
  assert.deepEqual(OFFERED_EMBEDDINGS.map((spec) => spec.key), ['large', 'standard', 'small']);
  assert.deepEqual(OFFERED_EMBEDDINGS.map((spec) => spec.pooling), ['cls', 'mean', 'pooled']);
  assert.deepEqual(OFFERED_EMBEDDINGS.map((spec) => spec.weight), [0.7, 0.7, 0.5]);
  assert.equal(LOCAL_EMBEDDINGS.large.ramMb, 2_296);
  assert.ok(Object.values(LOCAL_EMBEDDINGS).every((spec) => spec.weight > 0 && spec.weight < 1));
  assert.equal(new Set(Object.values(LOCAL_EMBEDDINGS).map((spec) => spec.id)).size, 3, 'each model has its own id: a model change re-embeds');
});

test('a model that is not downloaded yet is not ready: finding goes by words alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'autark-embed-'));
  try {
    for (const spec of Object.values(LOCAL_EMBEDDINGS)) {
      assert.equal(embeddingReady(dir, spec), false, spec.key);
      assert.equal(new LocalEmbedder({ dataDir: dir, spec }).ready(), false, spec.key);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('stop() says whether a worker was running; install() with a signal that is set rejects "cancelled" and counts no failure', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'autark-embed-'));
  try {
    const own = new LocalEmbedder({ dataDir: dir, spec: LOCAL_EMBEDDINGS.small, enabled: true, fetch: async () => { throw new Error('no request after a stop'); } });
    assert.equal(own.stop(), false, 'no worker: nothing ended');
    const stop = new AbortController();
    stop.abort();
    for (let tries = 0; tries < 5; tries++) await assert.rejects(own.install(stop.signal), (error: unknown) => error instanceof Error && (error as { code?: string }).code === 'cancelled');
    assert.equal(own.possible(), true, 'a stopped download is no failure of the model');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
