// This device's own changes in the version-vector sync (identity-sync §3.5, P6; split out of engine.ts): what was here
// before the sync is stamped at 0 (any real change wins over it) – the kinds read through the keychain one unit at a time,
// outside a transaction –; a local change whose state changed takes this device's next stamp (numbers.next) and an t
// past the one it replaces and is put on its way (engine push); one that changed nothing that travels – also the echo of
// a write from another device – stamps nothing. A unit of a keychain kind is looked at one change at a time.
// Owns: stamping this device's changes. Never: sends (engine.ts) or applies an arriving change (apply.ts).

import type { Self } from './access.ts';
import type { SyncEngine } from './engine.ts';
import { hashOf } from './units.ts';
import type { Kind, State, Wire } from './kinds/kind.ts';

const errorText = (error: unknown) => String((error as Error)?.message ?? error);
/** Per engine and unit of a keychain kind: its change being looked at (one at a time). */
const lookings = new WeakMap<SyncEngine, Map<string, Promise<void>>>();

/** Stamps what was here before the sync (at 0: any real change wins over it), so it travels like the rest. */
export function stampExisting(engine: SyncEngine): void {
  const self = engine.self();
  if (!self) return;
  for (const kind of engine.kinds.values()) {
    if (kind.async) continue; // stampLater
    try {
      for (const missing of unstamped(engine, kind)) {
        engine.s.db.tx(() => {
          for (const key of missing) {
            const state = kind.read(key) as State | undefined;
            if (state) stampAtZero(engine, kind, key, state, self);
          }
        });
      }
    } catch (error) {
      engine.s.log.warn('sync units not stamped', { kind: kind.name, error: errorText(error) });
    }
  }
}

/** The same for the kinds that read through the keychain or files (one unit at a time, outside a transaction; a kind's refresh first). */
export async function stampLater(engine: SyncEngine): Promise<void> {
  const self = engine.self();
  if (!self) return;
  for (const kind of engine.kinds.values()) {
    if (!kind.async) continue;
    try {
      // A kind read through files looks at them again first: a change of a unit stamped before is a local change; one never
      // stamped is stamped below, at 0 like everything from before the sync (a scan cannot tell when it came).
      await kind.refresh?.((name, key, gone) => { if (engine.units.get(name, key)) engine.changed(name, key, gone); });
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
  for (let index = 0; index < keys.length; index += 2000) {
    const missing = engine.units.missing(kind.name, keys.slice(index, index + 2000));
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
  if (state) for (const along of kind.along?.(state) ?? []) engine.changed(along.kind, along.key);
  const h = state ? hashOf(kind.compared ? kind.compared(state) : state) : '';
  if (old ? old.h === h && old.gone === gone : gone) return; // nothing that travels changed (also the echo of a write)
  const v = engine.numbers.next();
  const at = Math.max(engine.s.clock.now(), (old?.at ?? 0) + 1);
  engine.units.put(kindName, key, { v, at, gone, h });
  engine.vectors.note(self.device.n, v);
  engine.push({ k: kindName, id: key, v, at, s: state ?? null });
}

/** One unit as it travels, stamped first when it never was (a media tab of another device takes a stored file's row along, paths.ts). */
export async function unitOf(engine: SyncEngine, kindName: string, key: string): Promise<Wire | undefined> {
  const kind = engine.kinds.get(kindName);
  if (!kind) return undefined;
  if (kind.async) await lookLater(engine, kind, key, false); else engine.changed(kindName, key);
  const version = engine.units.get(kindName, key);
  const state = version && !version.gone ? await kind.read(key) : undefined;
  return version && state ? { k: kindName, id: key, v: version.v, at: version.at, s: state } : undefined;
}
