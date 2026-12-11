// The embedding models this PC can run itself – the one catalog, one home: what each is, where its files come from (pinned to a
// revision and a SHA-256), how its text is cut into ids and how a vector is made of the model's answer, and which one "auto" takes.
// Measured 11.12.2026 (teydra-linux search bench: 126 questions over 1,178 real memory notes, the right note first / in the top 5):
// words alone 41/54; the old MiniLM with raw-sum blend 46/64; bekko-embedding-v1-a8m with the words, min-max fused (vectors.ts
// fuse) 62–66/87–91; bekko-static-embedding-v1 256 with the words 46–47/67–68. Cost a8m fp32: 130 MB file + 34 MB tokenizer, ~41 ms
// per 200 characters, ~130 s for 1,000 notes at 4 threads, ~1 GB process while it runs; static-256: 52 MB + 5 MB, 0.5 ms, ~1 s for 1,000 notes.
// The a8m quint8 file is AVX2-only and its maker names it "not recommended", so fp32 it is.
// The settings value (routing.embeddings): "auto" (this PC's best that fits: Standard from STANDARD_MIN_RAM_MB, else Small), "standard",
// "small", "off", "minilm" (the legacy model, only by name; "local" of older settings files means auto) or a connected model.
// Slot for a "strong" entry: add its spec here and its key to LOCAL_EMBEDDING_KEYS – nothing else reads the list.
// Owns: the specs, their pins and the pick by RAM. Never: downloads, runs a model or reads settings.

import type { LocalSpeechModel } from '../../shared/model/local-speech-models.ts';
import { EMBEDDING_PICKS } from '../../shared/model/models-uses.ts';
import { isInstalled } from '../voice/local/store.ts';

export type LocalEmbeddingKey = (typeof EMBEDDING_PICKS)[number] | 'minilm';
/** The values of routing.embeddings that mean one of this PC's own models (besides "auto"). */
export const LOCAL_EMBEDDING_KEYS: readonly LocalEmbeddingKey[] = [...EMBEDDING_PICKS, 'minilm'];

/** Total RAM from which "auto" takes the Standard model. 8 GB machines report 7.4–7.9 GB, so the line sits below 8,000. */
export const STANDARD_MIN_RAM_MB = 7_000;

export interface LocalEmbeddingSpec {
  key: LocalEmbeddingKey;
  /** Stored with every vector: vectors of two ids are never compared. */
  id: string;
  /** Its name wherever a person or an agent reads what searches by meaning. */
  name: string;
  /** One plain line for the settings row. */
  about: string;
  tokenizer: 'unigram' | 'bpe' | 'wordpiece';
  /** The model answers with one vector per text (model2vec) instead of one per token (mean-pooled here). */
  pooled: boolean;
  /** The tokenizer adds its start and end tokens; the model is fed position ids when it asks for them. */
  special: boolean;
  model: LocalSpeechModel;
  tokenizerFile: LocalSpeechModel;
  /** The share of meaning in the fused score with this model (the bench's best that keeps what the words find). */
  weight: number;
  /** The RAM it takes while it embeds, as the bench measured it. */
  ramMb: number;
  /** Shown as a choice and taken by "auto". */
  offered: boolean;
}

const entry = (id: string, label: string, publisher: string, licence: string, licenceUrl: string, file: string, url: string, sha256: string, bytes: number, ramMb: number): LocalSpeechModel => ({
  id, purpose: 'tagging', tier: 'tiny', kind: 'ced', label, publisher, languages: [], licence, licenceUrl, files: [file],
  download: { url, sha256, bytes, format: 'file', file }, sizeMb: Math.ceil(bytes / 1_000_000), ramMb, note: 'Embedding model of the search by meaning.',
});

const MIT = 'https://opensource.org/license/mit';
const APACHE = 'https://www.apache.org/licenses/LICENSE-2.0';
const A8M = 'https://huggingface.co/hotchpotch/bekko-embedding-v1-a8m/resolve/c721113d59a1d91b447450324f51c4b3332c924a';
const STATIC = 'https://huggingface.co/hotchpotch/bekko-static-embedding-v1/resolve/c18167b8f244c1bc6de21ce9b710bac8a29c4615';
const MINILM = 'https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/2c4055b12046f11709e9df2c122e59ffbdc2f900';

