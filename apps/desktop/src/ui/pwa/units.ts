// The phone's store: every chat, line, task, agent and person this phone has taken from a PC of the company, kept in its
// local database (IndexedDB, the one 'kv' store of pwa/idb.ts, keys `unit:<kind>/<id>`) – what the page shows
// (pwa/local-page.ts), offline and after a broken link too. New things are taken by `feed.pull` ("what came after my
// position"), page by page; the position of each PC is saved after each page (`units.pos`), so a lost link goes on there.
// Whether a pull ever reached the end is saved with it (`full`): until then an empty kind may only be one not here yet.
// A row replaces the one held only when it is newer (logical time, then clock, then writer); only the
// lines the PC removed as old fall out again (`dropOld`).
// The phone writes no rows of its own – its actions are calls the PC carries out.
// Owns: the phone's rows and positions. Never: decides what it may have (the PC does) or writes a row.

import { signal } from '@preact/signals';
import type { FeedPage, FeedRow } from '../../shared/api/methods-receipts.ts';
import { coversLine } from '../../shared/model/chat-ref.ts';
import { idbChange, idbDelete, idbEntries, idbGet, idbPick, idbPut, idbSet } from './idb.ts';

const POS = 'units.pos';
const UNIT = 'unit:';

export interface Held { l: number; at: number; by: string; s: Record<string, unknown> | null }
/** A row the phone holds, with its id; never a removal. */
export interface HeldRow { id: string; l: number; at: number; by: string; s: Record<string, unknown> }
/** A row that changed here: its state now, null when it was removed. */
export interface UnitChange { k: string; id: string; s: Record<string, unknown> | null }
export interface Ask { after?: number; epoch?: string; retry?: Array<[string, string]> }
/** Where this phone is: the list it asked last, its position in every PC's list, the lines the PC could not read yet (asked for again), and whether a pull reached the end once. */
interface Position { epoch: string; after: Record<string, number>; retry?: Array<[string, string]>; full?: true }
/** At most this many lines asked for again (feed.pull's limit). */
const RETRY_MAX = 500;

/** The key/value store underneath (pwa/idb.ts in the page, a map in tests). */
export interface UnitBackend {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  /** `count`: at most that many, in the order of their keys, from the one that follows `after`. */
  entries(prefix: string, after?: string, count?: number): Promise<Array<[string, unknown]>>;
  /** Recheck a row during its removal (shared IndexedDB). */
  removeIf?(key: string, match: (value: unknown) => boolean): Promise<boolean>;
  /** Several values in their order, in one step (without it: one by one). */
  pick?(keys: readonly string[]): Promise<unknown[]>;
  /** Several rows in one step, undefined removes (without it: one by one). */
  put?(rows: ReadonlyArray<readonly [string, unknown]>): Promise<void>;
}

/** The page's IndexedDB (pwa/idb.ts, the one 'kv' store). */
export const idbUnitBackend: UnitBackend = {
  get: (key) => idbGet(key), set: idbSet, delete: idbDelete, entries: idbEntries, pick: idbPick, put: idbPut,
  removeIf: (key, match) => idbChange([key], ([value]) => match(value) ? [[key, undefined]] : undefined),
};

/** Several values of a backend, in the order of the keys. */
export const pickOf = (backend: UnitBackend, keys: readonly string[]): Promise<unknown[]> =>
  (backend.pick ? backend.pick(keys) : Promise.all(keys.map((key) => backend.get(key))));

const valid = (raw: unknown): raw is FeedRow => {
  const row = raw as FeedRow;
  return Boolean(row) && typeof row.k === 'string' && /^[a-z_.-]{1,40}$/.test(row.k) && typeof row.id === 'string' && row.id.length > 0 && row.id.length <= 300
    && Number.isFinite(row.l) && Number.isFinite(row.at) && typeof row.by === 'string' && (row.s === null || (typeof row.s === 'object' && !Array.isArray(row.s)));
};

const heldRow = (id: string, value: unknown): HeldRow[] => {
  const held = value as Held | undefined;
  return held?.s ? [{ id, l: held.l, at: held.at, by: held.by, s: held.s }] : [];
};

const newer = (row: FeedRow, held: Held): boolean => (row.l !== held.l ? row.l > held.l : row.at !== held.at ? row.at > held.at : row.by > held.by);

