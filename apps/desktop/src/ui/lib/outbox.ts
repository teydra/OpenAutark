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
import { idbBatch, idbDelete, idbGet, idbSetOnly, idbSweep } from '../pwa/idb.ts';
import { rpc } from './rpc.ts';

/** The storage underneath (IndexedDB in the page, a map in tests). */
export interface KeyValue {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  /** Every value under `prefix`. */
  values(prefix: string): Promise<unknown[]>;
  /** All changes in one transaction; an undefined value deletes its key. */
  batch?(changes: { key: string; value?: unknown }[]): Promise<void>;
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
  batch: (changes) => idbBatch(changes),
};

/** How one user's entries look: their key prefix, an entry's own key and time, and what counts as one. */
export interface OutboxKind<T> {
  prefix: string;
  key(entry: T): string;
  at(entry: T): number;
  valid(value: unknown): value is T;
  /**
   * Set when another open page may deliver or hand back an entry too: once storage holds an entry, storage says what it is, and
   * this hears of one that is no longer there (another page's doing; never this page's own `remove`).
   */
  gone?(entry: T): void;
}

/** What became of one entry: a PC has it, a PC will never take it (the user's code handles that), or no answer yet. */
export type Delivered = 'sent' | 'refused' | 'waiting';

export interface DeliveryOptions<T> {
  /** The entries to try, oldest first (default: every entry; a user may drop expired or held ones here). */
  list?(): Promise<T[]>;
  /**
   * Entries of different lanes go out side by side, each lane oldest first; a 'waiting' ends its own lane's round only
   * (25.12.2026: a large file for one chat held up the lines of all others). Default: one lane.
   */
  lane?(entry: T): string;
  /** A draft synced to the PC can still own local files until Send. */
  retain?(entry: T): boolean;
  /** The link to a PC is open: only then does a round that ended 'waiting' come back by itself (default: rpc is open). */
  connected?(): boolean;
  /** Runs `run` after every (re)connect (default: rpc.onOpen). */
  onOpen?(run: () => void): void;
  /** Runs `run` when the browser says the device is online again (default: window's `online`). */
  onOnline?(run: () => void): void;
}

export interface Delivery {
  /**
   * A round now: one at a time in each lane – a call during a round runs one more round after it and, for one lane, gets the
   * same promise. With `lane` it ends with that lane's round (something new was written there); the other lanes at rest get a go
   * too, which nobody waits for. Without it every lane that has entries.
   */
  run(lane?: string): Promise<void>;
  /** Arms the reruns (after every (re)connect and `online`); once. */
  start(): void;
}

export class Outbox<T> {
  private readonly kind: OutboxKind<T>;
  private readonly kv: KeyValue | null;
  private readonly memory = new Map<string, T>();
  /** The entries of a kind with `gone` that storage holds as memory does: only for them storage may overrule memory. */
  private readonly stored = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(kind: OutboxKind<T>, kv: KeyValue | null = pageStorage) {
    this.kind = kind;
    this.kv = kv;
  }

  /** A dependent blob is not on disk yet: this page may deliver the entry, a reload must not claim to have it. */
  keepHere(entry: T): void { this.stored.delete(this.kind.key(entry)); this.memory.set(this.kind.key(entry), entry); }

  /** Keeps an entry: in memory at once, in storage when it can; true when storage holds it (or there is none), false when its write failed. */
  async put(entry: T): Promise<boolean> {
    const key = this.kind.key(entry);
    this.keepHere(entry);
    return !this.kv || (await this.run(async (kv) => {
      await kv.set(this.kind.prefix + key, entry);
      if (this.kind.gone && this.memory.get(key) === entry) this.stored.add(key);
      return true;
    })) === true;
  }

  async get(key: string): Promise<T | undefined> {
    const known = this.memory.get(key);
    if (known && !this.stored.has(key)) return known;
    const read = await this.run(async (kv) => {
      const found = await kv.get(this.kind.prefix + key);
      const value = this.kind.valid(found) ? found : undefined;
      this.follow(key, value);
      return { value };
    });
    return this.memory.get(key) ?? (known ? undefined : read?.value);
  }

