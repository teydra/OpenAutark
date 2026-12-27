// How a saved change goes into the settings, for a store that a test stands in for: objects into each other, a list or a value
// replaces (the rule of runtime/settings/validate.ts and ui/lib/store.ts, whose own files bring the whole app with them).
// Owns: that stand-in. Never: checks a value.

type Values = Record<string, unknown>;
const plain = (value: unknown): value is Values => typeof value === 'object' && value !== null && !Array.isArray(value);

export const merged = (base: unknown, patch: Values): Values => {
  const into: Values = plain(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(patch)) into[key] = plain(value) ? merged(into[key], value) : value;
  return into;
};
