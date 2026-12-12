// This device's own changes in the version-vector sync (identity-sync §3.5, P6; split out of engine.ts): what was here
// before the sync is stamped at 0 (any real change wins over it), slice by slice with a block of counters each, a kind
// with many units in the background (stampExisting) – the kinds read through the keychain one unit at a time,
// outside a transaction –; a local change whose state changed takes this device's next stamp (numbers.next) and an t
// past the one it replaces and is put on its way (engine push); one that changed nothing that travels – also the echo of
// a write from another device – stamps nothing. A unit of a keychain kind is looked at one change at a time.
// Owns: stamping this device's changes. Never: sends (engine.ts) or applies an arriving change (apply.ts).

import type { Self } from './access.ts';
import type { SyncEngine } from './engine.ts';
import { hashOf } from './units.ts';
import { sourceOf, stampOf } from '../../../shared/stamp.ts';
import type { Existing, Kind, State, Wire } from './kinds/kind.ts';

const errorText = (error: unknown) => String((error as Error)?.message ?? error);
/** Per engine and unit of a keychain kind: its change being looked at (one at a time). */
const lookings = new WeakMap<SyncEngine, Map<string, Promise<void>>>();

/**
 * Stamps what was here before the sync (at 0: any real change wins over it), so it travels like the rest – slice by slice:
 * a slice's states read, hashed, then stamped in one transaction with a block of this device's counters (numbers.atLeast
 * raises it once) and one statement. The kinds read per key are stamped at once, before they listen – their events may
 * name units that did not change (settings.updated names them all), which must find a version then; a kind with many
 * units reads them in bulk (Kind.existing – it tells its own changes apart) in the background, the runtime getting its turn
 * between slices. company-2's first start (423,000 units) took 352 s in one blocking loop of a dozen statements per unit.
 */
export async function stampExisting(engine: SyncEngine, done: () => void = () => {}): Promise<void> {
  try {
    if (!engine.self()) return;
    const bulk = [...engine.kinds.values()].flatMap((kind) => (kind.existing && !kind.async ? [{ kind, slices: kind.existing() }] : [])); // set up now: before the kinds listen
    stampNow(engine);
    for (const { kind, slices } of bulk) {
      try {
        for (const slice of slices) {
          if (!stampSlice(engine, kind, slice)) return;
          await new Promise((resolve) => setImmediate(resolve));
        }
      } catch (error) {
        engine.s.log.warn('sync units not stamped', { kind: kind.name, error: errorText(error) });
      }
    }
  } finally {
    done(); // synchronously when nothing went in bulk
  }
}

/**
 * The kinds without bulk slices, at once – each link-up looks again: a row written without its event travels too (a kind
 * with bulk slices sees its own changes, Kind.existing; what its first stamping left is stamped at the next start).
 */
export function stampNow(engine: SyncEngine): void {
  engine.drafts.refresh();
  for (const kind of engine.kinds.values()) {
    if (kind.async || kind.existing) continue;
    try { for (const slice of slicesOf(engine, kind)) if (!stampSlice(engine, kind, slice)) return; } catch (error) { engine.s.log.warn('sync units not stamped', { kind: kind.name, error: errorText(error) }); }
  }
}

/** One slice stamped at 0 in one transaction; false when this device has no number (any more). */
function stampSlice(engine: SyncEngine, kind: Kind, slice: Existing[]): boolean {
  const self = engine.self(); // per slice: a number that moved meanwhile (lists.ts) stamps the rest under the new one
  if (!self) return false;
  const hashes = slice.map(({ key, state }) => [key, hashOf(kind.compared ? kind.compared(state) : state)] as const);
  engine.s.db.tx(() => {
    const from = engine.numbers.counter(self.user.n);
    const last = stampOf({ user: self.user.n, device: self.device.n, counter: from + hashes.length });
    engine.numbers.atLeast(last); // the block of counters, durable with the units it stamps
    engine.units.putExisting(kind.name, sourceOf(last)!, from, hashes);
    engine.vectors.note(self.device.n, last);
  });
  return true;
}

/** How many units one slice of the first stamping holds. */
export const SLICE = 2000;

/** The units of `kind` never stamped, in slices of their states: its keys, those without a version, each read. */
function* slicesOf(engine: SyncEngine, kind: Kind): Generator<Existing[]> {
  const keys = kind.keys();
  for (let index = 0; index < keys.length; index += SLICE) {
    const slice: Existing[] = [];
    for (const key of engine.units.missing(kind.name, keys.slice(index, index + SLICE))) {
      const state = kind.read(key) as State | undefined;
      if (state) slice.push({ key, state });
    }
    if (slice.length) yield slice;
  }
}

