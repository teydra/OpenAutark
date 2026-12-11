// The search by meaning needs no setup (11.12.2026, owner: "standardmäßig ist immer eine intelligente Wortsuche drin … wird auch
// verwendet"): while routing.embeddings picks one of this PC's own models (by default "auto": Standard from about 8 GB of RAM, else
// Small – models/embeddings.ts), this fetches its files in the background START_DELAY_MS after the start (and again when the setting
// changes), then queues every memory note for the model (services.knowledge.indexMeaning; the vectors' background queue embeds them,
// resumable: a note that has its vector is skipped). Until the files are here nothing hands the search an embedder, so it goes by
// words alone; a model change finds every note without a vector of the new model and embeds it again. A disk that would be left with
// less than LOW_DISK_BYTES, or an isolated test profile (WORKFORCE_TEST_DATA), downloads nothing; a failed download is tried again at
// the next start or settings change (the embedder stops offering itself after MAX_FAILURES, local-model.ts).
// Owns: when the model's files are fetched and the notes queued. Never: embeds, ranks or changes a setting.

import type { RuntimeServices } from '../contracts.ts';
import { embeddingChoice } from '../models/embeddings.ts';
import { diskFree } from '../voice/local/download.ts';
import { speechRoot } from '../voice/local/store.ts';
import type { LocalEmbeddingKey } from './local-catalog.ts';
import { localPossible, type LocalEmbedder } from './local-model.ts';

export const START_DELAY_MS = 30_000;
/** Disk space that must stay free after the download. */
export const LOW_DISK_BYTES = 2_000_000_000;

export interface SearchModelAutoDeps {
  services: () => RuntimeServices;
  /** The local embedder of a model (one per model, vectors/create.ts). */
  local: (key: LocalEmbeddingKey) => LocalEmbedder;
  delayMs?: number;
  /** Default: not in an isolated test profile (WORKFORCE_TEST_DATA – no network download there). */
  enabled?: boolean;
  /** Free bytes on the disk of `dir` (default statfs; undefined = unknown, not checked). */
  freeDisk?: (dir: string) => Promise<number | undefined>;
}

export class SearchModelAuto {
  private readonly deps: SearchModelAutoDeps;
  private offs: Array<() => void> = [];
  private timer?: ReturnType<typeof setTimeout>;
  private armed = false;
  private job?: Promise<void>;
  private again = false;
  /** The model whose notes are queued in this run of the app. */
  private indexed?: string;

  constructor(deps: SearchModelAutoDeps) { this.deps = deps; }

  start(): void {
    if (this.offs.length || !(this.deps.enabled ?? !process.env.WORKFORCE_TEST_DATA)) return;
    this.offs.push(this.deps.services().bus.on('settings.updated', () => { if (this.armed) void this.check(); }));
    this.timer = setTimeout(() => { this.timer = undefined; this.armed = true; void this.check(); }, this.deps.delayMs ?? START_DELAY_MS);
    (this.timer as { unref?: () => void }).unref?.();
  }

  stop(): void {
    for (const off of this.offs.splice(0)) off();
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.armed = false;
  }

  /** Fetches the chosen local model when it is not here and queues the notes; a call while one runs asks for one more round after it. Resolves when it ended. */
  check(): Promise<void> {
    if (this.job) { this.again = true; return this.job; }
    this.job = this.run().finally(() => {
      this.job = undefined;
      if (this.again && this.armed) { this.again = false; void this.check(); }
    });
    return this.job;
  }

  private async run(): Promise<void> {
    const s = this.deps.services();
    try {
      const choice = embeddingChoice(s, localPossible(this.deps.enabled));
      if (choice?.kind !== 'local') return;
      const embedder = this.deps.local(choice.model);
      if (!embedder.possible()) return;
      if (!embedder.ready()) {
        const { spec } = embedder;
        const needed = spec.model.download.bytes + spec.tokenizerFile.download.bytes + LOW_DISK_BYTES;
        const free = await (this.deps.freeDisk ?? diskFree)(speechRoot(s.paths.data)).catch(() => undefined);
        if (free !== undefined && free < needed) { s.log.info('search model not downloaded: disk low', { model: spec.id }); return; }
        s.log.info('search model download', { model: spec.id });
        await embedder.install();
        s.log.info('search model installed', { model: spec.id });
      }
      if (this.indexed === embedder.id) return; // every note is queued once per start and model; a note that changes queues itself (knowledge/memory-follow.ts)
      this.indexed = embedder.id;
      const queued = await s.knowledge.indexMeaning?.();
      if (queued) s.log.info('notes queued for the search model', { model: embedder.id, notes: queued });
    } catch (error) {
      s.log.warn('search model not ready', { error: String(error) });
    }
  }
}
