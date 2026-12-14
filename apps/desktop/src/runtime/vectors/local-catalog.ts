// The embedding models this PC can run itself – the one catalog, one home: what each is, where its files come from (pinned to a
// revision and a SHA-256), how its text is cut into ids and how a vector is made of the model's answer, and which one "auto" takes.
// Measured 11.12.2026 (teydra-linux search bench: 126 questions over 1,178 real memory notes, the right note first / in the top 5):
// words alone 41/54; the old MiniLM (gone) with raw-sum blend 46/64; bekko-embedding-v1-a8m with the words, min-max fused (vectors.ts
// fuse) 62–66/87–91; bekko-static-embedding-v1 256 with the words 46–47/67–68. Cost a8m fp32: 130 MB file + 34 MB tokenizer, ~41 ms
// per 200 characters, ~130 s for 1,000 notes at 4 threads, ~1 GB process while it runs; static-256: 52 MB + 5 MB, 0.5 ms, ~1 s for 1,000 notes.
// The a8m quint8 file is AVX2-only and its maker names it "not recommended", so fp32 it is.
// The settings value (routing.embeddings): "auto" (this PC's best by total RAM), "large", "standard",
// "small", "off" or a connected model ("local" of older settings files means auto; the MiniLM of 0.3.x is gone – its files are deleted, auto.ts).
// Owns: the specs, their pins and the pick by RAM. Never: downloads, runs a model or reads settings.

import type { LocalSpeechModel } from '../../shared/model/local-speech-models.ts';
import { EMBEDDING_PICKS } from '../../shared/model/models-uses.ts';
import { isInstalled } from '../voice/local/store.ts';

export type LocalEmbeddingKey = (typeof EMBEDDING_PICKS)[number];
/** The values of routing.embeddings that mean one of this PC's own models (besides "auto"). */
export const LOCAL_EMBEDDING_KEYS: readonly LocalEmbeddingKey[] = EMBEDDING_PICKS;

/** Auto thresholds use reported total RAM, allowing for hardware reservations on 32 GB and 8 GB PCs. */
export const LARGE_MIN_RAM_MB = 28_000;
export const STANDARD_MIN_RAM_MB = 7_000;

export interface LocalEmbeddingSpec {
  key: LocalEmbeddingKey;
  /** Stored with every vector: vectors of two ids are never compared. */
  id: string;
  /** Its name wherever a person or an agent reads what searches by meaning. */
  name: string;
  /** One plain line for the settings row. */
  about: string;
  tokenizer: 'byte-bpe' | 'bpe' | 'wordpiece';
  /** Take the first token, average all tokens, or use the vector the graph already pooled. */
  pooling: 'cls' | 'mean' | 'pooled';
  /** The tokenizer adds its start and end tokens. */
  special: boolean;
  model: LocalSpeechModel;
  tokenizerFile: LocalSpeechModel;
  /** The share of meaning in the fused score with this model (the bench's best that keeps what the words find). */
  weight: number;
  /** The RAM it takes while it embeds, as the bench measured it. */
  ramMb: number;
}

const entry = (id: string, label: string, publisher: string, licence: string, licenceUrl: string, file: string, url: string, sha256: string, bytes: number, ramMb: number): LocalSpeechModel => ({
  id, purpose: 'tagging', tier: 'tiny', kind: 'ced', label, publisher, languages: [], licence, licenceUrl, files: [file],
  download: { url, sha256, bytes, format: 'file', file }, sizeMb: Math.ceil(bytes / 1_000_000), ramMb, note: 'Embedding model of the search by meaning.',
});

const MIT = 'https://opensource.org/license/mit';
const APACHE = 'https://www.apache.org/licenses/LICENSE-2.0';
const GRANITE = 'https://huggingface.co/ibm-granite/granite-embedding-97m-multilingual-r2/resolve/d0638e6c9b1f30388df3fd3187951b547c422883';
const GRANITE_RAM_MB = 2_296;
const A8M = 'https://huggingface.co/hotchpotch/bekko-embedding-v1-a8m/resolve/c721113d59a1d91b447450324f51c4b3332c924a';
const STATIC = 'https://huggingface.co/hotchpotch/bekko-static-embedding-v1/resolve/c18167b8f244c1bc6de21ce9b710bac8a29c4615';