export const LOCAL_EMBEDDINGS: Readonly<Record<LocalEmbeddingKey, LocalEmbeddingSpec>> = {
  standard: {
    key: 'standard', id: 'local:bekko-embedding-v1-a8m-fp32', name: 'Standard (bekko-embedding-v1-a8m)',
    about: 'Finds notes by meaning, also across German and English – needs about 1 GB of RAM while it works',
    tokenizer: 'bpe', pooled: false, special: true, weight: 0.7, ramMb: 1_000, offered: true,
    model: entry('embedding-bekko-a8m-fp32', 'the embedding model (Standard)', 'hotchpotch', 'MIT', MIT, 'model.onnx', `${A8M}/onnx/model.onnx`,
      '96d8cc6199e96357b21b2fb12f6d7ffd2d4abc7b182fe94b5468fbd6dc819af7', 130_099_079, 1_000),
    tokenizerFile: entry('embedding-bekko-a8m-tokenizer', 'the Standard embedding model\'s tokenizer', 'hotchpotch', 'MIT', MIT, 'tokenizer.json', `${A8M}/tokenizer.json`,
      '8bd47075711f75a143d1b78e01a41cc65c1c591b00d3cfeffc23db07adce1392', 34_363_442, 1_000),
  },
  small: {
    key: 'small', id: 'local:bekko-static-embedding-v1-int8-d256', name: 'Small (bekko-static-embedding-v1)',
    about: 'Finds notes by meaning a little, very fast and light – for PCs with little memory',
    tokenizer: 'wordpiece', pooled: true, special: false, weight: 0.5, ramMb: 150, offered: true,
    model: entry('embedding-bekko-static-int8-d256', 'the embedding model (Small)', 'hotchpotch', 'MIT', MIT, 'model_int8_dim256.onnx', `${STATIC}/onnx/model_int8_dim256.onnx`,
      'b79091ffcc23d499ea0dcc52d6d08e4aecccd1ca8b866d5c02e1f5c082d23158', 52_000_965, 150),
    tokenizerFile: entry('embedding-bekko-static-tokenizer', 'the Small embedding model\'s tokenizer', 'hotchpotch', 'MIT', MIT, 'tokenizer.json', `${STATIC}/tokenizer.json`,
      '308823060352e35bf9fff6b42ef343f31cc68fa800e284568cc44e9cc0f70a73', 5_104_874, 150),
  },
  minilm: { // legacy: what 0.3.x offered before; only by its name in settings, never taken by "auto"
    key: 'minilm', id: 'local:paraphrase-multilingual-minilm-l12-v2-int8', name: 'MiniLM-L12 multilingual (older)',
    about: 'The model earlier versions used',
    tokenizer: 'unigram', pooled: false, special: false, weight: 0.5, ramMb: 500, offered: false,
    model: entry('embedding-minilm-l12-int8', 'the embedding model', 'sentence-transformers', 'Apache-2.0', APACHE, 'model_int8.onnx', `${MINILM}/onnx/model_int8.onnx`,
      'd6ea442ff6a891daefed7c83b2f596fc5dc66bf697e4d006236f64f34bbcf4c8', 118_054_609, 500),
    tokenizerFile: entry('embedding-minilm-l12-tokenizer', 'the embedding model\'s tokenizer', 'sentence-transformers', 'Apache-2.0', APACHE, 'tokenizer.json', `${MINILM}/tokenizer.json`,
      'b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441', 17_082_913, 500),
  },
};

/** The models a person can pick, best first. */
export const OFFERED_EMBEDDINGS: readonly LocalEmbeddingSpec[] = [LOCAL_EMBEDDINGS.standard, LOCAL_EMBEDDINGS.small];

/** What "auto" takes on a PC with `totalMb` of RAM: Standard from STANDARD_MIN_RAM_MB, else Small. */
export function autoEmbedding(totalMb: number): LocalEmbeddingSpec {
  return totalMb >= STANDARD_MIN_RAM_MB ? LOCAL_EMBEDDINGS.standard : LOCAL_EMBEDDINGS.small;
}

/** The files of `spec` are on this PC. */
export function embeddingReady(dataDir: string, spec: LocalEmbeddingSpec): boolean {
  return isInstalled(dataDir, spec.model) && isInstalled(dataDir, spec.tokenizerFile);
}