  /** Every entry, oldest first (memory and storage together: a reload's entries are only in storage). */
  async list(): Promise<T[]> {
    const read = await this.run(async (kv) => {
      const found = new Map((await kv.values(this.kind.prefix)).filter(this.kind.valid).map((value) => [this.kind.key(value), value]));
      for (const key of [...this.stored]) this.follow(key, found.get(key));
      if (this.kind.gone) for (const [key, value] of found) if (!this.memory.has(key)) { this.memory.set(key, value); this.stored.add(key); }
      return found;
    });
    const all = new Map(this.memory);
    for (const [key, value] of read ?? []) if (!all.has(key)) all.set(key, value);
    return [...all.values()].sort((a, b) => this.kind.at(a) - this.kind.at(b));
  }

  /** Storage was read in its turn: a stored entry is what another page made of it, or gone. A `put` or `remove` since then took the key out of `stored`. */
  private follow(key: string, value: T | undefined): void {
    if (!this.stored.has(key)) return;
    const known = this.memory.get(key);
    if (value) { this.memory.set(key, value); return; }
    this.memory.delete(key);
    this.stored.delete(key);
    if (known) this.kind.gone?.(known);
  }

  async remove(key: string): Promise<void> {
    this.memory.delete(key);
    this.stored.delete(key);
    await this.run((kv) => kv.remove(this.kind.prefix + key));
  }

  /**
   * The one send loop for this outbox: `send` gives one entry to a PC. 'sent' and 'refused' remove the entry (what a
   * refusal means – text given back, a toast – is `send`'s own business); the first 'waiting' ends the round (of its lane). A round
   * that ended 'waiting' comes back after againIn(tries, PACE.send) while connected (tries start again after any 'sent').
   */
  delivery(send: (entry: T) => Promise<Delivered>, options: DeliveryOptions<T> = {}): Delivery {
    const list = options.list ?? (() => this.list());
    const connected = options.connected ?? (() => rpc.status.peek() === 'open');
    /** The rounds that run now by lane, and the lanes asked for again meanwhile. */
    const rounds = new Map<string, Promise<void>>();
    const again = new Set<string>();
    /** The entries on their way now by key: a lane can take another name meanwhile (a chat's id changes), and its entry would go twice at once. */
    const trying = new Map<string, Promise<unknown>>();
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let started = false;
    const rest = () => { clearTimeout(timer); timer = undefined; };

    const attempt = (entry: T, key: string): Promise<Delivered> => {
      const own = (async () => {
        const outcome = await send(entry);
        if (outcome !== 'waiting' && !options.retain?.(entry)) await this.remove(key);
        return outcome;
      })().finally(() => { trying.delete(key); });
      trying.set(key, own.catch(() => undefined));
      return own;
    };
    const drain = (lane: string): Promise<void> => {
      const running = rounds.get(lane);
      if (running) { again.add(lane); return running; }
      const round = (async () => {
        let waiting = false;
        try {
          do {
            again.delete(lane);
            waiting = false;
            for (const entry of await list()) {
              if (options.lane && options.lane(entry) !== lane) continue;
              const key = this.kind.key(entry), elsewhere = trying.get(key);
              if (elsewhere) { await elsewhere; again.add(lane); break; } // then what is left, read anew
              const outcome = await attempt(entry, key);
              if (outcome === 'sent') tries = 0;
              if (outcome === 'waiting') { waiting = true; break; }
            }
          } while (again.has(lane));
        } finally {
          rounds.delete(lane);
          if (waiting && !timer && connected()) { // one timer for all lanes: it runs whatever waits
            timer = setTimeout(() => { timer = undefined; void run().catch(() => undefined); }, againIn(++tries, PACE.send));
            (timer as { unref?: () => void }).unref?.(); // never keeps a test process alive
          }
        }
      })();
      rounds.set(lane, round);
      return round;
    };
    const everyLane = async (laneOf: (entry: T) => string, pick: (lane: string) => boolean = () => true): Promise<void> => {
      await Promise.all([...new Set((await list()).map(laneOf))].filter(pick).map(drain));
    };
    const run = (lane?: string): Promise<void> => {
      if (!options.lane) { if (!rounds.size) rest(); return drain(''); }
      if (lane === undefined) { rest(); return everyLane(options.lane); }
      const own = drain(lane);
      void everyLane(options.lane, (other) => other !== lane && !rounds.has(other)).catch(() => undefined); // their timer stays: a lane that still waits keeps its pace
      return own;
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
