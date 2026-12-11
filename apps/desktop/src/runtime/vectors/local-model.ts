// The embedding models this PC runs itself, no account needed (catalog and measurements: local-catalog.ts): fetched by the local
// speech download (resumes, checks the SHA-256, checks the disk) and run in a worker thread that ends after IDLE_MS, which
// gives its memory back.
// MiniLM's first measurement (01.11.2026, the 8 GB reference PC, i3-1215U, busy, ONNX Runtime WebAssembly, 2 threads): load 2-3.5 s;
// a query 30-60 ms; a 1800-character chunk (~380 tokens) 415-600 ms; 430-530 MB while loaded, back to 90 MB when the worker ends.
// The WebAssembly build is on purpose: the native onnxruntime-node crashed this process on load (segfault) and needs
// binaries Windows may block.
// Owns: the model's files, the runtime's location, the worker's life. Never: stores vectors or decides what is embedded.

import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { installModel, type DownloadFetch } from '../voice/local/download.ts';
import { modelDir } from '../voice/local/store.ts';
import type { Embedder } from './embedders.ts';
import { embeddingReady, LOCAL_EMBEDDINGS, type LocalEmbeddingSpec } from './local-catalog.ts';
import { WORKER_SOURCE } from './local-worker.ts';

/** The id of the legacy MiniLM's vectors. */
export const LOCAL_EMBEDDING_ID = LOCAL_EMBEDDINGS.minilm.id;
/** The legacy model's name. */
export const LOCAL_EMBEDDING_NAME = LOCAL_EMBEDDINGS.minilm.name;

const THREADS = 2;
const IDLE_MS = 2 * 60_000;
/** After this many failed downloads or loads this runtime stops offering the local model (finding goes by words until the next start). */
const MAX_FAILURES = 3;

/** ONNX Runtime's Node entry and its wasm folder, outside the asar (a worker and its wasm need real files); undefined: not installed. */
export function runtimeFiles(resolve: (id: string) => string = createRequire(import.meta.url).resolve): { ortFile: string; wasmUrl: string } | undefined {
  try {
    const ortFile = resolve('onnxruntime-web').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    return { ortFile, wasmUrl: pathToFileURL(path.dirname(ortFile) + path.sep).href };
  } catch { return undefined; }
}

/** This PC can run a model of its own: the runtime is there and this is no isolated test profile (no network download there, like the speech model). */
export function localPossible(enabled: boolean = !process.env.WORKFORCE_TEST_DATA): boolean {
  return enabled && Boolean(runtimeFiles());
}

interface Waiting { resolve: (vector: Float32Array) => void; reject: (error: Error) => void }

export interface LocalEmbedderDeps {
  dataDir: string;
  spec: LocalEmbeddingSpec;
  /** Default: not in an isolated test profile. */
  enabled?: boolean;
  fetch?: DownloadFetch;
  /** Threads of the model's runtime (default 2: it works beside the person's own work). */
  threads?: number;
}

export class LocalEmbedder implements Embedder {
  readonly id: string;
  readonly batch = 1;
  readonly remote = false;
  readonly spec: LocalEmbeddingSpec;
  readonly weight: number;
  private readonly deps: LocalEmbedderDeps;
  private readonly files = runtimeFiles();
  private failures = 0;
  private installing?: Promise<void>;
  private worker?: Worker;
  private idle?: ReturnType<typeof setTimeout>;
  private seq = 0;
  private readonly waiting = new Map<number, Waiting>();

  constructor(deps: LocalEmbedderDeps) {
    this.deps = deps;
    this.spec = deps.spec;
    this.id = deps.spec.id;
    this.weight = deps.spec.weight;
  }

  /** Can serve (downloaded, or able to download). */
  possible(): boolean {
    return (this.deps.enabled ?? !process.env.WORKFORCE_TEST_DATA) && Boolean(this.files) && this.failures < MAX_FAILURES;
  }

  /** Its files are on this PC: only then does a search use it (until then the words stand alone). */
  ready(): boolean {
    return embeddingReady(this.deps.dataDir, this.spec);
  }

  /** Fetches the files when they are not here yet (joins a running download); rejects when the download fails. */
  install(): Promise<void> {
    if (this.ready()) return Promise.resolve();
    this.installing ??= (async () => {
      const options = { dataDir: this.deps.dataDir, ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}) };
      await installModel(this.spec.tokenizerFile, options);
      await installModel(this.spec.model, options);
    })().catch((error: unknown) => { this.failures++; throw error; }).finally(() => { this.installing = undefined; });
    return this.installing;
  }

  async embed(texts: string[], purpose: 'query' | 'document'): Promise<Float32Array[]> {
    await this.install();
    const out: Float32Array[] = [];
    for (const text of texts) out.push(await this.one(text, purpose));
    return out;
  }

  /** Ends the worker now (shutdown). */
  stop(): void {
    this.end(new Error('The embedding model was stopped.'));
  }

  private one(text: string, purpose: 'query' | 'document'): Promise<Float32Array> {
    const worker = this.running();
    const seq = ++this.seq;
    if (this.idle) clearTimeout(this.idle);
    this.idle = undefined;
    worker.ref();
    return new Promise((resolve, reject) => {
      this.waiting.set(seq, { resolve, reject });
      worker.postMessage({ seq, text, purpose });
    });
  }

  private running(): Worker {
    if (this.worker) return this.worker;
    const files = this.files;
    if (!files) throw new Error('The local embedding runtime is not installed.');
    const { spec } = this;
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: {
        ...files, threads: this.deps.threads ?? THREADS, tokenizer: spec.tokenizer, pooled: spec.pooled,
        modelFile: path.join(modelDir(this.deps.dataDir, spec.model), spec.model.files[0]),
        tokenizerFile: path.join(modelDir(this.deps.dataDir, spec.tokenizerFile), spec.tokenizerFile.files[0]),
      },
    });
    worker.on('message', (message: { seq?: number; vector?: Float32Array; error?: string; failed?: string }) => {
      if (message.failed) { this.failures++; this.end(new Error('The embedding model could not be loaded on this PC.', { cause: message.failed })); return; }
      if (message.seq === undefined) return;
      const waiter = this.waiting.get(message.seq);
      this.waiting.delete(message.seq);
      if (message.vector) waiter?.resolve(message.vector); else waiter?.reject(new Error(message.error ?? 'The embedding model failed.'));
      if (!this.waiting.size) this.rest(worker);
    });
    worker.on('error', (error) => { this.failures++; this.end(error instanceof Error ? error : new Error(String(error))); });
    worker.on('exit', () => { if (this.worker === worker) this.end(new Error('The embedding model stopped.')); });
    this.worker = worker;
    return worker;
  }

  /** Nothing open: the worker no longer keeps the process alive and ends after IDLE_MS. */
  private rest(worker: Worker): void {
    worker.unref();
    this.idle = setTimeout(() => this.end(new Error('idle')), IDLE_MS);
    (this.idle as { unref?: () => void }).unref?.();
  }

  private end(reason: Error): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = undefined;
    const worker = this.worker;
    this.worker = undefined;
    for (const waiter of this.waiting.values()) waiter.reject(reason);
    this.waiting.clear();
    void worker?.terminate();
  }
}
