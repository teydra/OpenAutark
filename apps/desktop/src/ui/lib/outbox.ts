// The page's one outbox (Schlank 26.11.2026): what the person wrote on this device and no PC holds yet – a chat line
// (chat/pending-sends.ts), a feedback report (feedback/feedback.ts), a dictation piece whose upload failed
// (lib/take-store.ts). Each user keeps its entries under its own key prefix in this page's IndexedDB (pwa/idb.ts's one
// store) and in memory, so an entry is there at once and survives a reload, a crash or a dead link; where IndexedDB is
// blocked (private window, a test) it lives in memory only, until the page closes. Storage is per origin: an entry
// written under one origin waits there and goes out the next time the page runs under that origin again.
// Storage calls run one after another, and storage trouble never fails a write: the entry stays in memory.
// Einfach-Runde 29.11.2026: one send loop (lib/outbox.ts) and one waiting rule (shared/flow/again.ts). Before, the chat,
// the feedback reports and the dictation pieces each had their own loop and timer; now each gives `delivery` its one
// `send` for one entry, and the loop does the rest: oldest first, one at a time, the first 'waiting' ends the round, a round
// again after every (re)connect and `online`, and – while the link is open – after againIn(tries, PACE.send).
// Owns: the entries' storage and the one send loop (order, rounds, when to try again). Never: knows what an entry is
// or how it goes to a PC (each user's `send` does that and says what became of the entry).

import { PACE, againIn } from '../../shared/flow/again.ts';
import { idbDelete, idbGet, idbSetOnly, idbSweep } from '../pwa/idb.ts';
import { rpc } from './rpc.ts';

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
  set: (key, value) => idbSetOnly(key, value), // on a full disk files a PC can give again make room (24.12.2026)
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

/** What became of one entry: a PC has it, a PC will never take it (the user's code handles that), or no answer yet. */
export type Delivered = 'sent' | 'refused' | 'waiting';

export interface DeliveryOptions<T> {
  /** The entries to try, oldest first (default: every entry; a user may drop expired or held ones here). */
  list?(): Promise<T[]>;
  /** The link to a PC is open: only then does a round that ended 'waiting' come back by itself (default: rpc is open). */
  connected?(): boolean;
  /** Runs `run` after every (re)connect (default: rpc.onOpen). */
  onOpen?(run: () => void): void;
  /** Runs `run` when the browser says the device is online again (default: window's `online`). */
  onOnline?(run: () => void): void;
}

export interface Delivery {
  /** A round now: one at a time – a call during a round runs one more round after it and gets the same promise. */
  run(): Promise<void>;
  /** Arms the reruns (after every (re)connect and `online`); once. */
  start(): void;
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

  /** Keeps an entry: in memory at once, in storage when it can; true when storage holds it (or there is none), false when its write failed. */
  async put(entry: T): Promise<boolean> {
    const key = this.kind.key(entry);
    this.memory.set(key, entry);
    return !this.kv || (await this.run(async (kv) => { await kv.set(this.kind.prefix + key, entry); return true; })) === true;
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

  /**
   * The one send loop for this outbox: `send` gives one entry to a PC. 'sent' and 'refused' remove the entry (what a
   * refusal means – text given back, a toast – is `send`'s own business); the first 'waiting' ends the round. A round
   * that ended 'waiting' comes back after againIn(tries, PACE.send) while connected (tries start again after any 'sent').
   */
  delivery(send: (entry: T) => Promise<Delivered>, options: DeliveryOptions<T> = {}): Delivery {
    const list = options.list ?? (() => this.list());
    const connected = options.connected ?? (() => rpc.status.peek() === 'open');
    let round: Promise<void> | null = null;
    let again = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let started = false;

    const run = (): Promise<void> => {
      if (round) { again = true; return round; }
      clearTimeout(timer);
      timer = undefined;
      round = (async () => {
        let waiting = false;
        try {
          do {
            again = false;
            waiting = false;
            for (const entry of await list()) {
              const outcome = await send(entry);
              if (outcome !== 'waiting') await this.remove(this.kind.key(entry));
              if (outcome === 'sent') tries = 0;
              if (outcome === 'waiting') { waiting = true; break; }
            }
          } while (again);
        } finally {
          round = null;
          if (waiting && !timer && connected()) {
            timer = setTimeout(() => { timer = undefined; void run().catch(() => undefined); }, againIn(++tries, PACE.send));
            (timer as { unref?: () => void }).unref?.(); // never keeps a test process alive
          }
        }
      })();
      return round;
    };
    const trigger = () => { void run().catch(() => undefined); };

    return {
      run,
      start() {
        if (started) return;
        started = true;
        (options.onOpen ?? ((fn) => { rpc.onOpen(fn); }))(trigger);
        (options.onOnline ?? ((fn) => { if (typeof window !== 'undefined') window.addEventListener('online', fn); }))(trigger);
      },
    };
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