/** The same for the kinds that read through the keychain or files (one unit at a time, outside a transaction; a kind's refresh first unless `look` is false). */
export async function stampLater(engine: SyncEngine, look = true): Promise<void> {
  const self = engine.self();
  if (!self) return;
  for (const kind of engine.kinds.values()) {
    if (!kind.async) continue;
    try {
      // A kind read through files looks at them again first: a change of a unit stamped before is a local change; one never
      // stamped is stamped below, at 0 like everything from before the sync (a scan cannot tell when it came).
      if (look) await kind.refresh?.((name, key, gone) => { if (engine.units.get(name, key)) engine.changed(name, key, gone); });
      for (const missing of unstamped(engine, kind)) {
        for (const key of missing) {
          const state = await kind.read(key);
          if (state && !engine.units.get(kind.name, key)) stampAtZero(engine, kind, key, state, self);
        }
      }
    } catch (error) {
      engine.s.log.warn('sync units not stamped', { kind: kind.name, error: errorText(error) });
    }
  }
}

/** The keys of `kind` that have no version yet, in slices. */
function unstamped(engine: SyncEngine, kind: Kind): string[][] {
  const keys = kind.keys();
  const out: string[][] = [];
  for (let index = 0; index < keys.length; index += SLICE) {
    const missing = engine.units.missing(kind.name, keys.slice(index, index + SLICE));
    if (missing.length) out.push(missing);
  }
  return out;
}

function stampAtZero(engine: SyncEngine, kind: Kind, key: string, state: State, self: Self): void {
  const v = engine.numbers.next();
  engine.units.put(kind.name, key, { v, at: 0, gone: false, h: hashOf(kind.compared ? kind.compared(state) : state) });
  engine.vectors.note(self.device.n, v);
}

/** A local change of a unit (a service event): stamped and on its way when its state changed. */
export function changed(engine: SyncEngine, kindName: string, key: string, gone = false): void {
  if (!key || engine.quiet.has(`${kindName}/${key}`)) return;
  const kind = engine.kinds.get(kindName);
  const self = kind && engine.self();
  if (!kind || !self) return;
  if (kind.async) { void lookLater(engine, kind, key, gone); return; }
  try {
    if (!gone) kind.settle?.(key);
    record(engine, kind, key, gone ? undefined : kind.read(key) as State | undefined, gone, self);
  } catch (error) {
    engine.s.log.warn('sync change not recorded', { kind: kindName, key, error: errorText(error) });
  }
}

/** A change of a unit read through the keychain: one look per unit at a time, each after the one before. */
function lookLater(engine: SyncEngine, kind: Kind, key: string, gone: boolean): Promise<void> {
  const id = `${kind.name}/${key}`;
  let looking = lookings.get(engine);
  if (!looking) lookings.set(engine, (looking = new Map()));
  const next = (looking.get(id) ?? Promise.resolve()).then(async () => {
    const self = engine.self();
    if (!self || engine.quiet.has(id)) return;
    try { record(engine, kind, key, gone ? undefined : await kind.read(key), gone, self); } catch (error) { engine.s.log.warn('sync change not recorded', { kind: kind.name, key, error: errorText(error) }); }
  });
  looking.set(id, next);
  void next.then(() => { if (looking.get(id) === next) looking.delete(id); });
  return next;
}

/** Stamps the unit's new state (or removal) when what travels of it changed, and puts it on its way. */
function record(engine: SyncEngine, kind: Kind, key: string, state: State | undefined, goneHere: boolean, self: Self): void {
  const kindName = kind.name;
  let gone = goneHere;
  const old = engine.units.get(kindName, key);
  if (!gone && !state) {
    // it stays here now (a login kept on this device) or is gone already: one that travelled is gone for the others
    if (!kind.retract || !old || old.gone || !kind.has(key)) return;
    gone = true;
  }
  if (state && kind.removal?.(state)) gone = true; // a removal that says what it removed: a tombstone with its state (Kind.removal)
  if (kindName === 'tasks' && state?.status === 'draft') engine.drafts.note({ k: kindName, id: key, s: state });
  if (state) for (const along of kind.along?.(state) ?? []) engine.changed(along.kind, along.key);
  const h = state ? hashOf(kind.compared ? kind.compared(state) : state) : '';
  if (old ? old.h === h && old.gone === gone : gone) return; // nothing that travels changed (also the echo of a write)
  const v = engine.numbers.next();
  const at = Math.max(engine.s.clock.now(), (old?.at ?? 0) + 1);
  const l = engine.units.nextLogical(old); // past everything this device holds (stamp.ts compareVersions)
  engine.units.put(kindName, key, { v, at, l, gone, h });
  engine.vectors.note(self.device.n, v);
  engine.push({ k: kindName, id: key, v, at, l, s: state ?? null });
}

/** One unit as it travels, stamped first when it never was (a media tab of another device takes a stored file's row along, paths.ts). */
export async function unitOf(engine: SyncEngine, kindName: string, key: string): Promise<Wire | undefined> {
  const kind = engine.kinds.get(kindName);
  if (!kind) return undefined;
  if (kind.async) await lookLater(engine, kind, key, false); else engine.changed(kindName, key);
  const version = engine.units.get(kindName, key);
  const state = version && !version.gone ? await kind.read(key) : undefined;
  return version && state ? { k: kindName, id: key, v: version.v, at: version.at, ...(version.l === undefined ? {} : { l: version.l }), s: state } : undefined;
}
