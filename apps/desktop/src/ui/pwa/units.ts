// The phone's store: every chat, line, task, agent and person this phone has taken from a PC of the company, kept in its
// local database (IndexedDB, the one 'kv' store of pwa/idb.ts, keys `unit:<kind>/<id>`) – what the page shows
// (pwa/local-page.ts), offline and after a broken link too. New things are taken by `feed.pull` ("what came after my
// position"), page by page; the position of each PC is saved after each page (`units.pos`), so a lost link goes on there.
// Whether a pull ever reached the end is saved with it (`full`): until then an empty kind may only be one not here yet.
// A row replaces the one held only when it is newer (logical time, then clock, then writer); only the
// lines the PC removed as old fall out again (`drop`).
// The phone writes no rows of its own – its actions are calls the PC carries out.
// Owns: the phone's rows and positions. Never: decides what it may have (the PC does) or writes a row.

import { signal } from '@preact/signals';
import type { FeedPage, FeedRow } from '../../shared/api/methods-receipts.ts';
import { idbDelete, idbEntries, idbGet, idbSet } from './idb.ts';

const POS = 'units.pos';
const UNIT = 'unit:';

export interface Held { l: number; at: number; by: string; s: Record<string, unknown> | null }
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
  entries(prefix: string): Promise<Array<[string, unknown]>>;
}

/** The page's IndexedDB (pwa/idb.ts, the one 'kv' store). */
export const idbUnitBackend: UnitBackend = { get: (key) => idbGet(key), set: idbSet, delete: idbDelete, entries: idbEntries };

const valid = (raw: unknown): raw is FeedRow => {
  const row = raw as FeedRow;
  return Boolean(row) && typeof row.k === 'string' && /^[a-z_.-]{1,40}$/.test(row.k) && typeof row.id === 'string' && row.id.length > 0 && row.id.length <= 300
    && Number.isFinite(row.l) && Number.isFinite(row.at) && typeof row.by === 'string' && (row.s === null || (typeof row.s === 'object' && !Array.isArray(row.s)));
};

const newer = (row: FeedRow, held: Held): boolean => (row.l !== held.l ? row.l > held.l : row.at !== held.at ? row.at > held.at : row.by > held.by);

// A replay may supply the parent of an unchanged line for the first time, or after
// two independently upgraded copies took the same reference. Never revive a removal.
function fillsParent(row: FeedRow, held: Held): boolean {
  if (!row.s || !held.s || row.l !== held.l || row.at !== held.at || row.by !== held.by) return false;
  const ref = row.s.chat_ref;
  if (typeof ref !== 'string' || !ref || ref === held.s.chat_ref) return false;
  const before = held.s.chat_ref;
  if (before && !(typeof before === 'string' && before.startsWith('prior_') && ref.startsWith('prior_'))) return false;
  if (row.k === 'conversations') return !before || (typeof before === 'string' && ref > before);
  return row.k === 'messages' && typeof row.s.conversation_id === 'string' && row.s.conversation_id === held.s.conversation_id;
}

export class PhoneUnits {
  /** A pull has reached the end once since this store began (known after readFilled or a pull). */
  readonly filled = signal(false);
  private readonly backend: UnitBackend;
  private readonly ask: (params: Ask) => Promise<FeedPage>;
  private readonly listeners = new Set<(changes: readonly UnitChange[]) => void>();
  private running?: Promise<void>;
  private again = false;
  /** Raised by forget(): a pull under way stops writing. */
  private generation = 0;

  constructor(backend: UnitBackend, ask: (params: Ask) => Promise<FeedPage>) {
    this.backend = backend;
    this.ask = ask;
  }

  /** The rows of one kind as this phone holds them (removals left out). */
  async read(kind: string): Promise<Array<{ id: string } & Held>> {
    const out: Array<{ id: string } & Held> = [];
    for (const [key, value] of await this.backend.entries(`${UNIT}${kind}/`)) {
      const held = value as Held;
      if (held?.s) out.push({ id: key.slice(UNIT.length + kind.length + 1), ...held });
    }
    return out;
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

  /** Takes what the PC has new, to the end; one run at a time, once more when asked meanwhile. Rejects when it broke. */
  pull(): Promise<void> {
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
      const changed: UnitChange[] = [];
      try {
        for (const row of page.rows) {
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
      // The end: nothing more, and that answer moved nothing – so the PC knows this position too.
      const done = !page.more && page.epoch === asked.epoch && page.next === asked.after;
      position.epoch = page.epoch;
      position.after[page.epoch] = page.next;
      // What the PC could not read is asked for again with every request until it comes (the position moved past it).
      const skipped = (Array.isArray(page.skipped) ? page.skipped : []).filter((pair) => Array.isArray(pair) && pair.length === 2).slice(0, RETRY_MAX);
      if (skipped.length) position.retry = skipped.map(([kind, key]) => [String(kind), String(key)] as [string, string]); else delete position.retry;
      if (done) position.full = true;
      await this.backend.set(POS, position);
      if (done) { if (generation === this.generation) this.filled.value = true; return; }
    }
  }

  /** These rows go from the store; then the readers of the changes hear of them as of any removal, all at once. */
  async drop(kind: string, ids: readonly string[]): Promise<void> {
    for (const id of ids) await this.backend.delete(`${UNIT}${kind}/${id}`);
    this.tell(ids.map((id) => ({ k: kind, id, s: null })));
  }

  /** A removed device: everything goes. */
  async forget(): Promise<void> {
    this.generation++;
    this.filled.value = false;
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