// A replay may supply the parent of an unchanged line for the first time, or after two PCs
// settled on one reference. The PC checks each send against its own, so the phone takes the PC's.
// Only for the very same version and beginning. Never revive a removal.
function fillsParent(row: FeedRow, held: Held): boolean {
  if (!row.s || !held.s || row.l !== held.l || row.at !== held.at || row.by !== held.by || row.s.created_at !== held.s.created_at) return false;
  const ref = row.s.chat_ref;
  if (typeof ref !== 'string' || !ref || ref === held.s.chat_ref) return false;
  return row.k === 'conversations'
    || (row.k === 'messages' && typeof row.s.conversation_id === 'string' && row.s.conversation_id === held.s.conversation_id);
}

export class PhoneUnits {
  /** A pull has reached the end once since this store began (known after readFilled or a pull). */
  readonly filled = signal(false);
  readonly backend: UnitBackend;
  private readonly ask: (params: Ask) => Promise<FeedPage>;
  private readonly listeners = new Set<(changes: readonly UnitChange[]) => void>();
  private readonly finished = new Set<() => void>();
  private reconciled = false;
  private writes = Promise.resolve();
  private running?: Promise<void>;
  private again = false;
  /** Raised by forget(): a pull under way stops writing. */
  private generation = 0;

  constructor(backend: UnitBackend, ask: (params: Ask) => Promise<FeedPage>) {
    this.backend = backend;
    this.ask = ask;
  }

  /** The rows of one kind as this phone holds them (removals left out). */
  async read(kind: string): Promise<HeldRow[]> {
    const prefix = `${UNIT}${kind}/`;
    return (await this.backend.entries(prefix)).flatMap(([key, value]) => heldRow(key.slice(prefix.length), value));
  }

  /** The same rows in parts of `count`, in the order of their ids: the page stays free between two parts (24.12.2026). */
  async *parts(kind: string, count: number): AsyncGenerator<HeldRow[]> {
    const prefix = `${UNIT}${kind}/`;
    for (let after: string | undefined; ;) {
      const from = after;
      const read = (): Promise<Array<[string, unknown]>> => this.backend.entries(prefix, from, count);
      const part = await read().catch(read); // once more: a phone's database gives way for a moment
      yield part.flatMap(([key, value]) => heldRow(key.slice(prefix.length), value));
      const last = part.at(-1)?.[0];
      if (part.length !== count || last === undefined || last === from) return;
      after = last;
    }
  }

  /** The rows with these ids, as far as the phone holds them, in the order asked. */
  async pick(kind: string, ids: readonly string[]): Promise<HeldRow[]> {
    const values = await pickOf(this.backend, ids.map((id) => `${UNIT}${kind}/${id}`));
    return ids.flatMap((id, index) => heldRow(id, values[index]));
  }

  /** At start: `filled` as the last page left it. */
  async readFilled(): Promise<void> {
    const generation = this.generation;
    const position = await this.backend.get(POS) as Position | undefined;
    if (position?.full && generation === this.generation) this.filled.value = true;
  }