export const LOCAL_EMBEDDINGS: Readonly<Record<LocalEmbeddingKey, LocalEmbeddingSpec>> = {
  large: {
    key: 'large', id: 'local:granite-embedding-97m-multilingual-r2-fp32', name: 'Large (IBM granite-embedding-97m-multilingual-r2)',
    about: 'Finds notes across languages – about 415 MB to download and 2.3 GB of RAM while it works',
    tokenizer: 'byte-bpe', pooling: 'cls', special: true, weight: 0.7, ramMb: GRANITE_RAM_MB,
    model: entry('embedding-granite-97m-r2-fp32', 'the embedding model (Large)', 'IBM', 'Apache-2.0', APACHE, 'model.onnx', `${GRANITE}/onnx/model.onnx`,
      '68e592b160673d30250824c1116bc6ab33f70efb22b97c9e1d7ce1e69c1c9d70', 390_004_608, GRANITE_RAM_MB),
    tokenizerFile: entry('embedding-granite-97m-r2-tokenizer', 'the Large embedding model\'s tokenizer', 'IBM', 'Apache-2.0', APACHE, 'tokenizer.json', `${GRANITE}/tokenizer.json`,
      '4f2842d568e2724370aec203652a42ac783c7937f8347a1a2cc7506d71f1582f', 25_301_672, GRANITE_RAM_MB),
  },
  standard: {
    key: 'standard', id: 'local:bekko-embedding-v1-a8m-fp32', name: 'Standard (bekko-embedding-v1-a8m)',
    about: 'Finds notes by meaning, also across German and English – needs about 1 GB of RAM while it works',
    tokenizer: 'bpe', pooling: 'mean', special: true, weight: 0.7, ramMb: 1_000,
    model: entry('embedding-bekko-a8m-fp32', 'the embedding model (Standard)', 'hotchpotch', 'MIT', MIT, 'model.onnx', `${A8M}/onnx/model.onnx`,
      '96d8cc6199e96357b21b2fb12f6d7ffd2d4abc7b182fe94b5468fbd6dc819af7', 130_099_079, 1_000),
    tokenizerFile: entry('embedding-bekko-a8m-tokenizer', 'the Standard embedding model\'s tokenizer', 'hotchpotch', 'MIT', MIT, 'tokenizer.json', `${A8M}/tokenizer.json`,
      '8bd47075711f75a143d1b78e01a41cc65c1c591b00d3cfeffc23db07adce1392', 34_363_442, 1_000),
  },
  small: {
    key: 'small', id: 'local:bekko-static-embedding-v1-int8-d256', name: 'Small (bekko-static-embedding-v1)',
    about: 'Finds notes by meaning a little, very fast and light – for PCs with little memory',
    tokenizer: 'wordpiece', pooling: 'pooled', special: false, weight: 0.5, ramMb: 150,
    model: entry('embedding-bekko-static-int8-d256', 'the embedding model (Small)', 'hotchpotch', 'MIT', MIT, 'model_int8_dim256.onnx', `${STATIC}/onnx/model_int8_dim256.onnx`,
      'b79091ffcc23d499ea0dcc52d6d08e4aecccd1ca8b866d5c02e1f5c082d23158', 52_000_965, 150),
    tokenizerFile: entry('embedding-bekko-static-tokenizer', 'the Small embedding model\'s tokenizer', 'hotchpotch', 'MIT', MIT, 'tokenizer.json', `${STATIC}/tokenizer.json`,
      '308823060352e35bf9fff6b42ef343f31cc68fa800e284568cc44e9cc0f70a73', 5_104_874, 150),
  },
};

/** The models a person can pick, best first. */
export const OFFERED_EMBEDDINGS: readonly LocalEmbeddingSpec[] = EMBEDDING_PICKS.map((key) => LOCAL_EMBEDDINGS[key]);

/** Only Auto (including the legacy "local" setting) follows these thresholds. */
export function autoEmbedding(totalMb: number): LocalEmbeddingSpec {
  if (totalMb >= LARGE_MIN_RAM_MB) return LOCAL_EMBEDDINGS.large;
  return totalMb >= STANDARD_MIN_RAM_MB ? LOCAL_EMBEDDINGS.standard : LOCAL_EMBEDDINGS.small;
}

/** The files of `spec` are on this PC. */
export function embeddingReady(dataDir: string, spec: LocalEmbeddingSpec): boolean {
  return isInstalled(dataDir, spec.model) && isInstalled(dataDir, spec.tokenizerFile);
}
