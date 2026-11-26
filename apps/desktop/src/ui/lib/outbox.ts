// The page's one outbox (Schlank 26.11.2026): what the person wrote on this device and no PC holds yet – a chat line
// (chat/pending-sends.ts), a feedback report (feedback/outbox.ts), a dictation piece whose upload failed
// (lib/take-store.ts). Each user keeps its entries under its own key prefix in this page's IndexedDB (pwa/idb.ts's one
// store) and in memory, so an entry is there at once and survives a reload, a crash or a dead link; where IndexedDB is
// blocked (private window, a test) it lives in memory only, until the page closes. Storage is per origin: an entry
// written under one origin waits there and goes out the next time the page runs under that origin again.
// Storage calls run one after another, and storage trouble never fails a write: the entry stays in memory.
// Owns: the entries' storage. Never: delivers anything (each user gives its entries to a PC and removes them).

import { idbDelete, idbGet, idbSet, idbSweep } from '../pwa/idb.ts';

/** The storage underneath (IndexedDB in the page, a map in tests). */
export interface KeyValue {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  /** Every value under `prefix`. */
  values(prefix: string): Promise<unknown[]>;
}

/** This page's IndexedDB (null where there is none). */
export const pageStorage: KeyValue | null = typeof indexedDB === 'undefined' ? null : {
  get: (key) => idbGet(key),
  set: (key, value) => idbSet(key, value),
  remove: (key) => idbDelete(key),
  values: async (prefix) => {
    const out: unknown[] = [];
    await idbSweep(prefix, (value) => { out.push(value); return false; }); // a read: nothing is deleted
    return out;
  },
};

/** How one user's entries look: their key prefix, an entry's own key and time, and what counts as one. */
export interface OutboxKind<T> {
  prefix: string;
  key(entry: T): string;
  at(entry: T): number;
  valid(value: unknown): value is T;
}

export class Outbox<T> {
  private readonly kind: OutboxKind<T>;
  private readonly kv: KeyValue | null;
  private readonly memory = new Map<string, T>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(kind: OutboxKind<T>, kv: KeyValue | null = pageStorage) {
    this.kind = kind;
    this.kv = kv;
  }

  /** Keeps an entry: in memory at once, in storage when it can. */
  put(entry: T): Promise<void> {
    const key = this.kind.key(entry);
    this.memory.set(key, entry);
    return this.run((kv) => kv.set(this.kind.prefix + key, entry)).then(() => undefined);
  }

  async get(key: string): Promise<T | undefined> {
    const known = this.memory.get(key);
    if (known) return known;
    const value = await this.run((kv) => kv.get(this.kind.prefix + key));
    return this.kind.valid(value) ? value : undefined;
  }

  /** Every entry, oldest first (memory and storage together: a reload's entries are only in storage). */
  async list(): Promise<T[]> {
    const all = new Map(this.memory);
    for (const value of await this.run((kv) => kv.values(this.kind.prefix)) ?? []) {
      if (this.kind.valid(value) && !all.has(this.kind.key(value))) all.set(this.kind.key(value), value);
    }
    return [...all.values()].sort((a, b) => this.kind.at(a) - this.kind.at(b));
  }

  async remove(key: string): Promise<void> {
    this.memory.delete(key);
    await this.run((kv) => kv.remove(this.kind.prefix + key));
  }

  /** A storage call in line with the others; undefined when there is no storage or it failed. */
  run<R>(task: (kv: KeyValue) => Promise<R> | R): Promise<R | undefined> {
    const kv = this.kv;
    if (!kv) return Promise.resolve(undefined);
    const next = this.queue.then(() => task(kv)).then((value) => value, () => undefined);
    this.queue = next;
    return next;
  }
}
