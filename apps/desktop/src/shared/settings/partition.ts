// Owns: partitioning parsed settings by explicit field home and recomposing their values.
// Never: infers ownership from defaults, storage or sync, or grants access.

export type SettingsHome = 'company' | 'user' | 'device';
type Definition = { key: string; home?: SettingsHome; keys?: readonly Definition[] };
type Fields = Record<string, unknown>;
export type SettingsPartition = Record<SettingsHome | 'unresolved', Fields>;
const buckets = ['company', 'user', 'device', 'unresolved'] as const;

function nonemptyObject(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length > 0;
}

/** Follow declared containers only. Literal dots and prototype names are ordinary JSON keys. */
export function partitionSettings(settings: Readonly<Fields>, definitions: readonly Definition[]): SettingsPartition {
  const entries: Record<keyof SettingsPartition, Array<[string, unknown]>> = { company: [], user: [], device: [], unresolved: [] };
  for (const [key, value] of Object.entries(settings)) {
    const def = definitions.find((item) => item.key === key);
    if (def?.keys?.length && nonemptyObject(value)) {
      const children = partitionSettings(value, def.keys);
      for (const bucket of buckets) {
        if (Object.keys(children[bucket]).length) entries[bucket].push([key, children[bucket]]);
      }
      continue;
    }
    const home = def && !def.keys && Object.hasOwn(def, 'home') ? def.home : undefined;
    const bucket = home === 'company' || home === 'user' || home === 'device' ? home : 'unresolved';
    entries[bucket].push([key, value]);
  }
  return {
    company: Object.fromEntries(entries.company),
    user: Object.fromEntries(entries.user),
    device: Object.fromEntries(entries.device),
    unresolved: Object.fromEntries(entries.unresolved),
  };
}

/** Shared containers may have disjoint children. Never overwrite a value, including an empty object. */
function merge(parts: Fields[], definitions: readonly Definition[]): Fields {
  const result = new Map<string, unknown>();
  for (const part of parts) {
    for (const [key, value] of Object.entries(part)) {
      if (!result.has(key)) {
        result.set(key, value);
        continue;
      }
      const previous = result.get(key);
      const children = definitions.find((item) => item.key === key)?.keys;
      if (!children?.length || !nonemptyObject(previous) || !nonemptyObject(value)) throw new Error(`Conflicting settings key: ${key}`);
      result.set(key, merge([previous, value], children));
    }
  }
  return Object.fromEntries(result);
}

export function recomposeSettings(partition: SettingsPartition, definitions: readonly Definition[]): Fields {
  return merge(buckets.map((bucket) => partition[bucket]), definitions);
}
