// The phone's side of the version-vector sync (identity-sync §3.5 "phones keep a window", P8 30.11.2026): a device of the
// company links with its phone and calls it – sync.lists, sync.have, sync.units, sync.seen (runtime/devices/sync, P6's
// method names) – over the phone's one link (rpc.ts serves calls that come in). This device keeps the window it is sent
// (recent lines per chat, open and recent tasks, people, devices – the sender picks by access.ts mayHave/inWindow) in its
// local store (IndexedDB, the one 'kv' store of pwa/idb.ts, keys `unit:<kind>/<key>` and `units.seen`), each unit with its
// version, applied by the one version order (shared/stamp.ts compareVersions: the newer `at`, then the larger stamp). A
// complete batch's claim raises its vector, so its next link-up sends only what is newer. It makes no entries of its own –
// its actions are calls the PC stamps – so it claims nothing (a windowed device forwards only its own entries) and has no
// lists of its own to give (an empty answer: the PC takes nothing). Lines that fell out of the window go at the next
// batch (WINDOW_MS); a removed device's page clears everything (device-copy.ts's 4403 handler calls forget()).
// Seam (P8 ↔ P6): the device lists, chats and tasks of this store are what the page reads once the chat design reads units
// (device-copy.ts grows into it); today the page still loads them by call and keeps its copy (device-copy.ts).
// Owns: the phone's units, its vector and those four answers. Never: decides what it may have (the sender does), sends a
// unit, or reads a token.

import { compareVersions, isStamp, parseStamp, sourceOf, type Stamp } from '../../shared/stamp.ts';
import { idbDelete, idbEntries, idbGet, idbSet } from './idb.ts';

/** A phone's window: lines and finished tasks younger than this are kept (the sender's runtime/devices/sync/access.ts WINDOW_MS). */
export const WINDOW_MS = 14 * 24 * 60 * 60_000;
/** Units of one call at most (the sender's calls stay under ~1 MB). */
const MAX_UNITS = 20_000;
const SEEN = 'units.seen';
const UNIT = 'unit:';

/** A unit as it travels (runtime/devices/sync/kinds/kind.ts Wire). */
export interface UnitWire { k: string; id: string; v: Stamp; at: number; s: Record<string, unknown> | null; f?: 1; o?: string }
export interface Held { v: Stamp; at: number; s: Record<string, unknown> | null }
export type Vector = Record<string, number>;

/** The key/value store underneath (pwa/idb.ts in the page, a map in tests). */
export interface UnitBackend {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  entries(prefix: string): Promise<Array<[string, unknown]>>;
}

/** The page's IndexedDB (pwa/idb.ts, the one 'kv' store). */
export const idbUnitBackend: UnitBackend = { get: (key) => idbGet(key), set: idbSet, delete: idbDelete, entries: idbEntries };

const valid = (raw: unknown): raw is UnitWire => {
  const unit = raw as UnitWire;
  return Boolean(unit) && typeof unit.k === 'string' && /^[a-z_.-]{1,40}$/.test(unit.k) && typeof unit.id === 'string' && unit.id.length > 0 && unit.id.length <= 300
    && isStamp(unit.v) && Number.isFinite(unit.at) && (unit.s === null || (typeof unit.s === 'object' && !Array.isArray(unit.s)));
};

/** Whether a unit belongs to the window now (a line or a finished task older than WINDOW_MS does not). */
export function inWindow(kind: string, state: Record<string, unknown> | null, now: number): boolean {
  if (!state) return true;
  if (kind === 'knowledge') return false;
  if (kind === 'messages') return Number(state.created_at ?? 0) >= now - WINDOW_MS;
  if (kind === 'tasks') return !['done', 'dropped', 'cancelled'].includes(String(state.status)) || Number(state.updated_at ?? 0) >= now - WINDOW_MS;
  return true;
}

/** A vector as it came over the link: well-formed sources with whole counters only. */
function vectorOf(value: unknown): Vector {
  const out: Vector = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [source, counter] of Object.entries(value as Record<string, unknown>)) {
    if (/^\d{1,9}\.\d{1,9}$/.test(source) && Number.isSafeInteger(counter) && (counter as number) > 0) out[source] = counter as number;
  }
  return out;
}

export class PhoneUnits {
  private readonly backend: UnitBackend;
  private readonly now: () => number;
  private readonly listeners = new Set<(kinds: ReadonlySet<string>) => void>();
  /** One batch at a time: the vector is read and raised in order. */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(backend: UnitBackend, now: () => number = Date.now) {
    this.backend = backend;
    this.now = now;
  }

