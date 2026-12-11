// What a linked device refused for good, kept where the person who made the entry can see it (23.1.77): the receiver
// answers 'sync.units' with the units it refused (apply.ts refuse – kind, key and the version that came, never a name or a
// value); this device keeps one kv row per device and unit, and a row counts only while the unit still has that version
// here – an edit makes a new version, so the notice goes with the correction, and the sync sends it again by itself.
// Owns: those rows and the list Settings › Secrets reads. Never: stores or returns a value or a reason's text.

import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { KvRepo } from '../../store/kv.ts';
import { Units } from './units.ts';

export const REFUSED_NS = 'sync.refused';
/** The most units one answer can name (the rest is still kept out there, only not shown here). */
const MAX_NAMED = 200;

export interface RefusedUnit { k: string; id: string; v: string }

/** The units a device's answer names as refused for good. */
export function refusedOf(answer: unknown): RefusedUnit[] {
  const list = (answer as { refused?: unknown } | undefined)?.refused;
  if (!Array.isArray(list)) return [];
  return list.slice(0, MAX_NAMED).filter((item): item is RefusedUnit => Boolean(item) && typeof item.k === 'string' && typeof item.id === 'string' && typeof item.v === 'string');
}

/** Keeps what device `n` refused (the version of the unit it was sent). Returns whether something new was kept. */
export function keepRefused(s: Pick<RuntimeServices, 'db' | 'clock'>, n: number, refused: readonly RefusedUnit[]): boolean {
  const kv = new KvRepo(s.db);
  let fresh = false;
  for (const unit of refused) {
    const key = `${n}/${unit.k}/${unit.id}`;
    if (kv.get<{ v: string }>(REFUSED_NS, key)?.v === unit.v) continue;
    kv.set(REFUSED_NS, key, { v: unit.v }, s.clock.now());
    fresh = true;
  }
  return fresh;
}

/** The units of `kind` another device still refuses, as this device sends them now: the unit's key and the devices' names. Rows of a changed, removed or gone unit are dropped here. */
export function refusedBy(s: Pick<RuntimeServices, 'db' | 'numbers'>, kind: string): Array<{ id: string; devices: string[] }> {
  const kv = new KvRepo(s.db);
  const units = new Units(s.db);
  const names = new Map((s.numbers?.devices() ?? []).map((device) => [device.n, device.name]));
  const found = new Map<string, string[]>();
  for (const row of kv.list<{ v: string }>(REFUSED_NS)) {
    const [n, k, ...rest] = row.key.split('/');
    const id = rest.join('/');
    const now = units.get(k, id);
    const name = names.get(Number(n));
    if (!now || now.gone || now.v !== row.value.v || !name) { kv.delete(REFUSED_NS, row.key); continue; } // clean up first: rows of every kind
    if (k !== kind) continue;
    found.set(id, [...(found.get(id) ?? []), name]);
  }
  return [...found].map(([id, devices]) => ({ id, devices }));
}