  /** Called with the rows that changed after each page. */
  onChange(listener: (changes: readonly UnitChange[]) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Recheck after asynchronous lookups: even the first write of another page invalidates a sweep. */
  get atEnd(): boolean { return this.reconciled; }

  /** A move may span several pages. Only now may readers reconcile missing files. */
  onPulled(listener: () => void): () => void {
    this.finished.add(listener);
    return () => { this.finished.delete(listener); };
  }

  private settled(): void {
    if (!this.reconciled) return;
    for (const listener of [...this.finished]) {
      try { listener(); } catch (error) { console.error('[units] a reader of the completed pull failed', error); }
    }
  }

  /** Row changes and their notifications stay together. Waiting for the PC never blocks a local write. */
  private write(work: () => Promise<void>): Promise<void> {
    const next = this.writes.then(work);
    this.writes = next.catch(() => undefined);
    return next;
  }

  /** Rows that came without a link (chat/relay-sends.ts). The change list brings the same versions again, which then count once. */
  relayed(rows: readonly FeedRow[]): Promise<void> {
    const generation = this.generation;
    return this.write(async () => { if (generation === this.generation) await this.take(rows); });
  }

  /** Takes what the PC has new, to the end; one run at a time, once more when asked meanwhile. Rejects when it broke. */
  pull(): Promise<void> {
    // Even a pull still waiting to write may already hold the new address of a line being removed.
    this.reconciled = false;
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      try {
        do { this.again = false; await this.pullAll(); } while (this.again);
      } finally {
        this.running = undefined;
      }
    })();
    return this.running;
  }

  private async pullAll(): Promise<void> {
    const generation = this.generation;
    const position = ((await this.backend.get(POS)) as Position | undefined) ?? { epoch: '', after: {} };
    for (;;) {
      const retry = position.retry?.length ? { retry: position.retry } : {};
      let asked = { epoch: position.epoch, after: position.after[position.epoch] ?? 0 };
      let page = await this.ask({ ...asked, ...retry });
      // Another PC (or a list this phone already read further): ask again from the position held for it.
      if (page.epoch !== asked.epoch && position.after[page.epoch]) {
        asked = { epoch: page.epoch, after: position.after[page.epoch] };
        page = await this.ask({ ...asked, ...retry });
      }
      if (generation !== this.generation) return;
      if (!Array.isArray(page?.rows) || !Number.isSafeInteger(page.next)) throw new Error('no list from the PC');
      await this.write(async () => {
        if (generation !== this.generation) return;
        await this.take(page.rows);
      });
      if (generation !== this.generation) return;
      // The end: nothing more, and that answer moved nothing – so the PC knows this position too.
      const done = !page.more && page.epoch === asked.epoch && page.next === asked.after;
      position.epoch = page.epoch;
      position.after[page.epoch] = page.next;
      // What the PC could not read is asked for again with every request until it comes (the position moved past it).
      const skipped = (Array.isArray(page.skipped) ? page.skipped : []).filter((pair) => Array.isArray(pair) && pair.length === 2).slice(0, RETRY_MAX);
      if (skipped.length) position.retry = skipped.map(([kind, key]) => [String(kind), String(key)] as [string, string]); else delete position.retry;
      if (done) position.full = true;
      await this.backend.set(POS, position);
      if (done) {
        if (generation !== this.generation) return;
        this.filled.value = true;
        this.reconciled = !this.again && !skipped.length;
        this.settled();
        return;
      }
    }
  }

  private async take(rows: readonly FeedRow[]): Promise<void> {
    const changed: UnitChange[] = [];
    try {
      for (const row of rows) {
        if (!valid(row)) continue;
        const key = `${UNIT}${row.k}/${row.id}`;
        const held = await this.backend.get(key) as Held | undefined;
        if (held && !newer(row, held) && !fillsParent(row, held)) continue;
        await this.backend.set(key, { l: row.l, at: row.at, by: row.by, s: row.s } satisfies Held);
        if (row.s || held?.s) changed.push({ k: row.k, id: row.id, s: row.s });
      }
    } finally {
      this.tell(changed); // what was saved shows, also when a later row fails: the retry skips it as held
    }
  }

  /** Recheck each old line at the write, never by id alone. Publish exactly what went,
   * even when a later delete fails. The page lets listeners see the old list until then. */
  dropOld(conversationId: string, chatRef: string, before: number, ids: readonly string[], current: () => boolean,
    publish: (removed: string[], tell: () => void) => void): Promise<void> {
    const generation = this.generation;
    const here = () => generation === this.generation && current();
    return this.write(async () => {
      const removed: string[] = [];
      try {
        for (const id of ids) {
          if (!chatRef || !here()) break;
          const key = `${UNIT}messages/${id}`;
          const match = (value: unknown) => {
            const row = (value as Held | undefined)?.s;
            return here() && row?.id === id && row.conversation_id === conversationId && typeof row.created_at === 'number' && row.created_at < before
              && (row.chat_ref ? row.chat_ref === chatRef : coversLine(chatRef, conversationId, row.created_at));
          };
          if (this.backend.removeIf) {
            if (!(await this.backend.removeIf(key, match))) continue;
          } else {
            if (!match(await this.backend.get(key))) continue;
            await this.backend.delete(key);
          }
          removed.push(id);
        }
      } finally {
        if (removed.length && here()) {
          publish(removed, () => this.tell(removed.map((id) => ({ k: 'messages', id, s: null }))));
          this.settled();
        }
      }
    });
  }

  /** A removed device: everything goes. */
  async forget(): Promise<void> {
    this.generation++;
    this.filled.value = false;
    this.reconciled = false;
    await this.writes;
    await this.running?.catch(() => undefined);
    for (const [key] of await this.backend.entries(UNIT)) await this.backend.delete(key);
    await this.backend.delete(POS);
  }

  private tell(changes: UnitChange[]): void {
    if (!changes.length) return;
    for (const listener of [...this.listeners]) {
      try { listener(changes); } catch (error) { console.error('[units] a reader of the changes failed', error); }
    }
  }
}
