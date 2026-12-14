// The search by meaning needs no setup (11.12.2026, owner: "standardmäßig ist immer eine intelligente Wortsuche drin … wird auch
// verwendet"): while routing.embeddings picks one of this PC's own models (by default "auto" by total RAM – local-catalog.ts),
// this fetches its files in the background START_DELAY_MS after the start (and again when the setting
// changes). Large waits for busy turns, free memory or disk space and retries after RESOURCE_RETRY_MS. Once installed,
// this queues every memory note for the model (services.knowledge.indexMeaning; the vectors' background queue embeds them,
// resumable: a note that has its vector is skipped). Until the files are here nothing hands the search an embedder, so it goes by
// words alone; a model change finds every note without a vector of the new model and embeds it again. A disk that would be left with
// less than LOW_DISK_BYTES (checked by the download itself, voice/local/download.ts keepFree), or an isolated test profile
// (WORKFORCE_TEST_DATA), downloads nothing; a failed download is tried again at the next start or settings change (the embedder stops
// offering itself after MAX_FAILURES, local-model.ts). A running download ends when the choice stops being this model (Off, another
// model, a connected one) and at the stop; its .part file stays for a later try.
// Owns: when the model's files are fetched and the notes queued. Never: embeds, ranks or changes a setting.

import { rm, stat } from 'node:fs/promises';
import os from 'node:os';
import type { RuntimeServices } from '../contracts.ts';
import { embeddingChoice } from '../models/embeddings.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { memoryFit } from '../../shared/model/local-speech-models.ts';
import { modelDir, partFile, START_DELAY_MS } from '../voice/local/store.ts';
import type { LocalEmbeddingKey } from './local-catalog.ts';
import { localPossible, type LocalEmbedder } from './local-model.ts';

const RESOURCE_RETRY_MS = 5 * 60_000;

/** The folders of the MiniLM that 0.3.x downloaded for the search by meaning (135 MB): no model of this version uses them. */
export const LEGACY_MODEL_IDS = ['embedding-minilm-l12-int8', 'embedding-minilm-l12-tokenizer'] as const;

/** Deletes the old MiniLM's folders and partial downloads; returns how many existed. */
export async function removeLegacyModels(dataDir: string): Promise<number> {
  let removed = 0;
  for (const id of LEGACY_MODEL_IDS) {
    for (const target of [modelDir(dataDir, { id }), partFile(dataDir, { id })]) {
      const found = await stat(target).then(() => true, () => false);
      if (found) { await rm(target, { recursive: true, force: true }); removed++; }
    }
  }
  return removed;
}

export interface SearchModelAutoDeps {
  services: () => RuntimeServices;
  /** The local embedder of a model (one per model, vectors/create.ts). */
  local: (key: LocalEmbeddingKey) => LocalEmbedder;
  delayMs?: number;
  /** Default: not in an isolated test profile (WORKFORCE_TEST_DATA – no network download there); see localPossible. */
  enabled?: boolean;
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
  /** The old MiniLM's files were looked for in this run of the app. */
  private tidied = false;
  /** The running download: its model and the signal that ends it. */
  private download?: { model: string; abort: AbortController };

  constructor(deps: SearchModelAutoDeps) { this.deps = deps; }

  start(): void {
    if (this.offs.length || !localPossible(this.deps.enabled)) return;
    this.offs.push(this.deps.services().bus.on('settings.updated', () => { if (!this.armed) return; this.endUnchosen(); void this.check(); }));
    this.schedule(this.deps.delayMs ?? START_DELAY_MS);
  }

  stop(): void {
    this.armed = false;
    this.again = false;
    this.clearTimer();
    this.download?.abort.abort();
    for (const off of this.offs.splice(0)) off();
  }

  /** The start delay and the wait for resources share one timer. */
  private schedule(ms: number): void {
    const timer = setTimeout(() => {
      if (this.timer !== timer) return;
      this.timer = undefined;
      this.armed = true;
      void this.check();
    }, ms);
    this.timer = timer;
    (timer as { unref?: () => void }).unref?.();
  }

  private clearTimer(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private retryLarge(embedder: LocalEmbedder): void {
    if (!this.armed || this.timer !== undefined || embedder.spec.key !== 'large') return;
    // Waiting can free RAM, but cannot change the PC's total RAM or its reserve.
    if (memoryFit(embedder.spec.ramMb, Math.round(os.totalmem() / 1_048_576)) === 'too-big') return;
    this.schedule(RESOURCE_RETRY_MS);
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

  /** The download of a model the person no longer chose (Off, another model, a connected one) ends at once. */
  private endUnchosen(): void {
    if (!this.download) return;
    try {
      const choice = embeddingChoice(this.deps.services(), localPossible(this.deps.enabled));
      if (choice?.kind !== 'local' || choice.model !== this.download.model) this.download.abort.abort();
    } catch { this.download.abort.abort(); }
  }

  private async run(): Promise<void> {
    const s = this.deps.services();
    try {
      const choice = embeddingChoice(s, localPossible(this.deps.enabled));
      if (this.armed && this.timer !== undefined) {
        // Unrelated settings updates must neither bypass nor postpone a pending retry.
        if (choice?.kind === 'local' && choice.model === 'large') return;
        this.clearTimer();
      }
      if (choice?.kind !== 'local') return;
      const embedder = this.deps.local(choice.model);
      if (!embedder.possible()) return;
      if (!embedder.ready()) {
        if (choice.model === 'large' && s.memoryWaits?.()) return this.retryLarge(embedder);
        const abort = new AbortController();
        this.download = { model: choice.model, abort };
        s.log.info('search model download', { model: embedder.spec.id });
        try {
          await embedder.install(abort.signal);
        } catch (error) {
          if (!abort.signal.aborted && error instanceof WorkforceError && error.code !== 'cancelled'
            && (error.details?.memory === true || error.details?.disk === true)) this.retryLarge(embedder);
          throw error;
        } finally { this.download = undefined; }
        s.log.info('search model installed', { model: embedder.spec.id });
      }
      if (!this.tidied) { this.tidied = true; if (await removeLegacyModels(s.paths.data)) s.log.info('the older search model removed from this PC'); }
      if (this.indexed === embedder.id) return; // every note is queued once per start and model; a note that changes queues itself (knowledge/memory-follow.ts)
      this.indexed = embedder.id;
      const queued = await s.knowledge.indexMeaning?.();
      if (queued) s.log.info('notes queued for the search model', { model: embedder.id, notes: queued });
    } catch (error) {
      if (error instanceof WorkforceError && error.code === 'cancelled') s.log.info('search model download stopped', { error: error.message });
      else if (error instanceof WorkforceError && error.details?.disk === true) s.log.info('search model not downloaded: disk low', { error: error.message });
      else if (error instanceof WorkforceError && error.details?.memory === true) s.log.info('search model not downloaded: memory low', { error: error.message });
      else s.log.warn('search model not ready', { error: String(error) });
    }
  }
}