  /** This device's vector. */
  async vector(): Promise<Vector> { return vectorOf(await this.backend.get(SEEN)); }

  /** The units of one kind as this device holds them (removals left out). */
  async read(kind: string): Promise<Array<{ id: string } & Held>> {
    const out: Array<{ id: string } & Held> = [];
    for (const [key, value] of await this.backend.entries(`${UNIT}${kind}/`)) {
      const held = value as Held;
      if (held?.s) out.push({ id: key.slice(UNIT.length + kind.length + 1), ...held });
    }
    return out;
  }

  /** Called with the kinds that changed after each batch. */
  onChange(listener: (kinds: ReadonlySet<string>) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** sync.have: the other side's vector at its link-up – answered with this device's (it passes none on). */
  have(): Promise<{ seen: Vector; all: Record<string, Vector> }> {
    return this.queue(async () => ({ seen: await this.vector(), all: {} }));
  }

  /** sync.units: each unit kept when it is newer than the one here and in the window; a complete batch's claim raises the vector. */
  take(params: unknown): Promise<{ seen: Vector; failed?: Array<{ k: string; id: string; why: string }> }> {
    return this.queue(async () => {
      const batch = (params ?? {}) as { units?: unknown; seen?: unknown };
      const units = Array.isArray(batch.units) ? batch.units.slice(0, MAX_UNITS) : [];
      const now = this.now();
      const changed = new Set<string>();
      const failed: Array<{ k: string; id: string; why: string }> = [];
      const lowest = new Map<string, number>(); // a source a unit could not be kept for is not raised past it
      for (const raw of units) {
        if (!valid(raw)) continue;
        const key = `${UNIT}${raw.k}/${raw.id}`;
        try {
          const here = await this.backend.get(key) as Held | undefined;
          if (here && compareVersions(here, raw) >= 0) continue; // the same or a newer version is here
          if (!inWindow(raw.k, raw.s, now)) { if (here) await this.backend.delete(key); changed.add(raw.k); continue; }
          await this.backend.set(key, { v: raw.v, at: raw.at, s: raw.s } satisfies Held);
          changed.add(raw.k);
        } catch (error) {
          failed.push({ k: raw.k, id: raw.id, why: String((error as Error)?.message ?? error).slice(0, 120) });
          const parts = parseStamp(raw.v);
          const source = sourceOf(raw.v);
          if (parts && source) lowest.set(source, Math.min(lowest.get(source) ?? Infinity, parts.counter - 1));
        }
      }
      const seen = await this.vector();
      const claim = vectorOf(batch.seen);
      let raised = false;
      for (const [source, counter] of Object.entries(claim)) {
        const cap = Math.min(counter, lowest.get(source) ?? Infinity);
        if (cap > (seen[source] ?? 0)) { seen[source] = cap; raised = true; }
      }
      if (raised) await this.backend.set(SEEN, seen);
      if (changed.size) for (const listener of [...this.listeners]) listener(changed);
      return { seen, ...(failed.length ? { failed } : {}) };
    });
  }

  /** Lines and finished tasks that fell out of the window go (at start, and when the page wants room). */
  prune(): Promise<number> {
    return this.queue(async () => {
      const now = this.now();
      let gone = 0;
      for (const [key, value] of await this.backend.entries(UNIT)) {
        const kind = key.slice(UNIT.length, key.indexOf('/'));
        if (inWindow(kind, (value as Held)?.s ?? null, now)) continue;
        await this.backend.delete(key);
        gone++;
      }
      return gone;
    });
  }

  /** A removed device: everything goes. */
  forget(): Promise<void> {
    return this.queue(async () => {
      for (const [key] of await this.backend.entries(UNIT)) await this.backend.delete(key);
      await this.backend.delete(SEEN);
    });
  }

  private queue<T>(step: () => Promise<T>): Promise<T> {
    const run = this.chain.then(step);
    this.chain = run.catch(() => undefined);
    return run;
  }
}

/** The calls a device of the company makes to this phone's sync (lib/rpc.ts serve – pwa/install.ts wires them in a phone app). */
export function unitHandlers(units: PhoneUnits): Record<string, (params: unknown) => Promise<unknown>> {
  return {
    'sync.lists': async () => ({ users: [], devices: [] }), // no lists of its own: the PC takes nothing
    'sync.have': () => units.have(),
    'sync.units': (params) => units.take(params),
    'sync.seen': async () => ({ ok: true }),
  };
}
